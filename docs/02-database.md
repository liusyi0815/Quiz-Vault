# 02 資料庫設計

MySQL 8.0.16+ 或 **XAMPP 內建的 MariaDB 10.4+**，資料庫名 `quiz_system`，儲存引擎 InnoDB，字元集 `utf8mb4`（排序 `utf8mb4_unicode_ci`）。完整建表語法在 [`database/schema.sql`](../database/schema.sql)，測試資料在 [`database/seed.sql`](../database/seed.sql)，匯入方式見 [`database/README.md`](../database/README.md)。本文件說明結構、關係與設計取捨。

## 1. 資料表總覽

### 1.1 十七張資料表

| # | 資料表 | 性質 | 說明 |
| --- | --- | --- | --- |
| 1 | `users` | 主檔 | 使用者，含角色 `student` / `teacher` / `admin` |
| 2 | `courses` | 主檔 | 課程，`teacher_id` 指向開課老師 |
| 3 | `course_enrollments` | 關聯（多對多） | 學生修課，複合主鍵 `(course_id, user_id)` |
| 4 | `chapters` | 主檔 | 課程章節 |
| 5 | `questions` | 主檔 | 題庫，含題型、難度、解析、軟刪除旗標 |
| 6 | `question_options` | 明細（主從） | 題目的選項與正確答案標記 |
| 7 | `tags` | 主檔 | 標籤，名稱唯一 |
| 8 | `question_tags` | 關聯（多對多） | 題目與標籤 |
| 9 | `exams` | 主檔／設定 | 考卷：限時、開放時段、及格分、次數上限、狀態 |
| 10 | `exam_questions` | 關聯（多對多，帶屬性） | 考卷包含哪些題目與配分、順序 |
| 11 | `exam_attempts` | 交易（單據） | 學生的一次作答 |
| 12 | `attempt_answers` | 交易明細 | 一次作答中每題的回答與得分 |
| 13 | `attempt_answer_options` | 交易明細（多對多） | 客觀題勾選了哪些選項 |
| 14 | `bookmarks` | 關聯（多對多，帶屬性） | 收藏題目與筆記 |
| 15 | `teacher_reviews` | 交易（歷史） | 老師申請的每一次核准或退回，含原因（M6，F-23） |
| 16 | `audit_logs` | 交易（歷史） | 管理員的操作紀錄，只新增（M6，F-24）；帳號因登入失敗過多被暫時鎖定也記在這裡 |
| 17 | `rate_limits` | 暫存計數 | 速率限制的固定視窗計數（登入失敗、註冊次數）；可隨時清空，不放業務資料（F-27） |

### 1.2 欄位重點

| 資料表 | 關鍵欄位 |
| --- | --- |
| `users` | `user_id` PK、`email` UNIQUE、`password_hash`、`role`、`is_active`、`must_change_password`、`approval_status`（approved／pending／rejected）、`application_note`、`applied_at` |
| `courses` | `course_id` PK、`teacher_id` FK → users |
| `course_enrollments` | `(course_id, user_id)` PK、`enrolled_at`、`xp` |
| `chapters` | `chapter_id` PK、`course_id` FK、`sort_order` |
| `questions` | `question_id` PK、`chapter_id` FK、`creator_id` FK、`type`、`difficulty`、`explanation`、`is_active` |
| `question_options` | `option_id` PK、`question_id` FK、`is_correct`、`sort_order` |
| `tags` | `tag_id` PK、`name` UNIQUE |
| `exams` | `exam_id` PK、`course_id` FK、`creator_id` FK、`duration_min`、`start_time`、`end_time`、`pass_score`、`max_attempts`、`shuffle_questions`、`shuffle_options`、`status` |
| `exam_questions` | `(exam_id, question_id)` PK、`score`、`sort_order` |
| `exam_attempts` | `attempt_id` PK、`(exam_id, user_id, attempt_no)` UNIQUE、`started_at`、`submitted_at`、`total_score`、`status` |
| `teacher_reviews` | `review_id` PK、`user_id` FK（被審核的老師）、`admin_id` FK、`decision`、`reason_code`、`reason_note` |
| `audit_logs` | `log_id` PK、`actor_id` FK、`action`、`target_type`、`target_id`（不設外鍵）、`detail`（JSON 文字）、`ip` |
| `rate_limits` | `(bucket, key_hash)` PK、`hits`、`window_start`；不設外鍵 |
| `attempt_answers` | `answer_id` PK、`(attempt_id, question_id)` UNIQUE、`answer_text`、`is_correct`、`score_awarded` |
| `attempt_answer_options` | `(answer_id, option_id)` PK |
| `bookmarks` | `(user_id, question_id)` PK、`note` |

### 1.3 共用慣例

- 主鍵使用 `INT UNSIGNED AUTO_INCREMENT`，命名為 `<表名單數>_id`；純關聯表使用複合主鍵。唯一例外是 `audit_logs.log_id`，用 `BIGINT UNSIGNED`（流水帳會一直累積）。
- 資料表名稱用複數蛇形命名（`exam_attempts`）；約束與索引命名有固定前綴：`pk` 之外 `uq_`（唯一）、`ix_`（一般索引）、`fk_`（外鍵）、`chk_`（CHECK）。
- 分數用 `DECIMAL`（考卷總分／及格分 `DECIMAL(6,2)`、單題配分與得分 `DECIMAL(5,2)`），不用浮點數，避免 0.1 + 0.2 之類的誤差。
- 可選的資料用 `NULL` 表示「沒有」（例如 `exams.end_time` 為 NULL = 不限結束時間），不用 `0` 或空字串代替。
- 列舉欄位使用 `ENUM`，新增值須經 schema 變更審查。
- 布林欄位使用 `TINYINT(1)`，`1` 為真。
- 所有時間欄位一律使用 `DATETIME`（`created_at` 預設 `CURRENT_TIMESTAMP`），不用 `TIMESTAMP`，避免 MariaDB 舊版對第一個 TIMESTAMP 欄位自動加上 `ON UPDATE` 的行為，也沒有 2038 年問題。
- **時區**：PDO 連線後執行 `SET time_zone = '+08:00'`，PHP 設定 `Asia/Taipei`；API 輸出 ISO 8601（含 `+08:00`）。
- 所有表使用 InnoDB，否則外鍵與 transaction 無效。
- 密碼只存 `password_hash()` 的結果，`VARCHAR(255)`。

### 1.4 欄位字典

以下由 `schema.sql` 逐欄整理（型別、可否為 NULL、預設值）。「鍵」欄：PK 主鍵、UK 唯一、FK 外鍵（見 §2.3）。`created_at` 預設 `CURRENT_TIMESTAMP`；整數主鍵都是 `INT UNSIGNED AUTO_INCREMENT`（`audit_logs.log_id` 例外，用 `BIGINT UNSIGNED`）。


**1. `users`（使用者）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `user_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `username` | VARCHAR(50) | 否 | — | — | 顯示名稱（不要求唯一） |
| `email` | VARCHAR(100) | 否 | — | UK | 登入帳號；唯一；一律存小寫 |
| `password_hash` | VARCHAR(255) | 否 | — | — | `password_hash()` 結果，絕不存明碼 |
| `role` | ENUM('student','teacher','admin') | 否 | 'student' | — | student／teacher／admin |
| `is_active` | TINYINT(1) | 否 | 1 | — | 0 = 停用（不能登入）；使用者有歷史外鍵，只停用不刪除 |
| `must_change_password` | TINYINT(1) | 否 | 0 | — | 1 = 登入後必須先改密碼（F-22） |
| `approval_status` | ENUM('approved','pending','rejected') | 否 | 'approved' | — | approved／pending／rejected；老師申請的審核狀態（F-23），既有帳號與學生、管理員都是 approved |
| `application_note` | VARCHAR(255) | 是 | — | — | 老師申請時填的說明（任教學校等） |
| `applied_at` | DATETIME | 是 | — | — | 最近一次送出（或重新送出）申請的時間；非申請帳號為 NULL |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 建立時間 |

**2. `courses`（課程）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `course_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `teacher_id` | INT UNSIGNED | 否 | — | FK | 開課老師 → users |
| `name` | VARCHAR(100) | 否 | — | — | 課程名稱（不要求唯一） |
| `description` | TEXT | 是 | — | — | 課程簡介 |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 建立時間 |

**3. `course_enrollments`（修課）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `course_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → courses |
| `user_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → users（學生） |
| `enrolled_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 加入時間 |
| `xp` | INT UNSIGNED | 否 | 0 | — | 這門課累積的經驗值；等級由 xp 推導（`App\Services\LevelService`），成績確定時自動重算 |

**4. `chapters`（章節）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `chapter_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `course_id` | INT UNSIGNED | 否 | — | FK | → courses |
| `name` | VARCHAR(100) | 否 | — | — | 章節名稱（同課程內允許同名，見 §3.10） |
| `sort_order` | INT | 否 | 0 | — | 顯示順序 |

**5. `questions`（題庫）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `question_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `chapter_id` | INT UNSIGNED | 否 | — | FK | → chapters（課程由章節推得） |
| `creator_id` | INT UNSIGNED | 否 | — | FK | 出題者 → users |
| `type` | ENUM('single','multiple','truefalse','short') | 否 | — | — | single 單選／multiple 多選／truefalse 是非／short 簡答 |
| `content` | TEXT | 否 | — | — | 題幹 |
| `difficulty` | TINYINT UNSIGNED | 否 | 1 | — | 1 易、2 中、3 難（CHECK 1~3） |
| `explanation` | TEXT | 是 | — | — | 解析；考卷結束後學生才看得到 |
| `is_active` | TINYINT(1) | 否 | 1 | — | 0 = 軟刪除，保留歷史作答 |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 建立時間 |

**6. `question_options`（題目選項）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `option_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `question_id` | INT UNSIGNED | 否 | — | FK | → questions |
| `content` | VARCHAR(500) | 否 | — | — | 選項文字（是非題固定「對」「錯」） |
| `is_correct` | TINYINT(1) | 否 | 0 | — | 1 = 正確答案；簡答題沒有選項 |
| `sort_order` | INT | 否 | 0 | — | 顯示順序 |

**7. `tags`（標籤）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `tag_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `name` | VARCHAR(50) | 否 | — | UK | 標籤名稱；唯一 |

**8. `question_tags`（題目 × 標籤）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `question_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → questions |
| `tag_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → tags |

**9. `exams`（考卷）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `exam_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `course_id` | INT UNSIGNED | 否 | — | FK | → courses |
| `creator_id` | INT UNSIGNED | 否 | — | FK | 建立者 → users |
| `title` | VARCHAR(150) | 否 | — | — | 考卷名稱 |
| `duration_min` | INT UNSIGNED | 否 | — | — | 作答時間（分鐘），> 0 |
| `start_time` | DATETIME | 是 | — | — | 開放開始；NULL = 不限 |
| `end_time` | DATETIME | 是 | — | — | 開放結束；NULL = 不限；有兩者時必須晚於 start_time |
| `pass_score` | DECIMAL(6,2) | 否 | 60.00 | — | 及格分（≥ 0）；是否通過不存欄位，現場以 total_score 比較 |
| `max_attempts` | INT UNSIGNED | 否 | 1 | — | 每人可作答次數上限（≥ 1） |
| `shuffle_questions` | TINYINT(1) | 否 | 0 | — | 題目順序是否隨機（F-31） |
| `shuffle_options` | TINYINT(1) | 否 | 0 | — | 選項順序是否隨機，是非題除外（F-31） |
| `status` | ENUM('draft','published','closed') | 否 | 'draft' | — | draft 草稿／published 已發佈／closed 已關閉（「已結束」是讀取時由 end_time 推算，不存） |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 建立時間 |

**10. `exam_questions`（考卷 × 題目）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `exam_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → exams |
| `question_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → questions |
| `score` | DECIMAL(5,2) | 否 | 1.00 | — | 這題在這份考卷的配分（> 0） |
| `sort_order` | INT | 否 | 0 | — | 題目順序 |

**11. `exam_attempts`（作答（單據））**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `attempt_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `exam_id` | INT UNSIGNED | 否 | — | UK*、FK | → exams |
| `user_id` | INT UNSIGNED | 否 | — | UK*、FK | 作答的學生 → users |
| `attempt_no` | INT UNSIGNED | 否 | 1 | UK* | 第幾次作答（≥ 1）；(exam_id, user_id, attempt_no) 唯一 |
| `started_at` | DATETIME | 否 | — | — | 開始時間；截止時間 = 起算 + duration_min（與 end_time 取較早者） |
| `submitted_at` | DATETIME | 是 | — | — | 交卷時間（逾時自動交卷也記錄） |
| `total_score` | DECIMAL(6,2) | 是 | — | — | 總分（冗餘，= 各題 score_awarded 加總）；作答中為 NULL |
| `status` | ENUM('in_progress','submitted','graded') | 否 | 'in_progress' | — | in_progress 作答中／submitted 已交卷待評分／graded 已批改完成 |

**12. `attempt_answers`（作答明細）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `answer_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `attempt_id` | INT UNSIGNED | 否 | — | UK*、FK | → exam_attempts |
| `question_id` | INT UNSIGNED | 否 | — | UK*、FK | → questions |
| `answer_text` | TEXT | 是 | — | — | 簡答題的回答；客觀題為 NULL |
| `is_correct` | TINYINT(1) | 是 | — | — | NULL 尚未批改／0 答錯／1 答對 |
| `score_awarded` | DECIMAL(5,2) | 否 | 0.00 | — | 得分快照（≥ 0） |

**13. `attempt_answer_options`（勾選的選項）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `answer_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → attempt_answers |
| `option_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → question_options（RESTRICT） |

**14. `bookmarks`（收藏）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `user_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → users |
| `question_id` | INT UNSIGNED | 否 | — | PK、FK | 複合主鍵之一 → questions |
| `note` | VARCHAR(255) | 是 | — | — | 個人筆記（≤ 255 字） |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 收藏時間 |

**15. `teacher_reviews`（老師審核歷史）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `review_id` | INT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵 |
| `user_id` | INT UNSIGNED | 否 | — | FK | 被審核的老師 → users |
| `admin_id` | INT UNSIGNED | 否 | — | FK | 審核的管理員 → users |
| `decision` | ENUM('approved','rejected') | 否 | — | — | approved／rejected |
| `reason_code` | ENUM('incomplete_info','unverifiable_identity','duplicate_registration','other') | 是 | — | — | 退回原因：incomplete_info 資料不完整／unverifiable_identity 無法確認教師身份／duplicate_registration 重複註冊／other 其他；核准時為 NULL |
| `reason_note` | VARCHAR(255) | 是 | — | — | 補充說明（≤ 255 字）；原因為 other 時必填（應用層） |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 審核時間 |

**16. `audit_logs`（管理操作紀錄）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `log_id` | BIGINT UNSIGNED | 否 | AUTO_INCREMENT | PK | 主鍵（BIGINT：只增不減的流水帳） |
| `actor_id` | INT UNSIGNED | 否 | — | FK | 操作的管理員 → users |
| `action` | VARCHAR(50) | 否 | — | — | 動作代碼，如 user.create、teacher.approve（完整清單見 03 §3.22） |
| `target_type` | VARCHAR(30) | 是 | — | — | 對象種類（user／tag…） |
| `target_id` | INT UNSIGNED | 是 | — | — | 對象 id；**不設外鍵**（對象被刪除後紀錄仍要保留） |
| `detail` | TEXT | 是 | — | — | JSON 格式的文字（變更前後、數量等）；**絕不含密碼** |
| `ip` | VARCHAR(45) | 是 | — | — | 來源 IP（預設只取 REMOTE_ADDR；放在可信任的反向代理後面並設 `TRUST_FORWARDED_FOR=true` 時，才取 X-Forwarded-For 最後一段） |
| `created_at` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 發生時間 |

> `action = 'auth.login_locked'` 的紀錄是系統自己寫的：`actor_id` 與 `target_id` 都是被鎖定的使用者，`detail` 含 `email`、`minutes`、`failures`。

**17. `rate_limits`（速率限制計數）**

| 欄位 | 型別 | NULL | 預設 | 鍵 | 說明 |
| --- | --- | --- | --- | --- | --- |
| `bucket` | VARCHAR(40) | 否 | — | PK | 計數桶：`login_pair`（IP+帳號）、`login_email`（帳號）、`login_ip`（IP）、`register`、`register_teacher` |
| `key_hash` | CHAR(64) | 否 | — | PK | 計數對象（IP、Email 或兩者組合）的 SHA-256；**不存明文**，避免這張表變成 Email／IP 清單 |
| `hits` | INT UNSIGNED | 否 | 1 | — | 此視窗內的次數 |
| `window_start` | DATETIME | 否 | CURRENT_TIMESTAMP | — | 視窗開始時間；超過視窗長度就重新從 1 計算（固定視窗） |

> `UK*` 表示該欄位屬於複合唯一鍵：`exam_attempts (exam_id, user_id, attempt_no)`、`attempt_answers (attempt_id, question_id)`。純關聯表（修課、題目標籤、考卷題目、勾選選項、收藏）的複合主鍵已標為 PK。

## 2. 資料表關係

### 2.1 ER 圖

```mermaid
erDiagram
  users ||--o{ courses : "開課 teacher_id"
  users ||--o{ course_enrollments : "修課"
  courses ||--o{ course_enrollments : "被修"
  courses ||--o{ chapters : "包含"
  chapters ||--o{ questions : "包含"
  users ||--o{ questions : "出題 creator_id"
  questions ||--o{ question_options : "擁有"
  questions ||--o{ question_tags : "標記"
  tags ||--o{ question_tags : "被標記"
  courses ||--o{ exams : "舉辦"
  users ||--o{ exams : "建立 creator_id"
  exams ||--o{ exam_questions : "組成"
  questions ||--o{ exam_questions : "被選入"
  exams ||--o{ exam_attempts : "被作答"
  users ||--o{ exam_attempts : "作答"
  exam_attempts ||--o{ attempt_answers : "包含"
  questions ||--o{ attempt_answers : "被回答"
  attempt_answers ||--o{ attempt_answer_options : "勾選"
  question_options ||--o{ attempt_answer_options : "被勾選"
  users ||--o{ bookmarks : "收藏"
  questions ||--o{ bookmarks : "被收藏"
  users ||--o{ teacher_reviews : "被審核 user_id"
  users ||--o{ teacher_reviews : "審核 admin_id"
  users ||--o{ audit_logs : "操作 actor_id"
```

### 2.2 關係說明

| 關係 | 型態 | 實作 |
| --- | --- | --- |
| 老師 — 課程 | 1 : N | `courses.teacher_id` |
| 學生 — 課程 | N : M | `course_enrollments` |
| 課程 — 章節 — 題目 — 選項 | 1 : N 逐層 | 各表的外鍵 |
| 題目 — 標籤 | N : M | `question_tags` |
| 考卷 — 題目 | N : M，帶配分與順序 | `exam_questions` |
| 考卷 — 作答 | 1 : N | `exam_attempts.exam_id` |
| 學生 — 作答 | 1 : N | `exam_attempts.user_id` |
| 作答 — 作答明細 | 1 : N | `attempt_answers.attempt_id` |
| 作答明細 — 勾選選項 | N : M | `attempt_answer_options` |
| 學生 — 收藏題目 | N : M，帶筆記 | `bookmarks` |
| 老師 — 審核紀錄 | 1 : N | `teacher_reviews.user_id`（審核的管理員是 `admin_id`） |
| 管理員 — 操作紀錄 | 1 : N | `audit_logs.actor_id` |

### 2.3 外鍵刪除策略

| 外鍵 | `ON DELETE` | 理由 |
| --- | --- | --- |
| `course_enrollments` → `courses` / `users` | CASCADE | 修課紀錄隨課程或使用者消失 |
| `chapters` → `courses` | CASCADE | 課程刪除時連帶章節（API 已限制只能刪空課程） |
| `courses.teacher_id` → `users` | RESTRICT | 有開課的老師不可被刪除 |
| `questions` → `chapters` / `users` | RESTRICT | 有題目的章節不可刪；出題者不可刪 |
| `question_options` → `questions` | CASCADE | 選項隨題目；題目實際上不會被硬刪 |
| `question_tags` → `questions` / `tags` | CASCADE | 刪標籤只解除關聯 |
| `exams` → `courses` / `users` | RESTRICT | 有考卷的課程不可刪 |
| `exam_questions` → `exams` | CASCADE | 考卷刪除時連帶題目清單（僅草稿可刪） |
| `exam_questions` → `questions` | RESTRICT | 被考卷使用的題目不可硬刪 |
| `exam_attempts` → `exams` / `users` | RESTRICT | **作答紀錄是歷史，不可因刪考卷或使用者而消失** |
| `attempt_answers` → `exam_attempts` | CASCADE | 明細隨單據 |
| `attempt_answers` → `questions` | RESTRICT | 有作答的題目不可硬刪 |
| `attempt_answer_options` → `attempt_answers` | CASCADE | 隨明細 |
| `attempt_answer_options` → `question_options` | RESTRICT | **有人勾選過的選項不可被刪除或重建**，自然擋下「改寫已被作答題目的選項」 |
| `bookmarks` → `users` / `questions` | CASCADE | 收藏是個人輔助資料 |
| `teacher_reviews.user_id` → `users` | CASCADE | 審核歷史隨被審核的帳號消失（使用者實際上不會被刪，主要讓測試資料能清乾淨） |
| `teacher_reviews.admin_id` → `users` | RESTRICT | 審核過別人的管理員不可被刪除 |
| `audit_logs.actor_id` → `users` | RESTRICT | **操作紀錄是稽核證據**，操作過的管理員不可被刪除 |
| （`rate_limits` 無外鍵） | — | 計數以雜湊值為 key，與使用者表脫鉤；不存在的 Email 也要能計數，才不會洩漏帳號是否存在 |

## 3. 補充

### 3.1 約束（CHECK 與唯一鍵）

`CHECK` 在 MySQL 8.0.16+ 與 MariaDB 10.2.1+ 才會實際執行（舊版 MySQL 5.7 會**默默忽略**）。以下約束都已寫在 `schema.sql` 的 `CREATE TABLE` 內，這裡列出以便對照：

```sql
-- users：另有 is_active、must_change_password、approval_status 等欄位（見 §1.4）；
--        列舉值（role、approval_status）由 ENUM 型別本身限制，不另加 CHECK

-- questions
ALTER TABLE questions
  ADD CONSTRAINT chk_question_difficulty CHECK (difficulty BETWEEN 1 AND 3);

-- exams
ALTER TABLE exams
  ADD CONSTRAINT chk_exam_duration  CHECK (duration_min > 0),
  ADD CONSTRAINT chk_exam_attempts  CHECK (max_attempts >= 1),
  ADD CONSTRAINT chk_exam_pass      CHECK (pass_score >= 0),
  ADD CONSTRAINT chk_exam_window    CHECK (end_time IS NULL OR start_time IS NULL OR end_time > start_time);

-- exam_questions
ALTER TABLE exam_questions
  ADD CONSTRAINT chk_eq_score CHECK (score > 0);

-- exam_attempts / attempt_answers
ALTER TABLE exam_attempts
  ADD CONSTRAINT chk_attempt_no CHECK (attempt_no >= 1);
ALTER TABLE attempt_answers
  ADD CONSTRAINT chk_answer_score CHECK (score_awarded >= 0);
```

| 唯一鍵 | 用途 |
| --- | --- |
| `users.email` | 登入帳號不重複 |
| `tags.name` | 標籤不重複 |
| `exam_attempts (exam_id, user_id, attempt_no)` | 保證序號不重複，並在併發下作為最後防線 |
| `attempt_answers (attempt_id, question_id)` | 一次作答中每題只有一筆，支援 `INSERT ... ON DUPLICATE KEY UPDATE` 暫存 |

> `users.is_active`（使用者有歷史外鍵不能硬刪，只能停用）、`users.must_change_password`（F-22）與上述 CHECK 約束，是相較於最初草案**新增**的。已匯入舊版 `schema.sql` 的資料庫，請依序執行 `database/migrations/` 裡尚未執行過的檔案（每個只能執行一次）：[`001_add_must_change_password.sql`](../database/migrations/001_add_must_change_password.sql)（F-22 的 `must_change_password`）、[`002_m6_admin.sql`](../database/migrations/002_m6_admin.sql)（M6：`users` 的審核欄位、`teacher_reviews`、`audit_logs`）、[`003_rate_limits.sql`](../database/migrations/003_rate_limits.sql)（`rate_limits`，速率限制）；或直接重新匯入 `schema.sql` + `seed.sql`（**會清空資料**）。

### 3.2 索引

主鍵、唯一鍵會自動建立索引；MySQL／MariaDB 也會替外鍵欄位自動建立索引（若沒有現成的索引可用），本專案都明確建立並命名，下表是 `schema.sql` 裡**所有**主鍵與唯一鍵以外的索引：

| 資料表 | 索引 | 對應查詢 |
| --- | --- | --- |
| `users` | `ix_users_role (role)` | 管理員依角色篩選使用者 |
| `users` | `ix_users_approval (approval_status)` | 待審核名單、依審核狀態篩選（M6） |
| `courses` | `ix_courses_teacher (teacher_id)` | 老師的課程（`?mine=1`）；外鍵 |
| `course_enrollments` | `ix_enroll_user (user_id)` | 學生修了哪些課（主鍵以 `course_id` 開頭，反向要另一個索引） |
| `chapters` | `ix_chapters_course (course_id, sort_order)` | 章節依序列出 |
| `questions` | `ix_questions_pick (chapter_id, is_active, difficulty)` | 題庫列表篩選、隨機抽題 |
| `questions` | `ix_questions_creator (creator_id)` | 外鍵（出題者） |
| `question_options` | `ix_options_question (question_id, sort_order)` | 依序取出選項 |
| `question_tags` | `ix_qtags_tag (tag_id)` | 依標籤找題目（主鍵以 `question_id` 開頭） |
| `exams` | `ix_exams_course_status (course_id, status)` | 各課程已發佈考卷 |
| `exams` | `ix_exams_creator (creator_id)` | 外鍵（建立者） |
| `exam_questions` | `ix_eq_question (question_id)` | 題目被哪些考卷使用（「已被使用」判斷） |
| `exam_attempts` | `ix_attempt_user (user_id, exam_id)` | 學生的作答紀錄、次數檢查 |
| `exam_attempts` | `ix_attempt_status (status, started_at)` | 逾時作答掃描（F-18）；每日作答量（F-25） |
| `attempt_answers` | `ix_answer_question (question_id)` | 各題答對率統計；外鍵 |
| `attempt_answer_options` | `ix_aao_option (option_id)` | 選項是否被勾選過（`RESTRICT` 檢查）；外鍵 |
| `bookmarks` | `ix_bookmarks_question (question_id)` | 外鍵（主鍵以 `user_id` 開頭） |
| `teacher_reviews` | `ix_reviews_user (user_id, created_at)` | 某位老師的審核歷史（M6） |
| `teacher_reviews` | `ix_reviews_created (created_at)` | 審核歷史依時間列出 |
| `audit_logs` | `ix_audit_created (created_at)` | 操作紀錄依時間列出、依日期區間篩選 |
| `audit_logs` | `ix_audit_actor (actor_id, created_at)` | 某位管理員的操作；外鍵 |
| `audit_logs` | `ix_audit_action (action, created_at)` | 依動作篩選 |
| `rate_limits` | `ix_rate_window (window_start)` | 清除過期的計數（隨機 1% 的請求順手刪一天前的列） |

> 刻意**沒有**索引的：`exams.start_time` / `end_time`（開放時段是對單一考卷判斷，不做範圍掃描）、`questions.content`（全文搜尋目前用 `LIKE`，題庫規模小；變大再改 `FULLTEXT`）、`audit_logs.target_type / target_id`（目前沒有「看某個對象的所有紀錄」的畫面）。

### 3.3 設計理由

1. **選項表共用於三種客觀題**：是非題固定兩個選項（對 / 錯）、單選恰一個 `is_correct = 1`、多選可有多個，簡答題沒有選項。不需要為題型各開一張表。
2. **多選作答必須獨立成 `attempt_answer_options`**：若把勾選的 `option_id` 存成逗號字串會違反第一正規形，也無法 JOIN 批改。
3. **配分放在 `exam_questions`，不放在 `questions`**：同一題在不同考卷可有不同分數。
4. **作答開始時預先建立每題的 `attempt_answers`**：未作答的題目也有一列，批改與統計都不會漏算；暫存改用 `UPDATE` / upsert。
5. **`is_correct` 允許 NULL**：`NULL` = 尚未批改（簡答題待評分）；`0` = 答錯；`1` = 答對。
6. **`score_awarded` 是計算結果的快照**：保留得分，之後即使題目配分被調整（草稿階段）也不影響已交卷的紀錄；已發佈考卷的配分本來就鎖定。
7. **`exam_attempts.total_score` 為冗餘欄位**：由 `attempt_answers.score_awarded` 加總而來，換取列表查詢不必每次聚合；任何改分操作必須同一 transaction 內重算。
8. **軟刪除題目**：`questions.is_active` 控制能否被新考卷挑選，不影響既有考卷與歷史作答。
9. **「是否通過」不存欄位**：以 `total_score >= exams.pass_score` 計算，避免與及格分數不同步。
10. **審核狀態放在 `users.approval_status`，不另開申請表**：登入時只查一張表就能判斷（待審核與被退回都不能登入）；既有帳號預設為 `approved`，所以 M6 的 migration 不影響舊資料。被退回的人可用同一個 Email 重新申請（覆蓋姓名、密碼與說明，回到 `pending`），不會留下重複帳號。
11. **審核歷史獨立成 `teacher_reviews`，只新增不修改**：同一個人可能被退回再核准，每一次決定都要留下（誰、何時、什麼原因）；`users` 上只保留「目前狀態」。
12. **`audit_logs.target_id` 不設外鍵、`detail` 存 JSON 文字**：對象（使用者、標籤）之後被刪除，稽核紀錄仍要保留，所以不能讓外鍵擋或連帶刪除；不同動作要記的內容不同，所以用一個文字欄位放 JSON（MariaDB 10.4 的 `JSON` 型別只是 `LONGTEXT` 的別名，用 `TEXT` 一樣）。操作者 `actor_id` 則設外鍵並 `RESTRICT`，確保每一筆都查得到是誰做的。
13. **`audit_logs` 與被記錄的動作在同一個 transaction 寫入**：動作失敗就不會有紀錄，動作成功就一定有紀錄；沒有實際變更的操作（例如把角色改成原本的角色）不記錄。

### 3.4 Transaction 與併發

預設隔離層 `REPEATABLE READ`（InnoDB 預設）。下列流程必須包在單一 transaction，鎖定規則詳見 [04 §14](04-behavior.md#14-併發與一致性)：

| 流程 | 寫入的資料表 |
| --- | --- |
| 新增／修改題目 | `questions`、`question_options`、`tags`、`question_tags` |
| 整份取代考卷題目 | `exam_questions` |
| 開始作答 | `exam_attempts`、`attempt_answers` |
| 交卷批改 | `attempt_answers`、`exam_attempts` |
| 人工評分 | `attempt_answers`、`exam_attempts` |
| 匯入題目（F-19） | `chapters`（不存在的章節自動建立）、`questions`、`question_options`、`tags`、`question_tags`；整批單一 transaction，任何一列有錯整批回滾 |
| 老師核准／退回（F-23） | `users`（先 `SELECT … FOR UPDATE` 鎖住該使用者並重新檢查「仍是待審核的老師」，再更新狀態）、`teacher_reviews`、`audit_logs` |
| 老師申請（含被退回後重新申請） | `users`（重新申請的 `UPDATE` 條件含 `role = 'teacher' AND approval_status = 'rejected'`，不會蓋掉別的帳號） |
| 管理員建立／修改／重設密碼 | `users`、`audit_logs` |
| 管理員刪除標籤 | `tags`（連帶 `question_tags`）、`audit_logs`（先記下受影響的題數再刪） |

應用層依 MySQL 錯誤碼轉成 domain 錯誤，不比對錯誤文字（對應見 [05 §7](05-architecture.md#7-錯誤處理)）。

### 3.5 常用查詢範例

**各題答對率**（老師找出難題或有誤的題目）

```sql
SELECT q.question_id, q.content,
       COUNT(*)                          AS answered,
       SUM(aa.is_correct = 1)            AS correct,
       ROUND(100 * AVG(aa.is_correct = 1), 1) AS correct_rate
FROM attempt_answers aa
JOIN exam_attempts ea ON ea.attempt_id = aa.attempt_id AND ea.status = 'graded'
JOIN questions q      ON q.question_id = aa.question_id
WHERE ea.exam_id = ?
GROUP BY q.question_id, q.content
ORDER BY correct_rate ASC;
```

**章節弱點**（學生個人，班級版把條件改成課程並移除 `user_id`）

```sql
SELECT c.chapter_id, c.name,
       COUNT(*)                AS total,
       SUM(aa.is_correct = 1)  AS correct,
       ROUND(100 * AVG(aa.is_correct = 1), 1) AS correct_rate
FROM attempt_answers aa
JOIN exam_attempts ea ON ea.attempt_id = aa.attempt_id AND ea.status = 'graded'
JOIN questions q      ON q.question_id = aa.question_id
JOIN chapters c       ON c.chapter_id  = q.chapter_id
WHERE ea.user_id = ? AND c.course_id = ?
GROUP BY c.chapter_id, c.name
ORDER BY correct_rate ASC;
```

**錯題本**（只納入已可檢視解析的考卷，規則見 [04 §11](04-behavior.md#11-成績與解析可見性)）

```sql
SELECT q.question_id, q.content,
       COUNT(*)            AS wrong_times,
       MAX(ea.submitted_at) AS last_wrong_at
FROM attempt_answers aa
JOIN exam_attempts ea ON ea.attempt_id = aa.attempt_id
JOIN exams e          ON e.exam_id = ea.exam_id
JOIN questions q      ON q.question_id = aa.question_id
WHERE ea.user_id = ?
  AND ea.status IN ('submitted', 'graded')
  AND aa.is_correct = 0
  AND (e.status = 'closed' OR e.end_time < NOW())
GROUP BY q.question_id, q.content
ORDER BY last_wrong_at DESC;
```

**考卷分數分佈 / 及格率**

```sql
SELECT COUNT(*)                             AS attempts,
       ROUND(AVG(ea.total_score), 2)        AS avg_score,
       MAX(ea.total_score)                  AS max_score,
       MIN(ea.total_score)                  AS min_score,
       ROUND(100 * AVG(ea.total_score >= e.pass_score), 1) AS pass_rate
FROM exam_attempts ea
JOIN exams e ON e.exam_id = ea.exam_id
WHERE ea.exam_id = ? AND ea.status = 'graded';
```

**每日作答量**（管理員總覽的長條圖；沒有作答的日子由應用層補 0）

```sql
SELECT DATE(started_at) AS d, COUNT(*) AS n
FROM exam_attempts
WHERE started_at >= ?          -- 起算日 00:00
GROUP BY d;
-- 「交卷」的線同理：DATE(submitted_at) ... WHERE submitted_at >= ?
```

**待審核的老師**（`GET /admin/teacher-applications`，依 `user_id` 由小到大）

```sql
SELECT user_id, username, email, application_note, applied_at
FROM users
WHERE role = 'teacher' AND approval_status = 'pending'
ORDER BY user_id;
```

**某位老師的審核歷史**

```sql
SELECT r.review_id, r.decision, r.reason_code, r.reason_note, r.created_at, a.username AS admin_name
FROM teacher_reviews r
JOIN users a ON a.user_id = r.admin_id
WHERE r.user_id = ?
ORDER BY r.review_id DESC;
```

**操作紀錄**（新的在前；可再加 `actor_id`、`action`、日期區間條件）

```sql
SELECT l.log_id, a.username AS actor_name, l.action, l.target_type, l.target_id, l.detail, l.ip, l.created_at
FROM audit_logs l
JOIN users a ON a.user_id = l.actor_id
ORDER BY l.log_id DESC
LIMIT ? OFFSET ?;
```

### 3.6 測試資料（seed）

主檔類（課程、考卷）數量較少，明細與交易類資料表都在 10 筆以上，足夠展示 JOIN 與統計。實際規模：

| 資料 | 數量 |
| --- | --- |
| 使用者 | 24 位：1 位管理員、3 位老師、20 位學生 |
| 課程 / 章節 | 4 門課、14 個章節 |
| 修課 | 43 筆 |
| 題目 / 選項 | 40 題（單選、多選、是非、簡答都有，難度 1 / 2 / 3）、120 個選項 |
| 標籤 | 12 個，題目與標籤 53 筆關聯 |
| 考卷 | 6 份：草稿 1、已發佈 3（含一份尚未開放）、已關閉 2；共 49 筆題目配置 |
| 作答 | 39 次：作答中 2、已交卷待評分 6、已批改 31；共 310 筆作答明細、318 筆勾選選項 |
| 收藏 | 16 筆 |
| 老師審核歷史、操作紀錄 | 0 筆（`teacher_reviews`、`audit_logs` 從空開始，由實際操作產生） |

**每位使用者各自有一組隨機密碼與獨立的 bcrypt 雜湊**（`$2y$`，可直接被 PHP 的 `password_verify()` 驗證）；密碼明碼不放在 repo，另存於 `credentials-private.csv`（已列入 `.gitignore`）。展示資料含 24 個假帳號，**正式上線請改用 `seed_production.sql`**（只建立一個管理員）。其中 `s020@example.edu.tw`（user_id 24）被標記為「須先改密碼」，用來測試 F-22 流程。測試帳號與各情境的位置見 [`database/README.md`](../database/README.md)。作答中（`in_progress`）的兩筆以 `NOW()` 起算，匯入後約 30 分鐘內可測試續答。

### 3.7 擴充預留

| 擴充 | 做法 |
| --- | --- |
| 答案揭露時機可設定 | `exams` 新增 `show_answers ENUM('after_submit','after_close') DEFAULT 'after_close'`（P2） |
| 多老師授課 | 新增 `course_teachers (course_id, user_id)`，取代 `courses.teacher_id` |
| 公告 | 新增 `announcements`（M6 未做，仍是預留） |
| 學校與班級（F-20） | 新增 `schools`、`classes`、`class_members`；指派老師、批次匯入學生、轉班 |
| 限流改用快取 | 流量大時把 `rate_limits` 換成 APCu／Redis（介面都在 `RateLimiter`，換掉內部即可）；目前用資料表，免安裝額外服務 |
| 老師邀請碼 | 新增 `invite_codes (code_hash, expires_at, used_by)`，核准前先比對（設計稿有欄位、後端未做） |
| 題目錯誤回報 | 新增 `question_reports` |
| 登入紀錄 | 新增 `login_logs` |
| 簡答題評語 | `attempt_answers` 新增 `grader_comment TEXT` |
| 忘記密碼（Email 重設連結） | 新增 `password_resets (token_hash, user_id, expires_at, used_at)`；需要寄信 |
| 重設密碼後立即踢出既有登入 | `users` 新增 `password_changed_at DATETIME`，登入時記錄於 session，不一致就視為失效 |

### 3.8 XAMPP（MariaDB）與 MySQL 8 的相容性

XAMPP 內建的「MySQL」其實是 **MariaDB**（XAMPP 8.x 多為 10.4）。本專案的 SQL 同時以 MariaDB 10.11 實測過，並刻意避開兩者不同的語法：

| 項目 | MySQL 8.0 | MariaDB 10.4（XAMPP） | 本專案的做法 |
| --- | --- | --- | --- |
| `CHECK` 約束 | 8.0.16+ 生效 | 10.2.1+ 生效 | 直接使用；違反時錯誤碼分別為 `3819` / `4025` |
| 共享鎖 | `FOR SHARE` | 不支援，要用 `LOCK IN SHARE MODE` | 一律寫 `LOCK IN SHARE MODE`（兩邊都支援） |
| `SKIP LOCKED` | 8.0.1+ | 10.6+ | **不使用**，逾時處理改成「先挑候選、逐筆鎖定並重新檢查」 |
| `FOR UPDATE OF 表名` | 8.0.1+ | 不支援 | 不使用 |
| 預設排序規則 | `utf8mb4_0900_ai_ci` | `utf8mb4_general_ci` | 明確指定 `utf8mb4_unicode_ci` |
| `TIMESTAMP` 預設行為 | 不自動 `ON UPDATE` | 10.9 以前第一個 TIMESTAMP 欄位會自動加 | 時間欄位全用 `DATETIME` |
| `ORDER BY RAND()`、`DECIMAL`、`ENUM`、`ON DUPLICATE KEY UPDATE` | 支援 | 支援 | 直接使用 |

若之後要部署到 MySQL 8 或 Docker 的 `mysql:8.0` 映像檔，不需要改任何 SQL。

### 3.9 資料庫管不到、由應用層保證的規則

下列規則無法（或不適合）寫成 `CHECK` / 外鍵，由 Service 層在寫入前檢查，並以 transaction 與鎖定防止併發破壞。改程式時要記得維持：

| 規則 | 為什麼 DB 擋不住 | 由誰保證 |
| --- | --- | --- |
| 單選題恰 1 個正確、多選 ≥ 1、是非題固定「對／錯」、簡答題沒有選項 | 跨資料列（同一題的多個選項）的規則 | `QuestionRules`（新增、取代、匯入、發佈檢查共用） |
| 已被考卷使用或作答過的題目，題型、題幹、選項不可改 | 要查其他表；選項另有 `RESTRICT` 外鍵當最後防線 | `QuestionService::replace` |
| 草稿以外的考卷不能改題目、配分 | 狀態相依 | `ExamService`（`EXAM_NOT_EDITABLE`） |
| 發佈時：有題目、題目都啟用、總分 > 0、及格分 ≤ 總分 | 跨表加總 | `ExamRules` 發佈檢查 |
| 作答次數 ≤ `max_attempts`、同時只能有一份作答中 | 併發下要先鎖再檢查 | `AttemptService`（先鎖考卷列與該學生的修課列再檢查；唯一鍵 `uq_attempt` 是最後防線） |
| 學生只能修課後才能作答、只能看自己修的課 | 跨表權限 | `AccessPolicy`、各 Service |
| `users.email` 一律存小寫 | 排序規則 `utf8mb4_unicode_ci` 本身不分大小寫，唯一鍵已擋掉大小寫不同的重複；存小寫是為了顯示一致 | `AuthService`、`AdminUserService` |
| `approval_status` 只對老師有意義；`pending`／`rejected` 的帳號不能登入 | 與 `role` 相依 | `AuthService`、`AuthMiddleware` |
| 老師審核只能對「待審核的老師」進行 | 狀態相依，且要防兩位管理員同時按 | `TeacherReviewService`（`FOR UPDATE` 後重檢，`NOT_PENDING`） |
| `reason_code = other` 時 `reason_note` 必填 | 條件式必填 | `TeacherReviewService` |
| 不能停用或降級自己、不能讓系統沒有管理員 | 跨列 | `AdminUserService`（`CANNOT_MODIFY_SELF`、`LAST_ADMIN`） |
| `exam_attempts.total_score` 等於各題 `score_awarded` 加總 | 冗餘欄位 | 交卷與人工評分在同一 transaction 重算 |

### 3.10 已知限制與取捨

審查結構時發現、**刻意沒有處理**的地方，列出來避免日後誤以為是疏漏：

1. **`chapters` 沒有 `(course_id, name)` 唯一鍵，應用層也沒有擋同名章節**：同一課程可以有兩個同名章節。影響在題目匯入：CSV 用章節名稱對應章節（不分大小寫、忽略前後空白），遇到同名章節只會對到其中一個。要根治可加 `UNIQUE (course_id, name)` 並在 `ChapterService` 回 409，但既有資料要先清掉重複。`courses` 也沒有名稱唯一鍵，不同老師開同名課程是合理的。
2. **`exam_attempts.total_score` 是冗餘欄位**：與明細加總不同步的風險由「同一 transaction 重算」控制，沒有用觸發器（XAMPP 環境不容易維護）。
3. **速率限制用固定視窗，且鎖定可被濫用**：`rate_limits` 是固定視窗計數，視窗交界處最多可能短時間通過約兩倍次數；而且任何人都能對別人的 Email 連續亂猜，把對方暫時鎖在外面（最多 15 分鐘，自動解除，並寫入 `auth.login_locked`）。這是為了防暴力破解接受的代價。多人共用同一個 IP（學校網路）時，IP 上限（15 分鐘 30 次失敗、註冊每小時 20 次）可能互相影響，可用 `.env` 調高。
4. **`audit_logs` 與 `attempt_*` 只增不減**：沒有封存或清理機制；長期營運需要定期歸檔（例如依 `created_at` 分區或匯出後刪除舊資料）。
5. **只有 `users` 記錄 `is_active`，課程、考卷沒有停用旗標**：課程只能在「沒有章節與考卷」時刪除；考卷以 `closed` 表示結束。
6. **時間以 `DATETIME` 存本地時間（+08:00）**，沒有存時區：若系統日後跨時區使用，需要整批轉成 UTC，並改 `SET time_zone` 慣例。
7. **全文搜尋用 `LIKE '%…%'`**：題庫到數萬題後需要改 `FULLTEXT` 或外部搜尋。
8. **檢查約束在舊版 MySQL（5.7）不生效**：本專案要求 MySQL 8.0.16+ 或 MariaDB 10.2.1+，但若有人用舊版匯入不會報錯，只是約束被忽略（見 §3.1）。
9. **註銷帳號是硬刪除**（F-28）：`users` 一列真的被刪掉。學生的作答要先刪（`exam_attempts.user_id` 是 `RESTRICT`），所以註銷學生會連同他在各考卷的成績一起消失，老師端的統計也會跟著變；老師名下有課程、題目、考卷時不允許註銷（外鍵 `RESTRICT`）。`audit_logs` 中以他為對象（`target_id`，沒有外鍵）的管理紀錄會保留，`detail` 內可能還有他的 Email。若要保留成績統計，可改成匿名化（改掉姓名與 Email、`is_active=0`）而不是刪除。
10. **刪除課程（`?cascade=1`）是硬刪除**（F-29）：外鍵多為 `RESTRICT`，所以由程式依序刪除作答 → 考卷 → 題目 → 課程。學生在這門課的成績會一起消失，不可復原；整個過程在單一 transaction，失敗就全部還原。
