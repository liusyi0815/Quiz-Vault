<?php
// 僅供開發／簡易部署用：php -S localhost:8000 -t public public/router.php
// 內建伺服器不讀 .htaccess，這裡手動處理三件事：
//   1. /api/v1/* 轉給前端控制器
//   2. /admin 對應到管理後台頁面 admin.html（前端 build 之後才有這個檔案）
//   3. 前端頁面（html）一律加上安全標頭（CSP、X-Frame-Options…），與 Apache 的 .htaccess 設定一致
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);

if (str_starts_with($path, '/api/v1/')) {
    require __DIR__ . '/api/index.php';
    return true;
}

$page = match (true) {
    $path === '/admin' || $path === '/admin/' || $path === '/admin.html' => 'admin.html',
    $path === '/' || $path === '/index.html'                              => 'index.html',
    default                                                               => null,
};
if ($page !== null && is_file(__DIR__ . '/' . $page)) {
    require_once dirname(__DIR__) . '/src/Support/SecurityHeaders.php';
    header('Content-Type: text/html; charset=utf-8');
    \App\Support\SecurityHeaders::send(api: false);
    readfile(__DIR__ . '/' . $page);
    return true;
}

return false; // 其他請求（css、js、圖片）交給內建伺服器處理靜態檔
