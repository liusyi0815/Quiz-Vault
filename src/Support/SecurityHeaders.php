<?php
declare(strict_types=1);

namespace App\Support;

/** 安全標頭：API 回應與前端頁面共用同一份（滲透測試報告 F-4） */
final class SecurityHeaders
{
    /**
     * 前端頁面的內容安全政策：
     *  - script 只能來自自己（Vite 打包後沒有內嵌 script）
     *  - style 允許內嵌（介面用了 style 屬性）與 Google Fonts
     *  - 圖片允許 data: / blob:（three.js 貼圖）；連線只能連自己（API 同源）
     *  - 不能被別的網站用 iframe 嵌入（防點擊劫持）
     */
    public const PAGE_CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        . "font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob:; connect-src 'self'; "
        . "frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'";

    public static function send(bool $api): void
    {
        header('X-Content-Type-Options: nosniff');
        header('X-Frame-Options: DENY');
        header('Referrer-Policy: no-referrer');
        header('Content-Security-Policy: ' . ($api ? "default-src 'none'; frame-ancestors 'none'" : self::PAGE_CSP));
        header('Permissions-Policy: camera=(), microphone=(), geolocation=()');
        // HSTS 只在 HTTPS 下送（在 HTTP 送沒有意義）；不加 includeSubDomains／preload，避免影響同網域的其他站
        $https = (!empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off') || ($_SERVER['HTTP_X_FORWARDED_PROTO'] ?? '') === 'https';
        if ($https) {
            header('Strict-Transport-Security: max-age=31536000');
        }
    }
}
