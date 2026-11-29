<?php
declare(strict_types=1);

namespace App\Services;

use App\Core\Database;
use App\Core\Page;
use App\Core\Validator;
use App\Repositories\AuditRepository;
use App\Repositories\TeacherReviewRepository;
use App\Repositories\UserRepository;
use App\Serializers\UserSerializer;
use App\Support\AppException;
use App\Support\Dates;

/** F-23 老師申請的審核：核准、退回（附原因）、審核歷史 */
final class TeacherReviewService
{
    public const REASONS = ['incomplete_info', 'unverifiable_identity', 'duplicate_registration', 'other'];

    public function __construct(
        private readonly UserRepository $users = new UserRepository(),
        private readonly TeacherReviewRepository $reviews = new TeacherReviewRepository(),
        private readonly AuditRepository $audit = new AuditRepository(),
    ) {
    }

    /** 待審核清單：申請最早的在前 */
    public function pending(array $query, Page $page): array
    {
        [$rows, $total] = $this->users->search(['role' => 'teacher', 'approval_status' => 'pending'], $page->perPage, $page->offset());
        return [array_map([UserSerializer::class, 'forAdmin'], $rows), $page->meta($total)];
    }

    public function approve(int $adminId, int $userId): array
    {
        return $this->decide($adminId, $userId, 'approved', null, null);
    }

    public function reject(int $adminId, int $userId, array $input): array
    {
        $v = Validator::validate($input, [
            'reason_code' => 'required|in:' . implode(',', self::REASONS),
            'reason_note' => 'trim|max:255',
        ]);
        if ($v['reason_code'] === 'other' && !isset($v['reason_note'])) {
            throw AppException::validation([['field' => 'reason_note', 'reason' => '選「其他」時必須填寫原因']]);
        }
        return $this->decide($adminId, $userId, 'rejected', $v['reason_code'], $v['reason_note'] ?? null);
    }

    /** @return array{0:list<array>, 1:array} */
    public function history(array $query, Page $page): array
    {
        $f = Validator::validate($query, ['decision' => 'in:approved,rejected', 'user_id' => 'int|min:1']);
        [$rows, $total] = $this->reviews->history($f['decision'] ?? null, $f['user_id'] ?? null, $page->perPage, $page->offset());
        return [array_map([self::class, 'item'], $rows), $page->meta($total)];
    }

    private function decide(int $adminId, int $userId, string $decision, ?string $code, ?string $note): array
    {
        $reviewId = Database::transaction(function () use ($adminId, $userId, $decision, $code, $note): int {
            // 先鎖住這一列再檢查狀態：兩位管理員同時處理同一份申請，只有先拿到鎖的那位會成功
            $target = $this->users->lockById($userId) ?? throw AppException::notFound('找不到這位老師的申請');
            if ($target['role'] !== 'teacher' || $target['approval_status'] !== 'pending') {
                throw new AppException(409, 'NOT_PENDING', '這份申請已經處理過了，或不是待審核的老師');
            }

            $this->users->setApprovalStatus($userId, $decision);
            $id = $this->reviews->add($userId, $adminId, $decision, $code, $note);
            $this->audit->record(
                $adminId,
                $decision === 'approved' ? 'teacher.approve' : 'teacher.reject',
                'user',
                $userId,
                ['email' => $target['email'], 'reason_code' => $code, 'reason_note' => $note],
            );
            return $id;
        });

        return [
            'user'   => UserSerializer::forAdmin($this->users->findForAdmin($userId)),
            'review' => self::item($this->reviews->findById($reviewId)),
        ];
    }

    private static function item(array $r): array
    {
        return [
            'review_id'   => (int) $r['review_id'],
            'teacher'     => ['user_id' => (int) $r['user_id'], 'username' => $r['teacher_name'], 'email' => $r['teacher_email']],
            'admin'       => ['user_id' => (int) $r['admin_id'], 'username' => $r['admin_name']],
            'decision'    => $r['decision'],
            'reason_code' => $r['reason_code'],
            'reason_note' => $r['reason_note'],
            'created_at'  => Dates::iso($r['created_at']),
        ];
    }
}
