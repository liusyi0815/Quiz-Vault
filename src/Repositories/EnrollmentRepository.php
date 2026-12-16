<?php
declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;
use App\Support\Sql;

final class EnrollmentRepository
{
    /** 重複加入會因主鍵 (course_id, user_id) 丟出 1062，由 Service 轉成 ALREADY_ENROLLED */
    public function enroll(int $courseId, int $userId): void
    {
        Database::connection()
            ->prepare('INSERT INTO course_enrollments (course_id, user_id) VALUES (:c, :u)')
            ->execute(['c' => $courseId, 'u' => $userId]);
    }

    /** @return int 實際刪除的列數（0 = 本來就沒修這門課） */
    public function remove(int $courseId, int $userId): int
    {
        $stmt = Database::connection()
            ->prepare('DELETE FROM course_enrollments WHERE course_id = :c AND user_id = :u');
        $stmt->execute(['c' => $courseId, 'u' => $userId]);
        return $stmt->rowCount();
    }

    public function find(int $courseId, int $userId): ?array
    {
        $stmt = Database::connection()
            ->prepare('SELECT course_id, user_id, enrolled_at, xp FROM course_enrollments WHERE course_id = :c AND user_id = :u');
        $stmt->execute(['c' => $courseId, 'u' => $userId]);
        return $stmt->fetch() ?: null;
    }

    // ---------------------------------------------------------------- 等級 / 經驗值（XP）

    /**
     * 等級重算用：這位學生在這門課，每份考卷「最佳一次」有成績的作答。
     * total 是考卷配分總和；total 為 0（沒設配分）的考卷由呼叫端略過。
     *
     * @return list<array{exam_id:int, best:string, total:string, pass_score:string}>
     */
    public function bestScoresForCourse(int $userId, int $courseId): array
    {
        $stmt = Database::connection()->prepare(
            "SELECT e.exam_id,
                    MAX(a.total_score) AS best,
                    (SELECT COALESCE(SUM(eq.score), 0) FROM exam_questions eq WHERE eq.exam_id = e.exam_id) AS total,
                    e.pass_score
             FROM exams e
             JOIN exam_attempts a ON a.exam_id = e.exam_id
                                 AND a.user_id = :u
                                 AND a.status IN ('submitted', 'graded')
                                 AND a.total_score IS NOT NULL
             WHERE e.course_id = :c
             GROUP BY e.exam_id, e.pass_score"
        );
        $stmt->execute(['u' => $userId, 'c' => $courseId]);
        return $stmt->fetchAll();
    }

    /** 寫回某位學生在某門課的 XP；沒有修這門課（沒有 enrollment 列）時不影響任何列。 */
    public function setXp(int $userId, int $courseId, int $xp): void
    {
        Database::connection()
            ->prepare('UPDATE course_enrollments SET xp = :xp WHERE course_id = :c AND user_id = :u')
            ->execute(['xp' => max(0, $xp), 'c' => $courseId, 'u' => $userId]);
    }

    /** @return array{0:list<array>, 1:int} */
    public function students(int $courseId, ?string $q, int $limit, int $offset): array
    {
        $where = 'e.course_id = :c';
        $params = ['c' => $courseId];
        if ($q !== null && $q !== '') {
            $where .= " AND (u.username LIKE :q1 ESCAPE '!' OR u.email LIKE :q2 ESCAPE '!')";
            $params['q1'] = $params['q2'] = Sql::likeContains($q);
        }
        $pdo = Database::connection();

        $count = $pdo->prepare('SELECT COUNT(*) FROM course_enrollments e JOIN users u ON u.user_id = e.user_id WHERE ' . $where);
        $count->execute($params);

        $stmt = $pdo->prepare(
            'SELECT u.user_id, u.username, u.email, e.enrolled_at, e.xp
             FROM course_enrollments e JOIN users u ON u.user_id = e.user_id
             WHERE ' . $where . ' ORDER BY e.enrolled_at, u.user_id LIMIT ' . (int) $limit . ' OFFSET ' . (int) $offset
        );
        $stmt->execute($params);

        return [$stmt->fetchAll(), (int) $count->fetchColumn()];
    }
}
