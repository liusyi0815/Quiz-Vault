-- ============================================================
-- 005 考卷亂序：題目順序、選項順序可以每位學生不同
-- ------------------------------------------------------------
-- 只存「要不要亂序」兩個開關，不存每份作答的順序：
-- 順序由 attempt_id 固定推導（見 App\Domain\ShuffleOrder），
-- 所以重新整理、續答、交卷後看解析，看到的順序都一樣。
-- 預設 0（不亂序），既有考卷的行為不變。每個資料庫只能執行一次。
-- ============================================================

ALTER TABLE exams
    ADD COLUMN shuffle_questions TINYINT(1) NOT NULL DEFAULT 0 AFTER max_attempts,
    ADD COLUMN shuffle_options   TINYINT(1) NOT NULL DEFAULT 0 AFTER shuffle_questions;
