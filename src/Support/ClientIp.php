<?php
declare(strict_types=1);

namespace App\Support;

use App\Core\Config;

/**
 * 取得來源 IP（速率限制與稽核紀錄共用）。
 * 預設只信任連線本身的位址 REMOTE_ADDR；X-Forwarded-For 可以被任何人偽造。
 * 只有「前面確實有一層會覆寫這個標頭的反向代理」時，才把 TRUST_FORWARDED_FOR 設成 true，
 * 否則所有使用者會看起來都來自代理的 IP，速率限制會互相連坐。
 */
final class ClientIp
{
    public static function get(): string
    {
        if (Config::bool('TRUST_FORWARDED_FOR') && !empty($_SERVER['HTTP_X_FORWARDED_FOR'])) {
            // 代理會把真正的來源加在最後一個；取最後一個（最靠近我們的那一層代理看到的位址）
            $parts = array_map('trim', explode(',', (string) $_SERVER['HTTP_X_FORWARDED_FOR']));
            $ip = end($parts);
            if ($ip !== false && filter_var($ip, FILTER_VALIDATE_IP) !== false) {
                return $ip;
            }
        }
        return substr((string) ($_SERVER['REMOTE_ADDR'] ?? '0.0.0.0'), 0, 45);
    }
}
