<?php
declare(strict_types=1);

namespace App\Services;

use App\Core\Config;
use App\Repositories\AuditRepository;
use App\Repositories\UserRepository;
use App\Support\ClientIp;
use App\Support\RateLimiter;

/**
 * 登入與註冊的速率限制（滲透測試報告 F-1、F-2、F-3）。
 *
 * 登入：只計「失敗」。三道限制同時生效，任何一道超過就回 429（連正確密碼也一樣被擋，
 * 這樣攻擊者在鎖定期間猜中密碼也得不到任何訊號）：
 *   1. 同一 IP ＋ 同一 Email：預設 1 分鐘 5 次      → 擋住針對單一帳號的快速猜測
 *   2. 同一 Email（任何 IP）：預設 15 分鐘 10 次     → 暫時鎖定這個帳號；擋住分散式猜測
 *   3. 同一 IP（任何 Email）：預設 15 分鐘 30 次     → 擋住撞庫（一組 IP 輪流試很多帳號）
 * 登入成功會清掉第 1、2 道的計數。
 * 取捨：第 2 道讓「別人故意亂猜你的帳號」可以暫時把你鎖在外面（最多 15 分鐘，自動解除）；
 * 這是為了防暴力破解而接受的代價，鎖定時會寫一筆 auth.login_locked 進操作紀錄。
 *
 * 註冊與老師申請：每個 IP 每小時各有上限（含失敗的嘗試），擋住灌帳號與灌爆待審名單。
 * 全部門檻都能用 .env 調整；RATE_LIMIT_ENABLED=false 可整個關掉（只建議本機測試用）。
 */
final class AuthThrottle
{
    public function __construct(
        private readonly UserRepository $users = new UserRepository(),
        private readonly AuditRepository $audit = new AuditRepository(),
    ) {
    }

    /** @return array{pair:array{int,int}, email:array{int,int}, ip:array{int,int}} [上限, 秒數] */
    private function loginRules(): array
    {
        return [
            'pair'  => [Config::int('RATE_LIMIT_LOGIN_PAIR_MAX', 5), Config::int('RATE_LIMIT_LOGIN_PAIR_WINDOW', 60)],
            'email' => [Config::int('RATE_LIMIT_LOGIN_EMAIL_MAX', 10), Config::int('RATE_LIMIT_LOGIN_EMAIL_WINDOW', 900)],
            'ip'    => [Config::int('RATE_LIMIT_LOGIN_IP_MAX', 30), Config::int('RATE_LIMIT_LOGIN_IP_WINDOW', 900)],
        ];
    }

    /** 密碼比對「之前」呼叫：已達上限就丟 429 */
    public function assertLoginAllowed(string $email): void
    {
        if (!RateLimiter::enabled()) {
            return;
        }
        $ip = ClientIp::get();
        $keys = ['pair' => $ip . '|' . $email, 'email' => $email, 'ip' => $ip];
        $wait = 0;
        foreach ($this->loginRules() as $name => [$max, $window]) {
            $wait = max($wait, RateLimiter::retryAfter('login_' . $name, $keys[$name], $max, $window));
        }
        if ($wait > 0) {
            throw RateLimiter::tooMany($wait, '登入嘗試太多次');
        }
    }

    /** 帳號或密碼錯誤時呼叫 */
    public function recordLoginFailure(string $email): void
    {
        if (!RateLimiter::enabled()) {
            return;
        }
        $ip = ClientIp::get();
        $keys = ['pair' => $ip . '|' . $email, 'email' => $email, 'ip' => $ip];
        foreach ($this->loginRules() as $name => [$max, $window]) {
            $hits = RateLimiter::hit('login_' . $name, $keys[$name], $window);
            // 帳號剛好在這一次被鎖定：寫進操作紀錄（只有真的存在的帳號才寫；不存在的 Email 沒有對象）
            if ($name === 'email' && $hits === $max) {
                $user = $this->users->findByEmail($email);
                if ($user !== null) {
                    $this->audit->record((int) $user['user_id'], 'auth.login_locked', 'user', (int) $user['user_id'], [
                        'email' => $email, 'minutes' => (int) ceil($window / 60), 'failures' => $max,
                    ]);
                }
            }
        }
    }

    public function recordLoginSuccess(string $email): void
    {
        if (!RateLimiter::enabled()) {
            return;
        }
        RateLimiter::clear('login_pair', ClientIp::get() . '|' . $email);
        RateLimiter::clear('login_email', $email);
    }

    /** 註冊／老師申請：每次請求先呼叫（含之後會驗證失敗的），超過就丟 429 */
    public function registerAttempt(bool $teacher): void
    {
        if (!RateLimiter::enabled()) {
            return;
        }
        $bucket = $teacher ? 'register_teacher' : 'register';
        $max = $teacher ? Config::int('RATE_LIMIT_REGISTER_TEACHER_MAX', 5) : Config::int('RATE_LIMIT_REGISTER_MAX', 20);
        $window = Config::int('RATE_LIMIT_REGISTER_WINDOW', 3600);
        $ip = ClientIp::get();
        $wait = RateLimiter::retryAfter($bucket, $ip, $max, $window);
        if ($wait > 0) {
            throw RateLimiter::tooMany($wait, $teacher ? '送出申請太頻繁' : '註冊太頻繁');
        }
        RateLimiter::hit($bucket, $ip, $window);
    }
}
