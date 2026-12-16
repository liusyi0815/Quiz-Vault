<?php
declare(strict_types=1);

/**
 * M8 冒煙測試：速率限制、帳號暫時鎖定、安全標頭（滲透測試 F-1～F-4）。
 * 不需要任何既有帳號密碼。注意：會清空 rate_limits 表。
 *
 *   php tests/smoke_m8.php http://localhost:8000/api/v1
 */

require __DIR__ . '/support.php';

$root = dirname(__DIR__);
$base = rtrim($argv[1] ?? 'http://localhost:8000/api/v1', '/');
require $root . '/src/autoload.php';
App\Core\Config::load($root);
date_default_timezone_set(App\Core\Config::get('APP_TIMEZONE', 'Asia/Taipei'));

$pdo = App\Core\Database::connection();
smokeCleanup($pdo);
$reset = static fn () => $pdo->exec('DELETE FROM rate_limits');
$hdr = static fn (array $r, string $name): string => preg_match('/^' . preg_quote($name, '/') . ':\s*(.*)$/mi', $r[2] ?? '', $m) ? trim($m[1]) : '';

// 註冊測試帳號（先用預設行為，不受限流干擾）
[$stu, , $uid, $email, $pw] = registerStudent($base, 'R');
Client::$resetLimits = false;   // 從這裡開始測真正的限流
$reset();
$anon = new Client($base);
$login = static fn (Client $c, string $e, string $p): array => $c->call('POST', '/auth/login', ['email' => $e, 'password' => $p]);

echo "\n── F-1 登入：IP+帳號 每分鐘 5 次失敗 ──\n";
$codes = [];
for ($i = 0; $i < 5; $i++) {
    $codes[] = $login($anon, $email, 'wrong-password-' . $i)[0];
}
check('前 5 次錯誤密碼都是 401', $codes === [401, 401, 401, 401, 401], implode(',', $codes));
$r = $login($anon, $email, 'wrong-password-x');
check('第 6 次 → 429 TOO_MANY_REQUESTS', $r[0] === 429 && code($r) === 'TOO_MANY_REQUESTS', why($r));
$ra = (int) $hdr($r, 'Retry-After');
check('有 Retry-After 標頭（1～60 秒）', $ra >= 1 && $ra <= 60, "Retry-After={$ra}");
$r = $login($anon, $email, $pw);
check('被限流時，連正確密碼也不放行（429）', $r[0] === 429, why($r));

echo "\n── 恢復與清除 ──\n";
$pdo->exec("UPDATE rate_limits SET window_start = NOW() - INTERVAL 2 MINUTE WHERE bucket = 'login_pair'");
$r = $login($anon, $email, $pw);
check('等視窗過了（模擬 2 分鐘後）→ 正確密碼可登入', $r[0] === 200, why($r));
$n = (int) $pdo->query("SELECT COUNT(*) FROM rate_limits WHERE bucket IN ('login_pair','login_email')")->fetchColumn();
check('登入成功會清掉該帳號的失敗計數', $n === 0, "剩 {$n} 筆");

echo "\n── F-1 登入：同一帳號累積 10 次 → 暫時鎖定 + 稽核 ──\n";
$reset();
$ips = [];
for ($i = 0; $i < 10; $i++) {   // 換「帳號桶」計數，繞過每分鐘 5 次的 IP+帳號桶：直接用 service 層以不同假 IP 累加
    $_SERVER['REMOTE_ADDR'] = '10.9.8.' . ($i + 1);
    (new App\Services\AuthThrottle())->recordLoginFailure($email);
}
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
$r = $login(new Client($base), $email, $pw);
check('帳號已鎖定：正確密碼也 429', $r[0] === 429, why($r));
$ra = (int) $hdr($r, 'Retry-After');
check('Retry-After 大約 15 分鐘內', $ra > 60 && $ra <= 900, "Retry-After={$ra}");
$a = (int) $pdo->query("SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.login_locked' AND target_id = {$uid}")->fetchColumn();
check('操作紀錄寫入 auth.login_locked（剛好一筆）', $a === 1, "筆數 {$a}");
$pdo->exec("UPDATE rate_limits SET window_start = NOW() - INTERVAL 20 MINUTE WHERE bucket = 'login_email'");
check('鎖定時間過後可再登入', $login(new Client($base), $email, $pw)[0] === 200);

echo "\n── 不存在的帳號 ──\n";
$reset();
$ghost = 'smoke+ghost' . bin2hex(random_bytes(2)) . '@example.test';
$g = new Client($base);
$rs = [];
for ($i = 0; $i < 11; $i++) {
    $_SERVER['REMOTE_ADDR'] = '10.7.6.' . ($i + 1);
    (new App\Services\AuthThrottle())->recordLoginFailure($ghost);
}
$_SERVER['REMOTE_ADDR'] = '127.0.0.1';
$a = (int) $pdo->query("SELECT COUNT(*) FROM audit_logs WHERE action = 'auth.login_locked' AND detail LIKE '%" . $ghost . "%'")->fetchColumn();
check('不存在的 Email 被鎖，不會寫稽核（不洩漏、不灌紀錄）', $a === 0);
$r1 = $login(new Client($base), $ghost, 'x');
$r2 = $login(new Client($base), 'smoke+nobody' . bin2hex(random_bytes(2)) . '@example.test', 'x');
check('被鎖的不存在帳號也回 429（與真實帳號行為一致），沒被鎖的仍是一般 401', $r1[0] === 429 && $r2[0] === 401, "{$r1[0]} / {$r2[0]}");

echo "\n── 同一 IP 的總量上限 ──\n";
$reset();
// 先送一次真實失敗登入，讓伺服器以它「實際看到的來源 IP」建立 login_ip 計數
//（localhost 在不同環境可能是 127.0.0.1 或 IPv6 的 ::1，不可硬編碼任一個），
// 再把這筆補到門檻、只保留 IP 桶，確保後續 429 確實來自「同 IP 總量上限」。
$login(new Client($base), 'smoke+someone@example.test', 'x');
$pdo->exec("DELETE FROM rate_limits WHERE bucket <> 'login_ip'");
$pdo->exec("UPDATE rate_limits SET hits = 30, window_start = NOW() WHERE bucket = 'login_ip'");
$r = $login(new Client($base), 'smoke+someone@example.test', 'x');
check('同 IP 15 分鐘 30 次失敗 → 429', $r[0] === 429, why($r));

echo "\n── F-2 註冊：每 IP 每小時 20 次 ──\n";
$reset();
$codes = [];
for ($i = 0; $i < 21; $i++) {
    $e = 'smoke+flood' . $i . bin2hex(random_bytes(2)) . '@example.test';
    $codes[] = (new Client($base))->call('POST', '/auth/register', ['username' => "灌{$i}", 'email' => $e, 'password' => 'Flood#Pass123'])[0];
}
check('前 20 次 201', count(array_filter(array_slice($codes, 0, 20), static fn ($c) => $c === 201)) === 20, implode(',', $codes));
check('第 21 次 → 429', $codes[20] === 429, (string) $codes[20]);

echo "\n── F-2 老師申請：每 IP 每小時 5 次 ──\n";
$reset();
$codes = [];
for ($i = 0; $i < 6; $i++) {
    $e = 'smoke+tflood' . $i . bin2hex(random_bytes(2)) . '@example.test';
    $codes[] = (new Client($base))->call('POST', '/auth/register-teacher', ['username' => "師{$i}", 'email' => $e, 'password' => 'Flood#Pass123', 'application_note' => '任教學校：測試'])[0];
}
check('前 5 次 201、第 6 次 429', array_slice($codes, 0, 5) === [201, 201, 201, 201, 201] && $codes[5] === 429, implode(',', $codes));
$r = (new Client($base))->call('POST', '/auth/register', ['username' => 'x', 'email' => 'smoke+after@example.test', 'password' => 'Flood#Pass123']);
check('老師申請的額度與學生註冊分開計算', $r[0] === 201, why($r));

echo "\n── F-4 安全標頭（API 回應）──\n";
$r = (new Client($base))->call('GET', '/health');
check('X-Content-Type-Options: nosniff', strtolower($hdr($r, 'X-Content-Type-Options')) === 'nosniff');
check('X-Frame-Options: DENY', strtoupper($hdr($r, 'X-Frame-Options')) === 'DENY');
check('Referrer-Policy: no-referrer', $hdr($r, 'Referrer-Policy') === 'no-referrer');
check('Content-Security-Policy 含 frame-ancestors \'none\'', str_contains($hdr($r, 'Content-Security-Policy'), "frame-ancestors 'none'"));
check('Cache-Control: no-store', str_contains($hdr($r, 'Cache-Control'), 'no-store'));
check('HTTP 環境不送 HSTS（只有 HTTPS 才送）', $hdr($r, 'Strict-Transport-Security') === '');

echo "\n── F-4 前端頁面標頭（router.php）──\n";
$origin = preg_replace('#/api/v1$#', '', $base);
$page = static function (string $url): array {
    $ch = curl_init($url);
    curl_setopt_array($ch, [CURLOPT_RETURNTRANSFER => true, CURLOPT_HEADER => true]);
    $raw = curl_exec($ch);
    $code = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $size = (int) curl_getinfo($ch, CURLINFO_HEADER_SIZE);
    curl_close($ch);
    return [$code, [], substr((string) $raw, 0, $size)];
};
foreach (['/' => 'index.html', '/admin' => 'admin.html'] as $path => $name) {
    if (!is_file($root . '/public/' . $name)) {
        echo "  – 略過 {$path}：public/{$name} 不存在（尚未部署前端 build）\n";
        continue;
    }
    $p = $page($origin . $path);
    $csp = $hdr($p, 'Content-Security-Policy');
    check("{$path} 200 且有 CSP（script-src 'self'、frame-ancestors 'none'）", $p[0] === 200 && str_contains($csp, "script-src 'self'") && str_contains($csp, "frame-ancestors 'none'"), "HTTP {$p[0]}");
    check("{$path} 有 X-Frame-Options: DENY 與 Referrer-Policy", strtoupper($hdr($p, 'X-Frame-Options')) === 'DENY' && $hdr($p, 'Referrer-Policy') === 'no-referrer');
}

$reset();
smokeCleanup($pdo);
Client::$resetLimits = true;
exit(summary());
