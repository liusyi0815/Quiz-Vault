-- ============================================================
-- 004 課程等級制度：在 course_enrollments 存經驗值（XP）
-- ------------------------------------------------------------
-- 每位學生在每一門課各有一個 xp（經驗值），等級由 xp 以固定公式推導
-- （見 App\Services\LevelService）。xp 是唯一真相，等級不另存欄位。
--
-- XP 公式（每門課，取每份考卷「最佳一次」有成績的作答）：
--   每份考卷 = ROUND(最佳分 / 考卷總分 * 100) + (最佳分 >= 及格分 ? 50 : 0)
--   課程 xp  = 以上各考卷加總
-- ============================================================

ALTER TABLE course_enrollments
    ADD COLUMN xp INT UNSIGNED NOT NULL DEFAULT 0 AFTER enrolled_at;

-- 回填既有資料：用同一條公式，從目前的作答成績算出每位學生每門課的 xp。
-- 寫成 UPDATE ... JOIN（衍生表自成一體、在頂層 JOIN），避免 MariaDB 不允許
-- 在 FROM 子查詢裡參照外層資料表的限制。沒有任何有成績作答的 enrollment 維持預設 0。
UPDATE course_enrollments ce
JOIN (
    SELECT be.user_id, e.course_id,
           CAST(ROUND(SUM(
               ROUND(LEAST(1.0, GREATEST(0.0, be.best / tot.total)) * 100)
               + IF(be.best >= e.pass_score, 50, 0)
           )) AS UNSIGNED) AS xp
    FROM (
        SELECT a.user_id, a.exam_id, MAX(a.total_score) AS best
        FROM exam_attempts a
        WHERE a.status IN ('submitted', 'graded') AND a.total_score IS NOT NULL
        GROUP BY a.user_id, a.exam_id
    ) be
    JOIN exams e ON e.exam_id = be.exam_id
    JOIN (
        SELECT exam_id, SUM(score) AS total FROM exam_questions GROUP BY exam_id
    ) tot ON tot.exam_id = be.exam_id AND tot.total > 0
    GROUP BY be.user_id, e.course_id
) agg ON agg.user_id = ce.user_id AND agg.course_id = ce.course_id
SET ce.xp = agg.xp;
