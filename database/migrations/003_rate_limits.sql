-- ============================================================
-- 003  速率限制（滲透測試報告 F-1、F-2）：新增 rate_limits
-- 只能執行一次（CREATE TABLE IF NOT EXISTS，重複執行不會壞，但請不要刻意重跑）。
-- 全新安裝請直接匯入 schema.sql（已包含這張表）。
-- ============================================================
USE quiz_system;

CREATE TABLE IF NOT EXISTS rate_limits (
  bucket       VARCHAR(40) NOT NULL,          -- 哪一種限制：login_pair、login_email、login_ip、register、register_teacher
  key_hash     CHAR(64)    NOT NULL,          -- 限制對象（IP、Email…）的 SHA-256，不存明文
  hits         INT UNSIGNED NOT NULL DEFAULT 0,
  window_start DATETIME    NOT NULL,          -- 目前這個時間窗的起點
  PRIMARY KEY (bucket, key_hash),
  KEY ix_rate_window (window_start)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
