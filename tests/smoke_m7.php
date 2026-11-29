<?php
declare(strict_types=1);

/**
 * M7 冒煙測試：題目匯入（F-19）。需要 teacher1、teacher2 的密碼（同 smoke_m5.php）。
 *
 *   php tests/smoke_m7.php http://localhost:8000/api/v1
 */

require __DIR__ . '/support.php';

$root = dirname(__DIR__);
$base = rtrim($argv[1] ?? 'http://localhost:8000/api/v1', '/');
require $root . '/src/autoload.php';
App\Core\Config::load($root);
date_default_timezone_set(App\Core\Config::get('APP_TIMEZONE', 'Asia/Taipei'));

$pdo = App\Core\Database::connection();
smokeCleanup($pdo);

$m1 = getenv('TEACHER1_EMAIL') ?: 'teacher1@example.edu.tw';
$m2 = getenv('TEACHER2_EMAIL') ?: 'teacher2@example.edu.tw';
$p1 = testPassword('TEACHER1', $m1, $root);
$p2 = testPassword('TEACHER2', $m2, $root);
if ($p1 === null || $p2 === null) {
    fwrite(STDERR, "找不到老師密碼。請設定 TEACHER1_PASSWORD / TEACHER2_PASSWORD，或放 credentials-private.csv。\n");
    exit(2);
}
[$t1, $c1] = loginAs($base, $m1, $p1);
[$t2, $c2] = loginAs($base, $m2, $p2);
[$stu, $sC] = registerStudent($base, 'I');
$T1 = static fn (string $m, string $p, ?array $b = null): array => $t1->call($m, $p, $b, $c1);

$course = $T1('POST', '/courses', ['name' => '[smoke] 匯入課程'])[1]['data']['course_id'] ?? 0;
check('建立測試課程', $course > 0);
$count = static fn (): int => (int) $GLOBALS['pdo']->query("SELECT COUNT(*) FROM questions q JOIN chapters ch ON ch.chapter_id=q.chapter_id WHERE ch.course_id = {$GLOBALS['course']}")->fetchColumn();
$yn = static fn (string $c, bool $ok): array => ['content' => $c, 'is_correct' => $ok];

$good = [
    ['row' => 2, 'chapter' => '第一章', 'type' => 'single', 'content' => '1+1=?', 'difficulty' => 1, 'options' => [$yn('1', false), $yn('2', true)], 'tags' => ['[smoke] 算術']],
    ['row' => 3, 'chapter' => '第一章', 'type' => 'multiple', 'content' => '哪些是偶數？', 'difficulty' => 2, 'options' => [$yn('2', true), $yn('3', false), $yn('4', true)], 'explanation' => '2、4'],
    ['row' => 4, 'chapter' => '第二章', 'type' => 'truefalse', 'content' => '地球是圓的', 'options' => [$yn('對', true), $yn('錯', false)]],
    ['row' => 5, 'chapter' => '第二章', 'type' => 'short', 'content' => '說明 SQL'],
];
$body = static fn (array $q): array => ['course_id' => $course, 'questions' => $q];

echo "\n── 權限 ──\n";
check('學生 → 403', $stu->call('POST', '/questions/import', $body($good), $sC)[0] === 403);
check('別的老師 → 404（不洩漏課程存在）', $t2->call('POST', '/questions/import', $body($good), $c2)[0] === 404);
check('沒有 CSRF → 403', $t1->call('POST', '/questions/import', $body($good))[0] === 403);

echo "\n── 預覽（dry_run）──\n";
$r = $T1('POST', '/questions/import?dry_run=1', $body($good));
$d = $r[1]['data'] ?? [];
check('預覽 200：4 題都有效、2 個新章節', $r[0] === 200 && ($d['total'] ?? 0) === 4 && ($d['valid'] ?? 0) === 4 && ($d['new_chapters'] ?? []) === ['第一章', '第二章'], why($r));
check('預覽不寫入', $count() === 0 && (int) $pdo->query("SELECT COUNT(*) FROM chapters WHERE course_id=$course")->fetchColumn() === 0);

$bad = $good;
$bad[1]['options'] = [$yn('2', false), $yn('3', false), $yn('4', false)];   // 多選沒有正確答案
$bad[2]['chapter'] = '';                                                    // 章節空白
$bad[3]['type'] = 'essay';                                                  // 未知題型
$r = $T1('POST', '/questions/import?dry_run=1', $body($bad));
$d = $r[1]['data'] ?? [];
$rowsWithErr = array_values(array_unique(array_column($d['errors'] ?? [], 'row')));
check('預覽回報有錯的列號（3、4、5），valid=1', $r[0] === 200 && $rowsWithErr === [3, 4, 5] && ($d['valid'] ?? -1) === 1, why($r) . json_encode($d['errors'] ?? [], JSON_UNESCAPED_UNICODE));

echo "\n── 正式匯入 ──\n";
$r = $T1('POST', '/questions/import', $body($bad));
check('有錯誤 → 400，整批都沒寫入', $r[0] === 400 && code($r) === 'VALIDATION_FAILED' && $count() === 0
    && (int) $pdo->query("SELECT COUNT(*) FROM chapters WHERE course_id=$course")->fetchColumn() === 0, why($r));
check('錯誤 details 帶列號', str_contains(json_encode($r[1]['error']['details'] ?? [], JSON_UNESCAPED_UNICODE), '第 3 列'));
check('空陣列 → 400', $T1('POST', '/questions/import', $body([]))[0] === 400);
check('超過 200 題 → 400', $T1('POST', '/questions/import', $body(array_fill(0, 201, $good[0])))[0] === 400);
check('課程不存在 → 404', $T1('POST', '/questions/import', ['course_id' => 99999999, 'questions' => $good])[0] === 404);

$r = $T1('POST', '/questions/import', $body($good));
$d = $r[1]['data'] ?? [];
check('全部正確 → 201，匯入 4 題', $r[0] === 201 && ($d['imported'] ?? 0) === 4, why($r));
check('資料庫有 4 題、2 個章節', $count() === 4 && (int) $pdo->query("SELECT COUNT(*) FROM chapters WHERE course_id=$course")->fetchColumn() === 2);
check('選項、標籤、難度都寫入', (int) $pdo->query("SELECT COUNT(*) FROM question_options o JOIN questions q ON q.question_id=o.question_id JOIN chapters ch ON ch.chapter_id=q.chapter_id WHERE ch.course_id=$course")->fetchColumn() === 7
    && (int) $pdo->query("SELECT COUNT(*) FROM question_tags qt JOIN tags t ON t.tag_id=qt.tag_id WHERE t.name='[smoke] 算術'")->fetchColumn() === 1
    && (int) $pdo->query("SELECT difficulty FROM questions WHERE content='哪些是偶數？'")->fetchColumn() === 2);

$r = $T1('POST', '/questions/import', $body([['row' => 2, 'chapter' => ' 第一章 ', 'type' => 'short', 'content' => '再匯入一題'], ['row' => 3, 'chapter' => '第三章', 'type' => 'short', 'content' => '另一題']]));
check('章節名稱不分前後空白、已存在的重用；只新增「第三章」', $r[0] === 201 && ($r[1]['data']['new_chapters'] ?? []) === ['第三章']
    && (int) $pdo->query("SELECT COUNT(*) FROM chapters WHERE course_id=$course")->fetchColumn() === 3, why($r));
$r = $T1('GET', "/questions?course_id=$course&per_page=50");
check('匯入的題目在題庫列表看得到（共 6 題）', ($r[1]['meta']['total'] ?? 0) === 6, why($r));

smokeCleanup($pdo);
exit(summary());
