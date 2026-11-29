<?php
declare(strict_types=1);

namespace App\Repositories;

use App\Core\Database;

/** audit_logs：只新增、只查詢，沒有修改或刪除 */
final class AuditRepository
{
    /** 呼叫端應該已經在 transaction 內，讓「操作」與「紀錄」一起成功或一起失敗 */
    public function record(int $actorId, string $action, ?string $targetType, ?int $targetId, ?array $detail): void
    {
        Database::connection()->prepare(
            'INSERT INTO audit_logs (actor_id, action, target_type, target_id, detail, ip)
             VALUES (:actor, :action, :ttype, :tid, :detail, :ip)'
        )->execute([
            'actor'  => $actorId,
            'action' => $action,
            'ttype'  => $targetType,
            'tid'    => $targetId,
            'detail' => $detail === null || $detail === [] ? null : json_encode($detail, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            // 預設只信任連線本身的位址；X-Forwarded-For 要明確設定 TRUST_FORWARDED_FOR 才採用
            'ip'     => isset($_SERVER['REMOTE_ADDR']) ? \App\Support\ClientIp::get() : null,
        ]);
    }

    /** @return array{0:list<array>, 1:int} */
    public function search(array $f, int $limit, int $offset): array
    {
        $pdo = Database::connection();
        $where = [];
        $params = [];
        if (isset($f['action'])) {
            $where[] = 'l.action = :action';
            $params['action'] = $f['action'];
        }
        if (isset($f['actor_id'])) {
            $where[] = 'l.actor_id = :actor';
            $params['actor'] = $f['actor_id'];
        }
        if (isset($f['target_type'])) {
            $where[] = 'l.target_type = :ttype';
            $params['ttype'] = $f['target_type'];
        }
        if (isset($f['target_id'])) {
            $where[] = 'l.target_id = :tid';
            $params['tid'] = $f['target_id'];
        }
        if (isset($f['from'])) {
            $where[] = 'l.created_at >= :from';
            $params['from'] = $f['from'];
        }
        if (isset($f['to'])) {
            $where[] = 'l.created_at <= :to';
            $params['to'] = $f['to'];
        }
        $sql = $where === [] ? '' : ' WHERE ' . implode(' AND ', $where);

        $count = $pdo->prepare('SELECT COUNT(*) FROM audit_logs l' . $sql);
        $count->execute($params);
        $stmt = $pdo->prepare(
            'SELECT l.log_id, l.actor_id, a.username AS actor_name, l.action, l.target_type, l.target_id,
                    l.detail, l.ip, l.created_at
               FROM audit_logs l JOIN users a ON a.user_id = l.actor_id' . $sql
            . ' ORDER BY l.log_id DESC LIMIT ' . $limit . ' OFFSET ' . $offset
        );
        $stmt->execute($params);
        return [$stmt->fetchAll(), (int) $count->fetchColumn()];
    }
}
