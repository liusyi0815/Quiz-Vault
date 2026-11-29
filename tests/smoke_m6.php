<?php
declare(strict_types=1);

/**
 * M6 冒煙測試：老師申請與審核（F-23）、管理操作紀錄（F-24）、全站數據（F-25）、管理員重設密碼（F-22）。
 *
 * 需要管理員密碼：環境變數 ADMIN_PASSWORD，或 credentials-private.csv（同 smoke_m5.php）。
 *
 *   php tests/smoke_m6.php http://localhost:8000/api/v1
 *
 * 測試資料都是 smoke+...@example.test 與 [smoke] 開頭的標籤，結束時自動清除。
 */

require __DIR__ . '/support.php';

$root = dirname(__DIR__);
$base = rtrim($argv[1] ?? 'http://localhost:8000/api/v1', '/');
require $root . '/src/autoload.php';
App\Core\Config::load($root);
date_default_timezone_set(App\Core\Config::get('APP_TIMEZONE', 'Asia/Taipei'));

$adminMail = getenv('ADMIN_EMAIL') ?: 'admin@example.edu.tw';
$adminPw = testPassword('ADMIN', $adminMail, $root);
if ($adminPw === null) {
    fwrite(STDERR, "找不到 {$adminMail} 的密碼。請設定環境變數 ADMIN_PASSWORD，或把 credentials-private.csv 放在專案根目錄。\n");
    exit(2);
}

$pdo = App\Core\Database::connection();
smokeCleanup($pdo);

[$admin, $aC, $adminId] = loginAs($base, $adminMail, $adminPw);
$A = static fn (string $m, string $p, ?array $b = null): array => $admin->call($m, $p, $b, $aC);
[$stu, $stuC] = registerStudent($base, 'S');

/** 取得 data 欄位（找不到回空陣列） */
$data = static fn (array $r): array => $r[1]['data'] ?? [];
$auditCount = static fn (): int => (int) $pdo->query('SELECT COUNT(*) FROM audit_logs')->fetchColumn();

// 申請用的帳號
$tag = bin2hex(random_bytes(2));
$tMail = strtolower("smoke+T{$tag}@example.test");
$tPw = 'TeachPw#' . bin2hex(random_bytes(3));
$application = ['username' => '冒煙老師', 'email' => $tMail, 'password' => $tPw, 'application_note' => '資訊系兼任講師，開設資料庫課程'];

echo "\n── 1. 老師申請 ──\n";
$anon = new Client($base);
$r = $anon->call('POST', '/auth/register-teacher', ['username' => 'x']);
check('缺欄位 → 400', $r[0] === 400 && code($r) === 'VALIDATION_FAILED', why($r));
$r = $anon->call('POST', '/auth/register-teacher', ['username' => 'x', 'email' => $tMail, 'password' => 'short']);
check('密碼太短 → 400', $r[0] === 400, why($r));
$r = $anon->call('POST', '/auth/register-teacher', array_merge($application, ['application_note' => str_repeat('字', 256)]));
check('說明超過 255 字 → 400', $r[0] === 400, why($r));
$r = $anon->call('POST', '/auth/register-teacher', $application);
check('申請成功 → 201 且狀態是待審核', $r[0] === 201 && ($data($r)['status'] ?? '') === 'pending', why($r));
check('申請完不會自動登入', $anon->call('GET', '/me')[0] === 401);
$r = $anon->call('POST', '/auth/register-teacher', $application);
check('同一個 Email 再申請（還在待審核）→ 409 EMAIL_TAKEN', $r[0] === 409 && code($r) === 'EMAIL_TAKEN', why($r));
$r = $anon->call('POST', '/auth/register', ['username' => 's', 'email' => $tMail, 'password' => 'Whatever#123']);
check('用同一個 Email 註冊學生 → 409', $r[0] === 409, why($r));
$row = $pdo->query("SELECT role, approval_status, is_active, application_note FROM users WHERE email = " . $pdo->quote($tMail))->fetch();
check('資料庫：role=teacher、pending、說明有存', ($row['role'] ?? '') === 'teacher' && ($row['approval_status'] ?? '') === 'pending' && ($row['application_note'] ?? '') === $application['application_note']);
$teacherId = (int) $pdo->query("SELECT user_id FROM users WHERE email = " . $pdo->quote($tMail))->fetchColumn();

$r = $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw]);
check('待審核登入 → 403 ACCOUNT_PENDING', $r[0] === 403 && code($r) === 'ACCOUNT_PENDING', why($r));
$r = $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => 'WrongPassword#1']);
check('待審核但密碼錯 → 401（不透露審核狀態）', $r[0] === 401 && code($r) === 'INVALID_CREDENTIALS', why($r));
check('待審核登入後仍然沒有 session', $anon->call('GET', '/me')[0] === 401);

echo "\n── 2. 權限 ──\n";
foreach ([
    ['GET', '/admin/teacher-applications'], ['GET', '/admin/teacher-reviews'], ['GET', '/admin/audit-logs'],
    ['GET', '/admin/stats/overview'], ['GET', '/admin/stats/daily-attempts'],
    ['POST', "/admin/teacher-applications/{$teacherId}/approve"],
] as [$m, $p]) {
    $u = (new Client($base))->call($m, $p);
    check("未登入 {$m} {$p} → 401", $u[0] === 401, why($u));
    $s = $stu->call($m, $p, $m === 'POST' ? [] : null, $stuC);
    check("學生 {$m} {$p} → 403", $s[0] === 403, why($s));
}

echo "\n── 3. 待審核清單 ──\n";
$r = $A('GET', '/admin/teacher-applications');
$mine = array_values(array_filter($data($r), static fn (array $u): bool => $u['email'] === $tMail));
check('清單看得到這位申請人', $r[0] === 200 && count($mine) === 1, why($r));
check('清單有說明、申請時間、狀態', ($mine[0]['application_note'] ?? '') === $application['application_note'] && ($mine[0]['approval_status'] ?? '') === 'pending' && ($mine[0]['applied_at'] ?? null) !== null);
check('清單沒有密碼雜湊', !str_contains(json_encode($r[1]), 'password_hash'));
check('清單只有待審核的老師', count(array_filter($data($r), static fn (array $u): bool => $u['role'] !== 'teacher' || $u['approval_status'] !== 'pending')) === 0);
$r = $A('GET', '/admin/users?approval_status=pending&q=' . rawurlencode($tMail));
check('使用者列表可用 approval_status 篩選', $r[0] === 200 && count($data($r)) === 1, why($r));
check('approval_status 值不合法 → 400', $A('GET', '/admin/users?approval_status=zzz')[0] === 400);
$r = $A('PATCH', "/admin/users/{$teacherId}", ['is_active' => false]);
check('待審核的帳號不能直接改狀態 → 409 REVIEW_REQUIRED', $r[0] === 409 && code($r) === 'REVIEW_REQUIRED', why($r));

echo "\n── 4. 退回（附原因）──\n";
$rej = "/admin/teacher-applications/{$teacherId}/reject";
$before = $auditCount();
check('沒給原因 → 400', $A('POST', $rej, [])[0] === 400);
check('原因代碼不合法 → 400', $A('POST', $rej, ['reason_code' => 'zzz'])[0] === 400);
$r = $A('POST', $rej, ['reason_code' => 'other']);
check('選「其他」卻沒寫說明 → 400', $r[0] === 400 && ($r[1]['error']['details'][0]['field'] ?? '') === 'reason_note', why($r));
check('說明超過 255 字 → 400', $A('POST', $rej, ['reason_code' => 'other', 'reason_note' => str_repeat('字', 256)])[0] === 400);
check('驗證失敗不留任何紀錄', $auditCount() === $before && (int) $pdo->query("SELECT COUNT(*) FROM teacher_reviews WHERE user_id = {$teacherId}")->fetchColumn() === 0);
check('找不到的申請 → 404', $A('POST', '/admin/teacher-applications/99999999/reject', ['reason_code' => 'incomplete_info'])[0] === 404);
check('對學生退回 → 409 NOT_PENDING', code($A('POST', "/admin/teacher-applications/" . (int) $pdo->query("SELECT user_id FROM users WHERE role='student' LIMIT 1")->fetchColumn() . "/reject", ['reason_code' => 'incomplete_info'])) === 'NOT_PENDING');

$r = $A('POST', $rej, ['reason_code' => 'incomplete_info', 'reason_note' => '  缺少任教單位  ']);
check('退回成功 → 200', $r[0] === 200, why($r));
check('回應有更新後的使用者與審核紀錄', ($data($r)['user']['approval_status'] ?? '') === 'rejected' && ($data($r)['review']['decision'] ?? '') === 'rejected' && ($data($r)['review']['reason_note'] ?? '') === '缺少任教單位');
check('審核紀錄記下是哪位管理員', ($data($r)['review']['admin']['user_id'] ?? 0) === $adminId);
check('退回後不在待審核清單', count(array_filter($data($A('GET', '/admin/teacher-applications')), static fn (array $u): bool => $u['email'] === $tMail)) === 0);
$r = $A('POST', $rej, ['reason_code' => 'incomplete_info']);
check('已經退回的不能再退回 → 409 NOT_PENDING', $r[0] === 409 && code($r) === 'NOT_PENDING', why($r));
check('已經退回的不能直接核准 → 409', code($A('POST', "/admin/teacher-applications/{$teacherId}/approve")) === 'NOT_PENDING');

$r = $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw]);
check('被退回登入 → 403 ACCOUNT_REJECTED', $r[0] === 403 && code($r) === 'ACCOUNT_REJECTED', why($r));
check('並告知退回原因', ($r[1]['error']['details'][0]['reason_code'] ?? '') === 'incomplete_info' && ($r[1]['error']['details'][0]['reason_note'] ?? '') === '缺少任教單位');
check('被退回但密碼錯 → 401', $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => 'Nope#12345'])[0] === 401);

echo "\n── 5. 重新申請 ──\n";
$tPw2 = 'TeachPw2#' . bin2hex(random_bytes(3));
$r = $anon->call('POST', '/auth/register-teacher', ['username' => '冒煙老師（補件）', 'email' => $tMail, 'password' => $tPw2, 'application_note' => '已補上任教單位：某某大學']);
check('被退回的申請人可以重新申請 → 201', $r[0] === 201, why($r));
check('重新申請後回到待審核', $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw2])[1]['error']['code'] === 'ACCOUNT_PENDING');
check('舊密碼不能用了 → 401', $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw])[0] === 401);
check('重新申請不會多出一個帳號', (int) $pdo->query("SELECT COUNT(*) FROM users WHERE email = " . $pdo->quote($tMail))->fetchColumn() === 1);
$mine = array_values(array_filter($data($A('GET', '/admin/teacher-applications')), static fn (array $u): bool => $u['email'] === $tMail));
check('清單顯示新的說明與姓名', ($mine[0]['application_note'] ?? '') === '已補上任教單位：某某大學' && ($mine[0]['username'] ?? '') === '冒煙老師（補件）');

echo "\n── 6. 核准 ──\n";
$appr = "/admin/teacher-applications/{$teacherId}/approve";
$r = $A('POST', $appr);
check('核准成功 → 200', $r[0] === 200 && ($data($r)['user']['approval_status'] ?? '') === 'approved' && ($data($r)['review']['decision'] ?? '') === 'approved', why($r));
check('核准的紀錄沒有原因', array_key_exists('reason_code', $data($r)['review'] ?? []) && $data($r)['review']['reason_code'] === null);
check('重複核准 → 409 NOT_PENDING', code($A('POST', $appr)) === 'NOT_PENDING');
check('核准後不能再退回 → 409', code($A('POST', $rej, ['reason_code' => 'incomplete_info'])) === 'NOT_PENDING');
$r = $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw2]);
check('核准後可以登入，角色是 teacher', $r[0] === 200 && ($data($r)['user']['role'] ?? '') === 'teacher' && ($data($r)['must_change_password'] ?? true) === false, why($r));
$tCsrf = (string) ($data($r)['csrf_token'] ?? '');
check('核准後老師可以使用老師功能（GET /tags）', $anon->call('GET', '/tags', null, $tCsrf)[0] === 200);
check('老師仍然不能用管理員功能', $anon->call('GET', '/admin/audit-logs', null, $tCsrf)[0] === 403);
check('核准後，這個帳號可以被一般的使用者管理停用', $A('PATCH', "/admin/users/{$teacherId}", ['is_active' => false])[0] === 200);
$r = $anon->call('POST', '/auth/login', ['email' => $tMail, 'password' => $tPw2]);
check('停用後登入 → 403 ACCOUNT_DISABLED', $r[0] === 403 && code($r) === 'ACCOUNT_DISABLED', why($r));
check('恢復帳號', $A('PATCH', "/admin/users/{$teacherId}", ['is_active' => true])[0] === 200);

echo "\n── 7. 審核歷史 ──\n";
$r = $A('GET', '/admin/teacher-reviews?user_id=' . $teacherId);
$h = $data($r);
check('這位老師有 2 筆審核紀錄（退回、核准）', $r[0] === 200 && count($h) === 2, why($r));
check('新的在前：先看到核准', ($h[0]['decision'] ?? '') === 'approved' && ($h[1]['decision'] ?? '') === 'rejected');
check('每筆有老師、管理員、原因、時間', isset($h[1]['teacher']['email'], $h[1]['admin']['username'], $h[1]['created_at']) && ($h[1]['reason_code'] ?? '') === 'incomplete_info');
check('分頁 meta', ($r[1]['meta']['total'] ?? 0) === 2);
$r = $A('GET', '/admin/teacher-reviews?decision=rejected&user_id=' . $teacherId);
check('decision 篩選', count($data($r)) === 1 && ($data($r)[0]['decision'] ?? '') === 'rejected');
check('decision 不合法 → 400', $A('GET', '/admin/teacher-reviews?decision=zzz')[0] === 400);
$r = $A('GET', '/admin/teacher-reviews?per_page=1&page=2&user_id=' . $teacherId);
check('分頁：第 2 頁只有 1 筆', count($data($r)) === 1 && ($data($r)[0]['decision'] ?? '') === 'rejected');

echo "\n── 8. 管理操作紀錄 ──\n";
$logs = static fn (string $q = ''): array => $A('GET', '/admin/audit-logs' . $q);
$r = $logs('?target_id=' . $teacherId . '&target_type=user');
$byAction = array_count_values(array_column($data($r), 'action'));
check('老師審核都有紀錄（退回 1、核准 1）', ($byAction['teacher.reject'] ?? 0) === 1 && ($byAction['teacher.approve'] ?? 0) === 1, json_encode($byAction));
check('停用與恢復各有一筆 user.update', ($byAction['user.update'] ?? 0) === 2);
$rej1 = array_values(array_filter($data($r), static fn (array $l): bool => $l['action'] === 'teacher.reject'))[0] ?? [];
check('紀錄有操作者、對象、原因、IP、時間', ($rej1['actor']['user_id'] ?? 0) === $adminId && ($rej1['target_id'] ?? 0) === $teacherId && ($rej1['detail']['reason_code'] ?? '') === 'incomplete_info' && ($rej1['ip'] ?? '') !== '' && ($rej1['created_at'] ?? '') !== '');
$upd = array_values(array_filter($data($r), static fn (array $l): bool => $l['action'] === 'user.update'))[0] ?? [];
check('user.update 記下變更前後', ($upd['detail']['changes']['is_active'] ?? null) === [false, true] || ($upd['detail']['changes']['is_active'] ?? null) === [true, false], json_encode($upd['detail'] ?? null));

// 建立帳號
$cMail = strtolower("smoke+C{$tag}@example.test");
$n0 = $auditCount();
$r = $A('POST', '/admin/users', ['username' => '冒煙新老師', 'email' => $cMail, 'role' => 'teacher']);
$tempPw = (string) ($data($r)['temp_password'] ?? '');
$newId = (int) ($data($r)['user']['user_id'] ?? 0);
check('建立帳號 → 201，直接是已核准', $r[0] === 201 && ($data($r)['user']['approval_status'] ?? '') === 'approved' && $tempPw !== '', why($r));
check('建立帳號寫入一筆 user.create', $auditCount() === $n0 + 1);
check('建立失敗（Email 重複）不寫紀錄', $A('POST', '/admin/users', ['username' => 'x', 'email' => $cMail, 'role' => 'teacher'])[0] === 409 && $auditCount() === $n0 + 1);

// 重設密碼
$n1 = $auditCount();
$r = $A('POST', "/admin/users/{$newId}/reset-password");
$tempPw2 = (string) ($data($r)['temp_password'] ?? '');
check('重設密碼 → 200 並回傳臨時密碼', $r[0] === 200 && strlen($tempPw2) >= 12 && ($data($r)['must_change_password'] ?? false) === true, why($r));
check('重設密碼寫入 user.reset_password', $auditCount() === $n1 + 1);
check('重設自己 → 409 且不寫紀錄', code($A('POST', "/admin/users/{$adminId}/reset-password")) === 'CANNOT_MODIFY_SELF' && $auditCount() === $n1 + 1);
$all = json_encode($pdo->query('SELECT detail FROM audit_logs')->fetchAll(PDO::FETCH_COLUMN));
check('紀錄裡找不到任何密碼（臨時密碼、申請密碼）', !str_contains($all, $tempPw) && !str_contains($all, $tempPw2) && !str_contains($all, $tPw) && !str_contains($all, $tPw2) && !str_contains($all, 'password'));

// 改角色、沒有實際變更、失敗
$n2 = $auditCount();
$r = $A('PATCH', "/admin/users/{$newId}", ['role' => 'admin']);
check('改角色 → 200', $r[0] === 200 && ($data($r)['user']['role'] ?? '') === 'admin', why($r));
check('改角色寫入紀錄且有前後值', $auditCount() === $n2 + 1 && ($data($logs('?action=user.update&target_id=' . $newId))[0]['detail']['changes']['role'] ?? null) === ['teacher', 'admin']);
check('沒有實際變更（重送同樣內容）→ 200 但不寫紀錄', $A('PATCH', "/admin/users/{$newId}", ['role' => 'admin'])[0] === 200 && $auditCount() === $n2 + 1);
check('改自己 → 409 且不寫紀錄', code($A('PATCH', "/admin/users/{$adminId}", ['is_active' => false])) === 'CANNOT_MODIFY_SELF' && $auditCount() === $n2 + 1);
$A('PATCH', "/admin/users/{$newId}", ['role' => 'teacher']);

// 刪標籤
$tagName = '[smoke]審核測試' . $tag;
$tg = $A('POST', '/tags', ['name' => $tagName]);
$tagId = (int) ($data($tg)['tag_id'] ?? 0);
$n3 = $auditCount();
check('刪除標籤 → 204', $A('DELETE', "/tags/{$tagId}")[0] === 204);
$l = $data($logs('?action=tag.delete&target_id=' . $tagId))[0] ?? [];
check('刪標籤寫入 tag.delete，含名稱', $auditCount() === $n3 + 1 && ($l['detail']['name'] ?? '') === $tagName && ($l['target_type'] ?? '') === 'tag');
check('刪不存在的標籤 → 404 且不寫紀錄', $A('DELETE', "/tags/{$tagId}")[0] === 404 && $auditCount() === $n3 + 1);

// 篩選與分頁
$r = $logs('?action=teacher.approve&actor_id=' . $adminId);
check('action + actor_id 篩選', $r[0] === 200 && count($data($r)) >= 1 && count(array_filter($data($r), static fn (array $l): bool => $l['action'] !== 'teacher.approve')) === 0);
check('meta 附上可篩選的 action 清單', in_array('teacher.approve', $r[1]['meta']['actions'] ?? [], true));
check('actor_id 沒有符合 → 空清單', $data($logs('?actor_id=99999999')) === []);
$r = $logs('?per_page=2&page=1');
check('分頁 per_page=2', count($data($r)) === 2 && ($r[1]['meta']['total'] ?? 0) > 2);
$ids = array_column($data($r), 'log_id');
check('新的在前', $ids[0] > $ids[1]);
check('from 在未來 → 空清單', $data($logs('?from=' . rawurlencode(isoAt(86400)))) === []);
check('from 在過去 → 有資料', count($data($logs('?from=' . rawurlencode(isoAt(-3600)) . '&target_id=' . $teacherId))) >= 1);
check('to 在很久以前 → 空清單', $data($logs('?to=2000-01-01T00:00:00%2B08:00')) === []);
check('from 格式錯誤 → 400', $logs('?from=yesterday')[0] === 400);
check('紀錄只能看、不能改：沒有寫入路由', $A('POST', '/admin/audit-logs', [])[0] === 404 || $A('POST', '/admin/audit-logs', [])[0] === 405);

echo "\n── 9. 全站數據 ──\n";
$r = $A('GET', '/admin/stats/overview');
$o = $data($r);
check('overview → 200 且結構完整', $r[0] === 200 && isset($o['users']['students'], $o['users']['teachers'], $o['users']['admins'], $o['users']['disabled'], $o['users']['pending_teachers'], $o['content']['courses'], $o['content']['questions'], $o['content']['exams']['published'], $o['attempts']['total']), why($r));
$q = static fn (string $sql): int => (int) $pdo->query($sql)->fetchColumn();
check('學生數 = 資料庫啟用中的學生', $o['users']['students'] === $q("SELECT COUNT(*) FROM users WHERE role='student' AND is_active=1"));
check('老師數 = 已核准且啟用中的老師', $o['users']['teachers'] === $q("SELECT COUNT(*) FROM users WHERE role='teacher' AND is_active=1 AND approval_status='approved'"));
check('管理員數、課程數、題目數', $o['users']['admins'] === $q("SELECT COUNT(*) FROM users WHERE role='admin' AND is_active=1") && $o['content']['courses'] === $q('SELECT COUNT(*) FROM courses') && $o['content']['questions'] === $q('SELECT COUNT(*) FROM questions'));
check('考卷數：草稿 + 已發佈 + 已關閉 = 全部', array_sum($o['content']['exams']) === $q('SELECT COUNT(*) FROM exams'));
check('作答數：三種狀態加起來 = 總數', $o['attempts']['in_progress'] + $o['attempts']['submitted'] + $o['attempts']['graded'] === $o['attempts']['total'] && $o['attempts']['total'] === $q('SELECT COUNT(*) FROM exam_attempts'));
// 新申請會讓待審核數 +1，審核後 -1
$pend0 = $o['users']['pending_teachers'];
$p2Mail = strtolower("smoke+P{$tag}@example.test");
$anon->call('POST', '/auth/register-teacher', ['username' => '冒煙待審', 'email' => $p2Mail, 'password' => 'PendPw#12345']);
check('新申請 → 待審核數 +1', $data($A('GET', '/admin/stats/overview'))['users']['pending_teachers'] === $pend0 + 1);
$stuBefore = $o['users']['students'];
registerStudent($base, 'Z');
check('新註冊學生 → 學生數 +1', $data($A('GET', '/admin/stats/overview'))['users']['students'] === $stuBefore + 1);

$r = $A('GET', '/admin/stats/daily-attempts');
$d = $data($r);
check('daily-attempts 預設 14 天', $r[0] === 200 && ($d['days'] ?? 0) === 14 && count($d['series'] ?? []) === 14, why($r));
check('由舊到新，最後一天是今天', ($d['series'][13]['date'] ?? '') === date('Y-m-d') && $d['series'][0]['date'] < $d['series'][13]['date']);
check('每天都有 started 與 submitted（沒有資料補 0）', count(array_filter($d['series'], static fn (array $s): bool => !isset($s['started'], $s['submitted']) || !is_int($s['started']))) === 0);
$from = date('Y-m-d', strtotime('-13 days'));
check('14 天內開始作答的總數 = 資料庫', array_sum(array_column($d['series'], 'started')) === $q("SELECT COUNT(*) FROM exam_attempts WHERE started_at >= '{$from} 00:00:00'"));
check('14 天內交卷的總數 = 資料庫', array_sum(array_column($d['series'], 'submitted')) === $q("SELECT COUNT(*) FROM exam_attempts WHERE submitted_at >= '{$from} 00:00:00'"));
$d7 = $data($A('GET', '/admin/stats/daily-attempts?days=7'));
check('days=7 → 7 筆', count($d7['series'] ?? []) === 7);
check('days=0 → 400', $A('GET', '/admin/stats/daily-attempts?days=0')[0] === 400);
check('days=91 → 400', $A('GET', '/admin/stats/daily-attempts?days=91')[0] === 400);
check('days=abc → 400', $A('GET', '/admin/stats/daily-attempts?days=abc')[0] === 400);

echo "\n── 10. 管理員自己 ──\n";
$r = (new Client($base))->call('POST', '/auth/login', ['email' => $adminMail, 'password' => $adminPw]);
check('管理員仍可登入（審核狀態是 approved）', $r[0] === 200 && ($data($r)['user']['role'] ?? '') === 'admin');
check('student 的 POST /auth/register 帶 role=teacher 仍然只會變成學生', (function () use ($base, $pdo): bool {
    $c = new Client($base);
    $mail = strtolower('smoke+R' . bin2hex(random_bytes(2)) . '@example.test');
    $c->call('POST', '/auth/register', ['username' => 'r', 'email' => $mail, 'password' => 'Regular#12345', 'role' => 'teacher']);
    $row = $pdo->query('SELECT role, approval_status FROM users WHERE email = ' . $pdo->quote($mail))->fetch();
    return ($row['role'] ?? '') === 'student' && ($row['approval_status'] ?? '') === 'approved';
})());

smokeCleanup($pdo);
check('清除後沒有測試帳號、審核歷史也一併清除', $q("SELECT COUNT(*) FROM users WHERE email LIKE 'smoke+%'") === 0 && $q("SELECT COUNT(*) FROM teacher_reviews WHERE user_id = {$teacherId}") === 0);
check('清除後沒有測試相關的操作紀錄', $q("SELECT COUNT(*) FROM audit_logs WHERE detail LIKE '%smoke+%' OR detail LIKE '%[smoke]%'") === 0);

exit(summary());
