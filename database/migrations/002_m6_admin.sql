-- 002：M6 管理員功能（F-23 老師審核、F-24 管理操作紀錄）
-- 給「已經匯入舊版 schema.sql」的資料庫使用；新匯入的 schema.sql 已包含這些內容。
-- 只能執行一次，重複執行會出現 Duplicate column name / Table already exists 錯誤。
-- 既有帳號的 approval_status 一律是 'approved'，所以執行後現有使用者都可以照常登入。
USE quiz_system;

ALTER TABLE users
  ADD COLUMN approval_status  ENUM('approved','pending','rejected') NOT NULL DEFAULT 'approved' AFTER must_change_password,
  ADD COLUMN application_note VARCHAR(255) NULL AFTER approval_status,
  ADD COLUMN applied_at       DATETIME NULL AFTER application_note,
  ADD KEY ix_users_approval (approval_status);

CREATE TABLE teacher_reviews (
  review_id   INT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     INT UNSIGNED NOT NULL,
  admin_id    INT UNSIGNED NOT NULL,
  decision    ENUM('approved','rejected') NOT NULL,
  reason_code ENUM('incomplete_info','unverifiable_identity','duplicate_registration','other') NULL,
  reason_note VARCHAR(255) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (review_id),
  KEY ix_reviews_user (user_id, created_at),
  KEY ix_reviews_created (created_at),
  CONSTRAINT fk_reviews_user
    FOREIGN KEY (user_id)  REFERENCES users (user_id) ON DELETE CASCADE,
  CONSTRAINT fk_reviews_admin
    FOREIGN KEY (admin_id) REFERENCES users (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE audit_logs (
  log_id      BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id    INT UNSIGNED NOT NULL,
  action      VARCHAR(50) NOT NULL,
  target_type VARCHAR(30) NULL,
  target_id   INT UNSIGNED NULL,
  detail      TEXT NULL,
  ip          VARCHAR(45) NULL,
  created_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (log_id),
  KEY ix_audit_created (created_at),
  KEY ix_audit_actor (actor_id, created_at),
  KEY ix_audit_action (action, created_at),
  CONSTRAINT fk_audit_actor
    FOREIGN KEY (actor_id) REFERENCES users (user_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
