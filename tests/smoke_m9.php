<?php
declare(strict_types=1);

/**
 * M9 冒煙測試：註銷帳號（F-28）。不需要既有帳號密碼。
 *
 *   php tests/smoke_m9.php http://localhost:8000/api/v1
 */

require __DIR__ . '/support.php';

$root = dirname(__DIR__);
$base = rtrim($argv[1] ?? 'http://localhost:8000/api/v1', '/');
require $root . '/src/autoload.php';
App\Core\Config::load($root);
date_default_timezone_set(App\Core\Config::get('APP_TIMEZONE', 'Asia/Taipei'));

$pdo = App\Core\Database::connection();
smokeCleanup($pdo);
$exists = static fn (int $id): bool => (bool) $GLOBALS['pdo']->query("SELECT 1 FROM users WHERE user_id = $id")->fetchColumn();
$cnt = static fn (string $sql): int => (int) $GLOBALS['pdo']->query($sql)->fetchColumn();

echo "\n── 學生註銷 ──\n";
[$s, $sC, $sId, $sMail, $sPw] = registerStudent($base, 'D');
[$s2, $s2C, $s2Id] = registerStudent($base, 'E');   // 另一位學生：確認不會被牽連

// 老師（直接寫進資料庫，省去審核流程）建立課程、考卷，讓學生有修課、作答、收藏
$tMail = 'smoke+teacher' . bin2hex(random_bytes(2)) . '@example.test';
$tPw = 'TeachPw#' . bin2hex(random_bytes(3));
$pdo->prepare("INSERT INTO users (username, email, password_hash, role, approval_status) VALUES ('冒煙老師', ?, ?, 'teacher', 'approved')")->execute([$tMail, password_hash($tPw, PASSWORD_DEFAULT)]);
$tId = (int) $pdo->lastInsertId();
[$t, $tC] = loginAs($base, $tMail, $tPw);
$course = $t->call('POST', '/courses', ['name' => '[smoke] 註銷課程'], $tC)[1]['data']['course_id'] ?? 0;
$exam = $t->call('POST', '/exams', ['course_id' => $course, 'title' => '[smoke] 註銷考卷', 'duration_min' => 10], $tC)[1]['data']['exam_id'] ?? 0;
check('前置：課程、考卷建立成功', $course > 0 && $exam > 0);
$pdo->prepare("INSERT INTO course_enrollments (course_id, user_id) VALUES (?, ?), (?, ?)")->execute([$course, $sId, $course, $s2Id]);
$pdo->prepare("INSERT INTO exam_attempts (exam_id, user_id, attempt_no, started_at, status) VALUES (?, ?, 1, NOW(), 'in_progress'), (?, ?, 1, NOW(), 'in_progress')")->execute([$exam, $sId, $exam, $s2Id]);

check('沒有 CSRF → 403', $s->call('DELETE', '/me', ['confirm' => true])[0] === 403);
$r = $s->call('DELETE', '/me', [], $sC);
check('沒帶 confirm → 400，帳號還在', $r[0] === 400 && $exists($sId), why($r));
$r = $s->call('DELETE', '/me', ['confirm' => 'yes'], $sC);
check('confirm 不是 true → 400', $r[0] === 400, why($r));
check('未登入 → 401', (new Client($base))->call('DELETE', '/me', ['confirm' => true])[0] === 401);

$r = $s->call('DELETE', '/me', ['confirm' => true], $sC);
check('確認後 → 200', $r[0] === 200 && ($r[1]['data']['deleted'] ?? false) === true, why($r));
check('資料庫：使用者已移除', !$exists($sId));
check('資料庫：他的修課與作答也移除', $cnt("SELECT COUNT(*) FROM course_enrollments WHERE user_id=$sId") === 0 && $cnt("SELECT COUNT(*) FROM exam_attempts WHERE user_id=$sId") === 0);
check('登出：/me → 401', $s->call('GET', '/me')[0] === 401);
$r = (new Client($base))->call('POST', '/auth/login', ['email' => $sMail, 'password' => $sPw]);
check('不能再登入（401 INVALID_CREDENTIALS）', $r[0] === 401 && code($r) === 'INVALID_CREDENTIALS', why($r));
check('別的學生不受影響', $exists($s2Id) && $cnt("SELECT COUNT(*) FROM exam_attempts WHERE user_id=$s2Id") === 1 && $s2->call('GET', '/me')[0] === 200);
[$s3, , , $s3Mail, $s3Pw] = registerStudent($base, 'F');
$r = (new Client($base))->call('POST', '/auth/register', ['username' => '重新註冊', 'email' => $sMail, 'password' => $sPw]);
check('同一個 Email 可以重新註冊', $r[0] === 201, why($r));

echo "\n── 被鎖定過的學生也能註銷（audit_logs 外鍵）──\n";
[$s4, $s4C, $s4Id, $s4Mail] = registerStudent($base, 'G');
$pdo->prepare("INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail) VALUES (?, 'auth.login_locked', 'user', ?, '{}')")->execute([$s4Id, $s4Id]);
$r = $s4->call('DELETE', '/me', ['confirm' => true], $s4C);
check('有鎖定紀錄也能註銷', $r[0] === 200 && !$exists($s4Id), why($r));

echo "\n── 老師註銷 ──\n";
$r = $t->call('DELETE', '/me', ['confirm' => true], $tC);
check('還有課程／考卷 → 409 TEACHER_HAS_DATA，帳號保留', $r[0] === 409 && code($r) === 'TEACHER_HAS_DATA' && $exists($tId), why($r));
echo "  -- 刪除課程（連同底下的資料）--\n";
$ch = $t->call('POST', "/courses/$course/chapters", ['name' => '[smoke] 章節'], $tC)[1]['data']['chapter_id'] ?? 0;
$q = $t->call('POST', '/questions', ['chapter_id' => $ch, 'type' => 'single', 'content' => '[smoke] 註銷用題目', 'difficulty' => 1,
    'options' => [['content' => 'A', 'is_correct' => true], ['content' => 'B', 'is_correct' => false]]], $tC)[1]['data']['question_id'] ?? 0;
check('前置：章節、題目建立成功', $ch > 0 && $q > 0);
$pdo->prepare("INSERT INTO exam_questions (exam_id, question_id, score, sort_order) VALUES (?, ?, 10, 1)")->execute([$exam, $q]);
$r = $t->call('DELETE', "/courses/$course", null, $tC);
check('一般刪除：課程不是空的 → 409 COURSE_NOT_EMPTY', $r[0] === 409 && code($r) === 'COURSE_NOT_EMPTY', why($r));
$r = $s2->call('DELETE', "/courses/$course?cascade=1", null, $s2C);
check('學生不能刪課程 → 403', $r[0] === 403, why($r));
[$t2, $t2C, $t2Id] = (static function () use ($pdo, $base) {
    $m = 'smoke+teacher2' . bin2hex(random_bytes(2)) . '@example.test'; $p = 'TeachPw#' . bin2hex(random_bytes(3));
    $pdo->prepare("INSERT INTO users (username, email, password_hash, role, approval_status) VALUES ('冒煙老師二', ?, ?, 'teacher', 'approved')")->execute([$m, password_hash($p, PASSWORD_DEFAULT)]);
    return [...loginAs($base, $m, $p), (int) $pdo->lastInsertId()];
})();
$r = $t2->call('DELETE', "/courses/$course?cascade=1", null, $t2C);
check('別的老師不能刪 → 403/404，課程還在', in_array($r[0], [403, 404], true) && $cnt("SELECT COUNT(*) FROM courses WHERE course_id=$course") === 1, why($r));
$r = $t->call('DELETE', "/courses/$course?cascade=1", null, $tC);
$del = $r[1]['data']['deleted'] ?? [];
check('連同刪除 → 200，回報刪了什麼', $r[0] === 200 && ($del['exams'] ?? 0) === 1 && ($del['questions'] ?? 0) === 1 && ($del['chapters'] ?? 0) === 1 && ($del['attempts'] ?? 0) === 1 && ($del['students'] ?? 0) === 1, json_encode($del));
check('資料庫：課程、章節、題目、考卷、作答、修課都不見', $cnt("SELECT COUNT(*) FROM courses WHERE course_id=$course") === 0
    && $cnt("SELECT COUNT(*) FROM chapters WHERE chapter_id=$ch") === 0 && $cnt("SELECT COUNT(*) FROM questions WHERE question_id=$q") === 0
    && $cnt("SELECT COUNT(*) FROM exams WHERE exam_id=$exam") === 0 && $cnt("SELECT COUNT(*) FROM exam_attempts WHERE exam_id=$exam") === 0
    && $cnt("SELECT COUNT(*) FROM course_enrollments WHERE course_id=$course") === 0);
check('學生本人帳號不受影響', $exists($s2Id));
$pdo->exec("DELETE FROM users WHERE user_id = $t2Id");
$r = $t->call('DELETE', '/me', ['confirm' => true], $tC);
check('沒有教學資料 → 200，帳號移除', $r[0] === 200 && !$exists($tId), why($r));

echo "\n── 管理員 ──\n";
$aMail = 'smoke+admin' . bin2hex(random_bytes(2)) . '@example.test';
$aPw = 'AdminPw#' . bin2hex(random_bytes(3));
$pdo->prepare("INSERT INTO users (username, email, password_hash, role, approval_status) VALUES ('冒煙管理員', ?, ?, 'admin', 'approved')")->execute([$aMail, password_hash($aPw, PASSWORD_DEFAULT)]);
$aId = (int) $pdo->lastInsertId();
[$a, $aC] = loginAs($base, $aMail, $aPw);
$r = $a->call('DELETE', '/me', ['confirm' => true], $aC);
check('管理員不能自行註銷 → 409 CANNOT_DELETE_ADMIN', $r[0] === 409 && code($r) === 'CANNOT_DELETE_ADMIN' && $exists($aId), why($r));

smokeCleanup($pdo);
$pdo->exec("DELETE FROM users WHERE user_id = $aId");
exit(summary());
