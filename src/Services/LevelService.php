<?php
declare(strict_types=1);

namespace App\Services;

use App\Repositories\EnrollmentRepository;

/**
 * 課程等級制度：每位學生在每一門課累積「經驗值（XP）」，等級由 XP 以固定公式推導。
 *
 * XP（每門課，取每份考卷「最佳一次」有成績的作答）：
 *   每份考卷 = round(最佳分 / 考卷總分 * 100) + (最佳分 >= 及格分 ? PASS_BONUS : 0)
 *   課程 XP  = 以上各考卷加總
 *
 * 等級曲線（前期快、後期慢）：
 *   第 L 級的 XP 門檻 T(L) = LEVEL_BASE * L * (L - 1) / 2
 *   例：Lv.1=0、Lv.2=100、Lv.3=300、Lv.4=600、Lv.5=1000…
 *
 * xp 是唯一真相（存在 course_enrollments.xp），等級與進度皆由此計算，
 * 所以任何重算只要更新 xp，等級就會跟著正確。
 */
final class LevelService
{
    /** 一份滿分考卷在「分數部分」貢獻的 XP */
    private const SCORE_WEIGHT = 100;

    /** 通過（最佳分 >= 及格分）額外加的 XP */
    private const PASS_BONUS = 50;

    /** 升級曲線的基礎係數 */
    private const LEVEL_BASE = 100;

    public function __construct(
        private readonly EnrollmentRepository $enrollments = new EnrollmentRepository(),
    ) {
    }

    /**
     * 重算某位學生在某門課的 XP（從作答成績算出）並寫回 course_enrollments。
     * 沒有修這門課（沒有 enrollment 列）時不做任何事。
     *
     * @return int 重算後的 XP
     */
    public function recompute(int $userId, int $courseId): int
    {
        $xp = 0;
        foreach ($this->enrollments->bestScoresForCourse($userId, $courseId) as $row) {
            $total = (float) $row['total'];
            if ($total <= 0) {
                continue;
            }
            $best = (float) $row['best'];
            $ratio = max(0.0, min(1.0, $best / $total));
            $examXp = (int) round($ratio * self::SCORE_WEIGHT);
            if ($best >= (float) $row['pass_score']) {
                $examXp += self::PASS_BONUS;
            }
            $xp += $examXp;
        }
        $this->enrollments->setXp($userId, $courseId, $xp);
        return $xp;
    }

    /** XP → 等級（最少 1 級） */
    public static function levelFromXp(int $xp): int
    {
        $xp = max(0, $xp);
        // T(L) = BASE * L(L-1)/2 <= xp 的最大 L：反解一元二次式
        $level = (int) floor((1 + sqrt(1 + 8 * $xp / self::LEVEL_BASE)) / 2);
        return max(1, $level);
    }

    /** 到達某一級所需的累積 XP 門檻 */
    private static function threshold(int $level): int
    {
        return (int) round(self::LEVEL_BASE * $level * ($level - 1) / 2);
    }

    /**
     * 給前端顯示用：等級、XP，以及距離下一級的進度。
     *
     * @return array{level:int, xp:int, xp_into_level:int, xp_for_next:int, progress_pct:int}
     */
    public static function progress(int $xp): array
    {
        $xp = max(0, $xp);
        $level = self::levelFromXp($xp);
        $cur = self::threshold($level);
        $next = self::threshold($level + 1);
        $span = $next - $cur;
        $into = $xp - $cur;

        return [
            'level'         => $level,
            'xp'            => $xp,
            'xp_into_level' => $into,
            'xp_for_next'   => $span,
            'progress_pct'  => $span > 0 ? (int) round($into / $span * 100) : 0,
        ];
    }
}
