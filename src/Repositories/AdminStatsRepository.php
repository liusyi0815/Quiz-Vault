<?php
declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;

/** F-25 全站數據：只做彙總查詢 */
final class AdminStatsRepository
{
    public function overview(): array
    {
        $pdo = Database::connection();
        $one = static fn (string $sql): array => $pdo->query($sql)->fetch();

        return [
            'users' => $one(
                "SELECT
                   SUM(role = 'student' AND is_active = 1)                              AS students,
                   SUM(role = 'teacher' AND is_active = 1 AND approval_status = 'approved') AS teachers,
                   SUM(role = 'admin'   AND is_active = 1)                              AS admins,
                   SUM(is_active = 0)                                                   AS disabled,
                   SUM(role = 'teacher' AND approval_status = 'pending')                AS pending_teachers
                 FROM users"
            ),
            'content' => [
                'courses'   => (int) $pdo->query('SELECT COUNT(*) FROM courses')->fetchColumn(),
                'questions' => (int) $pdo->query('SELECT COUNT(*) FROM questions')->fetchColumn(),
            ] + $one(
                "SELECT SUM(status = 'draft') AS exams_draft, SUM(status = 'published') AS exams_published,
                        SUM(status = 'closed') AS exams_closed FROM exams"
            ),
            'attempts' => $one(
                "SELECT COUNT(*) AS total, SUM(status = 'in_progress') AS in_progress,
                        SUM(status = 'submitted') AS submitted, SUM(status = 'graded') AS graded
                 FROM exam_attempts"
            ),
        ];
    }

    /**
     * 每天「開始作答」與「交卷」的次數。
     * @return array<string,array{started:int,submitted:int}> 以日期（Y-m-d）為鍵；沒有資料的日子不在裡面
     */
    public function dailyAttempts(string $fromDate): array
    {
        $pdo = Database::connection();
        $out = [];

        $stmt = $pdo->prepare('SELECT DATE(started_at) AS d, COUNT(*) AS n FROM exam_attempts WHERE started_at >= :f GROUP BY d');
        $stmt->execute(['f' => $fromDate . ' 00:00:00']);
        foreach ($stmt->fetchAll() as $r) {
            $out[$r['d']] = ['started' => (int) $r['n'], 'submitted' => 0];
        }

        $stmt = $pdo->prepare('SELECT DATE(submitted_at) AS d, COUNT(*) AS n FROM exam_attempts WHERE submitted_at >= :f GROUP BY d');
        $stmt->execute(['f' => $fromDate . ' 00:00:00']);
        foreach ($stmt->fetchAll() as $r) {
            $out[$r['d']] ??= ['started' => 0, 'submitted' => 0];
            $out[$r['d']]['submitted'] = (int) $r['n'];
        }
        return $out;
    }
}
