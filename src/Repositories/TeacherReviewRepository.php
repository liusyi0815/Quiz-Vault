<?php
declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;

/** teacher_reviews：每次核准或退回一筆，只新增 */
final class TeacherReviewRepository
{
    public function add(int $userId, int $adminId, string $decision, ?string $reasonCode, ?string $reasonNote): int
    {
        $pdo = Database::connection();
        $pdo->prepare(
            'INSERT INTO teacher_reviews (user_id, admin_id, decision, reason_code, reason_note)
             VALUES (:u, :a, :d, :c, :n)'
        )->execute(['u' => $userId, 'a' => $adminId, 'd' => $decision, 'c' => $reasonCode, 'n' => $reasonNote]);
        return (int) $pdo->lastInsertId();
    }

    public function findById(int $id): ?array
    {
        $stmt = Database::connection()->prepare($this->select() . ' WHERE r.review_id = :id');
        $stmt->execute(['id' => $id]);
        return $stmt->fetch() ?: null;
    }

    /** @return array{0:list<array>, 1:int} 新的在前 */
    public function history(?string $decision, ?int $userId, int $limit, int $offset): array
    {
        $pdo = Database::connection();
        $where = [];
        $params = [];
        if ($decision !== null) {
            $where[] = 'r.decision = :d';
            $params['d'] = $decision;
        }
        if ($userId !== null) {
            $where[] = 'r.user_id = :u';
            $params['u'] = $userId;
        }
        $sql = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

        $count = $pdo->prepare('SELECT COUNT(*) FROM teacher_reviews r' . $sql);
        $count->execute($params);
        $stmt = $pdo->prepare($this->select() . $sql . ' ORDER BY r.review_id DESC LIMIT ' . $limit . ' OFFSET ' . $offset);
        $stmt->execute($params);
        return [$stmt->fetchAll(), (int) $count->fetchColumn()];
    }

    /** 這位老師最近一次被退回的原因（登入失敗時告訴申請人） */
    public function latestRejection(int $userId): ?array
    {
        $stmt = Database::connection()->prepare(
            "SELECT reason_code, reason_note FROM teacher_reviews
              WHERE user_id = :u AND decision = 'rejected' ORDER BY review_id DESC LIMIT 1"
        );
        $stmt->execute(['u' => $userId]);
        return $stmt->fetch() ?: null;
    }

    private function select(): string
    {
        return 'SELECT r.review_id, r.user_id, t.username AS teacher_name, t.email AS teacher_email,
                       r.admin_id, a.username AS admin_name, r.decision, r.reason_code, r.reason_note, r.created_at
                  FROM teacher_reviews r
                  JOIN users t ON t.user_id = r.user_id
                  JOIN users a ON a.user_id = r.admin_id';
    }
}
