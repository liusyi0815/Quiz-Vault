<?php
declare(strict_types=1);

namespace App\Services;

use App\Core\Page;
use App\Core\Validator;
use App\Repositories\AuditRepository;
use App\Support\Dates;

/** F-24 管理操作紀錄 */
final class AuditService
{
    /** 目前會被記錄的操作（文件與前端篩選用） */
    public const ACTIONS = [
        'user.create', 'user.update', 'user.reset_password',
        'teacher.approve', 'teacher.reject',
        'tag.delete',
        'auth.login_locked',
    ];

    public function __construct(private readonly AuditRepository $audit = new AuditRepository())
    {
    }

    /** @return array{0:list<array>, 1:array} */
    public function list(array $query, Page $page): array
    {
        $f = Validator::validate($query, [
            'action'      => 'trim|max:50',
            'actor_id'    => 'int|min:1',
            'target_type' => 'trim|max:30',
            'target_id'   => 'int|min:1',
            'from'        => 'datetime',
            'to'          => 'datetime',
        ]);
        [$rows, $total] = $this->audit->search($f, $page->perPage, $page->offset());
        return [array_map([self::class, 'item'], $rows), $page->meta($total)];
    }

    private static function item(array $r): array
    {
        return [
            'log_id'      => (int) $r['log_id'],
            'actor'       => ['user_id' => (int) $r['actor_id'], 'username' => $r['actor_name']],
            'action'      => $r['action'],
            'target_type' => $r['target_type'],
            'target_id'   => $r['target_id'] === null ? null : (int) $r['target_id'],
            'detail'      => $r['detail'] === null ? null : json_decode($r['detail'], true),
            'ip'          => $r['ip'],
            'created_at'  => Dates::iso($r['created_at']),
        ];
    }
}
