<?php
declare(strict_types=1);

namespace App\Support;

use App\Core\Config;
use App\Core\Database;

/**
 * 固定時間窗計數器（存在 rate_limits 資料表，不需要額外服務）。
 *   hit()   記一次；回傳這個時間窗目前的次數
 *   check() 只看目前是否已達上限，不增加次數；回傳還要等幾秒（0 = 可以通過）
 *   clear() 歸零
 * 時間一律用資料庫的 NOW()，避免 PHP 與資料庫時鐘不同步。
 */
final class RateLimiter
{
    public static function enabled(): bool
    {
        return Config::bool('RATE_LIMIT_ENABLED', true);
    }

    private static function hash(string $key): string
    {
        return hash('sha256', mb_strtolower($key));
    }

    /** @return int 這個時間窗內（含這一次）的累計次數 */
    public static function hit(string $bucket, string $key, int $windowSeconds): int
    {
        $pdo = Database::connection();
        $h = self::hash($key);
        // 過期就從 1 重算；MySQL／MariaDB 的 UPDATE 賦值由左至右，
        // 兩個欄位的判斷都看到「更新前」的 window_start，結果一致
        $pdo->prepare(
            'INSERT INTO rate_limits (bucket, key_hash, hits, window_start) VALUES (:b, :k, 1, NOW())
             ON DUPLICATE KEY UPDATE
               hits         = IF(window_start <= NOW() - INTERVAL :w1 SECOND, 1, hits + 1),
               window_start = IF(window_start <= NOW() - INTERVAL :w2 SECOND, NOW(), window_start)'
        )->execute(['b' => $bucket, 'k' => $h, 'w1' => $windowSeconds, 'w2' => $windowSeconds]);

        $stmt = $pdo->prepare('SELECT hits FROM rate_limits WHERE bucket = :b AND key_hash = :k');
        $stmt->execute(['b' => $bucket, 'k' => $h]);
        // 順手清掉一天前的舊資料（1% 的機率，不另外排程）
        if (random_int(1, 100) === 1) {
            $pdo->exec('DELETE FROM rate_limits WHERE window_start < NOW() - INTERVAL 1 DAY');
        }
        return (int) $stmt->fetchColumn();
    }

    /** @return int 0 = 可以通過；否則是還要等幾秒 */
    public static function retryAfter(string $bucket, string $key, int $max, int $windowSeconds): int
    {
        $stmt = Database::connection()->prepare(
            'SELECT hits, TIMESTAMPDIFF(SECOND, NOW(), window_start + INTERVAL :w SECOND) AS wait
             FROM rate_limits WHERE bucket = :b AND key_hash = :k'
        );
        $stmt->execute(['w' => $windowSeconds, 'b' => $bucket, 'k' => self::hash($key)]);
        $row = $stmt->fetch();
        if (!$row || (int) $row['hits'] < $max || (int) $row['wait'] <= 0) {
            return 0;
        }
        return (int) $row['wait'];
    }

    public static function clear(string $bucket, string $key): void
    {
        Database::connection()->prepare('DELETE FROM rate_limits WHERE bucket = :b AND key_hash = :k')
            ->execute(['b' => $bucket, 'k' => self::hash($key)]);
    }

    /** 429：訊息與 Retry-After 標頭 */
    public static function tooMany(int $seconds, string $what = '嘗試次數太多'): AppException
    {
        $seconds = max(1, $seconds);
        $wait = $seconds >= 90 ? (int) ceil($seconds / 60) . ' 分鐘' : $seconds . ' 秒';
        return new AppException(429, 'TOO_MANY_REQUESTS', "{$what}，請 {$wait}後再試", [], ['Retry-After' => (string) $seconds]);
    }
}
