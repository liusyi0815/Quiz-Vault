<?php
declare(strict_types=1);

namespace App\Services;

use App\Core\Database;
use App\Core\Session;
use App\Core\Validator;
use App\Repositories\TeacherReviewRepository;
use App\Repositories\UserRepository;
use App\Serializers\UserSerializer;
use App\Support\AppException;

/** 註冊、登入、登出、個人資料、改密碼的業務規則 */
final class AuthService
{
    private const MIN_PASSWORD = 8;
    private const MAX_PASSWORD_BYTES = 72;   // bcrypt 只處理前 72 位元組

    // 帳號不存在時也做一次 password_verify，避免用回應時間判斷帳號是否存在
    private const DUMMY_HASH = '$2y$10$8IMT31Zm7s89e2M1RBTdU.dJAZkhcSqyWDUCrlJG/ApAUlRLBbM6W';

    public function __construct(
        private readonly UserRepository $users = new UserRepository(),
        private readonly TeacherReviewRepository $reviews = new TeacherReviewRepository(),
        private readonly AuthThrottle $throttle = new AuthThrottle(),
    ) {
    }

    public function register(array $input): array
    {
        $this->throttle->registerAttempt(false);   // 滲透測試 F-2：每個 IP 每小時有上限
        $v = Validator::validate($input, [
            'username' => 'required|trim|max:50',
            'email'    => 'required|email|trim|max:100',
            'password' => 'required|min:' . self::MIN_PASSWORD . '|maxbytes:' . self::MAX_PASSWORD_BYTES,
        ]);

        try {
            // role 固定為 student：前端傳來的 role 一律忽略
            $id = $this->users->create(
                $v['username'], strtolower($v['email']), password_hash($v['password'], PASSWORD_DEFAULT), 'student'
            );
        } catch (\PDOException $e) {
            throw self::duplicateEmailOrRethrow($e);
        }

        return ['user' => UserSerializer::toArray($this->users->findById($id))];
    }

    /**
     * F-23 老師自行申請：帳號先處於「待審核」，管理員核准後才能登入。
     * 被退回的申請人可以用同一個 Email 重新申請（會覆蓋姓名、密碼與說明，狀態回到待審核）。
     */
    public function registerTeacher(array $input): array
    {
        $this->throttle->registerAttempt(true);
        $v = Validator::validate($input, [
            'username'         => 'required|trim|max:50',
            'email'            => 'required|email|trim|max:100',
            'password'         => 'required|min:' . self::MIN_PASSWORD . '|maxbytes:' . self::MAX_PASSWORD_BYTES,
            'application_note' => 'trim|max:255',
        ]);
        $email = strtolower($v['email']);
        $hash = password_hash($v['password'], PASSWORD_DEFAULT);
        $note = $v['application_note'] ?? null;

        try {
            $this->users->createTeacherApplication($v['username'], $email, $hash, $note);
        } catch (\PDOException $e) {
            if ((int) ($e->errorInfo[1] ?? 0) !== 1062 || !$this->users->reapplyRejected($email, $v['username'], $hash, $note)) {
                throw self::duplicateEmailOrRethrow($e);
            }
        }
        return ['status' => 'pending', 'message' => '申請已送出，管理員審核通過後就可以登入'];
    }

    public function login(array $input): array
    {
        $v = Validator::validate($input, [
            'email'    => 'required|email|trim|max:100',
            'password' => 'required|maxbytes:200',
        ]);

        $email = strtolower($v['email']);
        // 滲透測試 F-1：先看有沒有被限流（被擋時連正確密碼也不會比對、不會登入）
        $this->throttle->assertLoginAllowed($email);

        $user = $this->users->findByEmail($email);
        $valid = password_verify($v['password'], $user['password_hash'] ?? self::DUMMY_HASH);

        // 帳號不存在與密碼錯誤回同一種訊息，不透露哪一個
        if ($user === null || !$valid) {
            $this->throttle->recordLoginFailure($email);
            throw new AppException(401, 'INVALID_CREDENTIALS', 'Email 或密碼錯誤');
        }
        $this->throttle->recordLoginSuccess($email);
        // 審核狀態只在密碼正確之後才說明，避免有人用別人的 Email 試探
        if ($user['approval_status'] === 'pending') {
            throw new AppException(403, 'ACCOUNT_PENDING', '老師申請審核中，通過後就可以登入');
        }
        if ($user['approval_status'] === 'rejected') {
            $why = $this->reviews->latestRejection((int) $user['user_id']);
            throw new AppException(403, 'ACCOUNT_REJECTED', '老師申請未通過', $why === null ? [] : [$why]);
        }
        if (!(bool) $user['is_active']) {
            throw new AppException(403, 'ACCOUNT_DISABLED', '帳號已停用');
        }

        if (password_needs_rehash($user['password_hash'], PASSWORD_DEFAULT)) {
            $this->users->updatePassword(
                (int) $user['user_id'], password_hash($v['password'], PASSWORD_DEFAULT), (bool) $user['must_change_password']
            );
        }

        Session::regenerate();                                   // 防止 session fixation
        Session::set('user_id', (int) $user['user_id']);
        Session::set('csrf_token', bin2hex(random_bytes(32)));
        Session::set('last_seen', time());

        return $this->sessionPayload($user);
    }

    public function logout(): void
    {
        Session::destroy();
    }

    /** GET /me 與登入共用的回應結構 */
    public function sessionPayload(array $user): array
    {
        $csrf = Session::get('csrf_token');
        if (!is_string($csrf)) {                                 // 例如 session 檔被清掉後重建
            $csrf = bin2hex(random_bytes(32));
            Session::set('csrf_token', $csrf);
        }
        return [
            'user'                 => UserSerializer::toArray($user),
            'csrf_token'           => $csrf,
            'must_change_password' => (bool) $user['must_change_password'],
        ];
    }

    public function updateProfile(int $userId, array $input): array
    {
        $v = Validator::validate($input, [
            'username' => 'trim|max:50',
            'email'    => 'email|trim|max:100',
        ]);
        if ($v === []) {
            throw AppException::validation([['field' => 'username', 'reason' => '至少要提供 username 或 email 其中一項']]);
        }
        if (isset($v['email'])) {
            $v['email'] = strtolower($v['email']);
        }

        try {
            $this->users->updateProfile($userId, $v);
        } catch (\PDOException $e) {
            throw self::duplicateEmailOrRethrow($e);
        }

        return ['user' => UserSerializer::toArray($this->users->findById($userId))];
    }

    public function changePassword(int $userId, array $input): array
    {
        $v = Validator::validate($input, [
            'old_password' => 'required|maxbytes:200',
            'new_password' => 'required|min:' . self::MIN_PASSWORD . '|maxbytes:' . self::MAX_PASSWORD_BYTES,
        ]);
        if ($v['new_password'] === $v['old_password']) {
            throw AppException::validation([['field' => 'new_password', 'reason' => '不得與舊密碼相同']]);
        }

        $user = $this->users->findById($userId) ?? throw AppException::unauthenticated();
        if (!password_verify($v['old_password'], $user['password_hash'])) {
            throw new AppException(400, 'WRONG_PASSWORD', '舊密碼不正確');
        }

        // 同時清除「須先改密碼」旗標
        $this->users->updatePassword($userId, password_hash($v['new_password'], PASSWORD_DEFAULT), false);
        Session::regenerate();

        return ['must_change_password' => false];
    }

    /**
     * 註銷自己的帳號（F-28）：資料庫裡的帳號與他自己的作答、修課、收藏一併移除，不可復原。
     * 兩次確認在前端做；後端要求 body 明確帶 confirm=true，避免被誤觸或單純的 DELETE 請求刪掉。
     */
    public function deleteAccount(int $userId, array $input): void
    {
        if (($input['confirm'] ?? null) !== true) {
            throw AppException::validation([['field' => 'confirm', 'reason' => '必須明確確認要註銷帳號']]);
        }

        Database::transaction(function () use ($userId): void {
            $user = $this->users->lockById($userId) ?? throw AppException::unauthenticated();
            if ($user['role'] === 'admin') {
                throw new AppException(409, 'CANNOT_DELETE_ADMIN', '管理員帳號不能自行註銷，請由其他管理員處理');
            }
            if ($user['role'] === 'teacher') {
                $h = $this->users->historyCounts($userId);
                if ($h['courses'] > 0 || $h['questions'] > 0 || $h['exams'] > 0) {
                    throw new AppException(409, 'TEACHER_HAS_DATA', "你還有 {$h['courses']} 門課程、{$h['questions']} 道題目、{$h['exams']} 份考卷，請先到每門課的「編輯考試列表」視窗按「刪除這門課程」，全部清掉後再註銷");
                }
            }
            $this->users->deleteWithOwnData($userId);
        });

        Session::destroy();
    }

    private static function duplicateEmailOrRethrow(\PDOException $e): \Throwable
    {
        // MySQL / MariaDB 1062 = Duplicate entry；這裡唯一可能重複的是 email
        if ((int) ($e->errorInfo[1] ?? 0) === 1062) {
            return new AppException(409, 'EMAIL_TAKEN', '此 Email 已被使用');
        }
        return $e;
    }
}
