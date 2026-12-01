<?php
declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;

/** 所有與 users 資料表有關的 SQL 都在這裡（一律使用具名參數，不拼接字串） */
final class UserRepository
{
    private const COLUMNS = 'user_id, username, email, password_hash, role, is_active, must_change_password, approval_status';
    private const ADMIN_COLUMNS = 'user_id, username, email, role, is_active, must_change_password, approval_status, application_note, applied_at, created_at';

    public function findById(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT ' . self::COLUMNS . ' FROM users WHERE user_id = :id');
        $stmt->execute(['id' => $id]);
        return $stmt->fetch() ?: null;
    }

    public function findByEmail(string $email): ?array
    {
        $stmt = Database::connection()->prepare('SELECT ' . self::COLUMNS . ' FROM users WHERE email = :email');
        $stmt->execute(['email' => $email]);
        return $stmt->fetch() ?: null;
    }

    public function create(string $username, string $email, string $passwordHash, string $role, bool $mustChange = false): int
    {
        $pdo = Database::connection();
        $stmt = $pdo->prepare(
            'INSERT INTO users (username, email, password_hash, role, must_change_password)
             VALUES (:username, :email, :hash, :role, :must)'
        );
        $stmt->execute([
            'username' => $username, 'email' => $email, 'hash' => $passwordHash,
            'role' => $role, 'must' => $mustChange ? 1 : 0,
        ]);
        return (int) $pdo->lastInsertId();
    }

    /** 只允許更新白名單內的欄位 */
    public function updateProfile(int $id, array $fields): void
    {
        $allowed = array_intersect_key($fields, array_flip(['username', 'email']));
        if ($allowed === []) {
            return;
        }
        $sets = [];
        foreach (array_keys($allowed) as $column) {
            $sets[] = "{$column} = :{$column}";   // $column 只可能是上面白名單的值
        }
        $stmt = Database::connection()->prepare('UPDATE users SET ' . implode(', ', $sets) . ' WHERE user_id = :id');
        $stmt->execute($allowed + ['id' => $id]);
    }

    public function updatePassword(int $id, string $hash, bool $mustChange): void
    {
        $stmt = Database::connection()->prepare(
            'UPDATE users SET password_hash = :hash, must_change_password = :must WHERE user_id = :id'
        );
        $stmt->execute(['hash' => $hash, 'must' => $mustChange ? 1 : 0, 'id' => $id]);
    }

    // ---------------------------------------------------------------- F-17 使用者管理

    /** @return array{0:list<array>, 1:int} 不含 password_hash */
    public function search(array $f, int $limit, int $offset): array
    {
        $pdo = Database::connection();
        $where = [];
        $params = [];
        if (isset($f['role'])) {
            $where[] = 'role = :role';
            $params['role'] = $f['role'];
        }
        if (isset($f['approval_status'])) {
            $where[] = 'approval_status = :approval';
            $params['approval'] = $f['approval_status'];
        }
        if (isset($f['is_active'])) {
            $where[] = 'is_active = :active';
            $params['active'] = $f['is_active'] ? 1 : 0;
        }
        if (isset($f['q'])) {
            $where[] = "(username LIKE :q1 ESCAPE '!' OR email LIKE :q2 ESCAPE '!')";
            $params['q1'] = $params['q2'] = \App\Support\Sql::likeContains($f['q']);
        }
        $sql = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

        $count = $pdo->prepare('SELECT COUNT(*) FROM users' . $sql);
        $count->execute($params);
        $stmt = $pdo->prepare(
            'SELECT ' . self::ADMIN_COLUMNS . ' FROM users' . $sql
            . ' ORDER BY user_id LIMIT ' . $limit . ' OFFSET ' . $offset
        );
        $stmt->execute($params);
        return [$stmt->fetchAll(), (int) $count->fetchColumn()];
    }

    public function findForAdmin(int $id): ?array
    {
        $stmt = Database::connection()->prepare(
            'SELECT ' . self::ADMIN_COLUMNS . ' FROM users WHERE user_id = :id'
        );
        $stmt->execute(['id' => $id]);
        return $stmt->fetch() ?: null;
    }

    /** 鎖住這位使用者那一列（transaction 內） */
    public function lockById(int $id): ?array
    {
        $stmt = Database::connection()->prepare('SELECT user_id, username, email, role, is_active, approval_status FROM users WHERE user_id = :id FOR UPDATE');
        $stmt->execute(['id' => $id]);
        return $stmt->fetch() ?: null;
    }

    /**
     * 鎖住「所有啟用中的管理員」並回傳他們的 user_id。
     * 兩位管理員同時互相停用對方時，會一個接一個執行，所以不會把管理員停光。
     * @return list<int>
     */
    public function lockActiveAdminIds(): array
    {
        $rows = Database::connection()->query("SELECT user_id FROM users WHERE role = 'admin' AND is_active = 1 ORDER BY user_id FOR UPDATE")->fetchAll();
        return array_map(static fn (array $r): int => (int) $r['user_id'], $rows);
    }

    public function updateRoleAndActive(int $id, string $role, bool $active): void
    {
        Database::connection()->prepare('UPDATE users SET role = :role, is_active = :active WHERE user_id = :id')
            ->execute(['role' => $role, 'active' => $active ? 1 : 0, 'id' => $id]);
    }

    /** 這個帳號在其他資料表留下的歷史（改角色前檢查，避免出現「學生開課」或「老師修課」） */
    public function historyCounts(int $id): array
    {
        $pdo = Database::connection();
        $one = static function (string $sql) use ($pdo, $id): int {
            $stmt = $pdo->prepare($sql);
            $stmt->execute(['id' => $id]);
            return (int) $stmt->fetchColumn();
        };
        return [
            'courses'     => $one('SELECT COUNT(*) FROM courses WHERE teacher_id = :id'),
            'questions'   => $one('SELECT COUNT(*) FROM questions WHERE creator_id = :id'),
            'exams'       => $one('SELECT COUNT(*) FROM exams WHERE creator_id = :id'),
            'enrollments' => $one('SELECT COUNT(*) FROM course_enrollments WHERE user_id = :id'),
            'attempts'    => $one('SELECT COUNT(*) FROM exam_attempts WHERE user_id = :id'),
        ];
    }

    /**
     * 刪除自己的帳號（F-28）。呼叫前必須已在 transaction 內、且檢查過可以刪。
     * 作答紀錄的外鍵是 RESTRICT，所以先刪作答（作答明細、勾選會連帶刪除）；
     * 修課、收藏、審核紀錄是 CASCADE。audit_logs.actor_id 也是 RESTRICT，
     * 只有系統替「被鎖定的使用者本人」寫的 auth.login_locked 會以他為 actor，先刪掉。
     */
    public function deleteWithOwnData(int $id): void
    {
        $pdo = Database::connection();
        foreach ([
            'DELETE FROM exam_attempts WHERE user_id = :id',
            'DELETE FROM audit_logs WHERE actor_id = :id',
            'DELETE FROM users WHERE user_id = :id',
        ] as $sql) {
            $pdo->prepare($sql)->execute(['id' => $id]);
        }
    }

    // ---------------------------------------------------------------- F-23 老師申請與審核

    /** 老師自行申請：建立 role=teacher、approval_status=pending 的帳號 */
    public function createTeacherApplication(string $username, string $email, string $passwordHash, ?string $note): int
    {
        $pdo = Database::connection();
        $pdo->prepare(
            "INSERT INTO users (username, email, password_hash, role, approval_status, application_note, applied_at)
             VALUES (:username, :email, :hash, 'teacher', 'pending', :note, NOW())"
        )->execute(['username' => $username, 'email' => $email, 'hash' => $passwordHash, 'note' => $note]);
        return (int) $pdo->lastInsertId();
    }

    /** 被退回的申請人重新申請：只有「被退回的老師」那一列會被更新，條件寫在 WHERE 裡 */
    public function reapplyRejected(string $email, string $username, string $passwordHash, ?string $note): bool
    {
        $stmt = Database::connection()->prepare(
            "UPDATE users SET username = :username, password_hash = :hash, application_note = :note,
                    approval_status = 'pending', applied_at = NOW()
              WHERE email = :email AND role = 'teacher' AND approval_status = 'rejected'"
        );
        $stmt->execute(['username' => $username, 'hash' => $passwordHash, 'note' => $note, 'email' => $email]);
        return $stmt->rowCount() === 1;
    }

    public function setApprovalStatus(int $id, string $status): void
    {
        Database::connection()->prepare('UPDATE users SET approval_status = :s WHERE user_id = :id')
            ->execute(['s' => $status, 'id' => $id]);
    }
}
