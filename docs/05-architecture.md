# 05 技術架構

## 1. 技術選型

| 項目 | 選用 | 理由 |
| --- | --- | --- |
| 後端語言 | PHP 8.2 以上（`declare(strict_types=1)`；已在 8.4 實測） | 課程指定；8.x 有型別、`match`、具名參數 |
| 資料庫 | **XAMPP 內建 MariaDB 10.4+**，或 MySQL 8.0.16+ | `CHECK` 需實際生效（MariaDB 10.2.1+ / MySQL 8.0.16+）；相容性見 [02 §3.8](02-database.md#38-xamppmariadb與-mysql-8-的相容性) |
| DB 存取 | PDO（`pdo_mysql`） + Prepared Statement | 防 SQL Injection；不使用 ORM，SQL 清楚可展示 |
| Web Server | 開發：PHP 內建伺服器 `php -S localhost:8000 -t public public/router.php`；正式：Apache 2.4（`mod_rewrite`、`mod_headers`） | `router.php` 負責轉送 `/api/v1/*` 並替前端頁面加安全標頭；Apache 以 `.htaccess` 達成同樣效果 |
| 前端 | Vite 多頁應用（`index.html` 學生／老師、`admin.html` 管理員）、JavaScript（ES Modules）、three.js（3D 星球畫面）、GSAP（動畫） | 前端是獨立的專案 `space-quiz/`，以 `fetch` 呼叫 API（`src/api.js`）；開發時由 Vite 把 `/api` 代理到 `localhost:8000`，上線時 build 成靜態檔放進 `public/`；管理員後台用原生 JS，不依賴框架 |
| 圖表 | 自己用 inline SVG 畫（`admin/dashboard.js` 的 `barChart`） | 只有一張長條圖，不值得為此引入圖表套件 |
| 套件管理 | 後端**不使用 Composer**：自寫 `src/autoload.php`（PSR-4 風格）與 `Config`（讀 `.env`）；前端用 npm | 後端零第三方依賴，XAMPP 裝好就能跑，不用另外安裝 Composer |
| 測試 | `tests/` 底下的 PHP 腳本（`smoke_m1`～`smoke_m9`、`unit_domain.php`）打真實的 HTTP 服務與 MySQL；前端用 Playwright 做瀏覽器 E2E | 外鍵、鎖、CHECK 無法用 SQLite 忠實模擬；腳本不需要安裝任何測試框架，直接 `php tests/smoke_mN.php` |
| 開發工具 | VS Code（共用設定在 `.vscode/`，見 README）、phpMyAdmin、MySQL Workbench、REST Client / Postman、Git | 統一編輯器設定與除錯流程 |
| 容器 | 目前**沒有**附 Docker 設定（§9.2 是未實作的設計草案） | 開發直接用 XAMPP 與 `php -S` |

**不使用框架的取捨**：整個後端約 70 個端點，自寫一個精簡路由器即可，且能在報告中完整說明請求如何被處理。若改用 Slim 或 Laravel，分層與資料庫設計不需變動。

## 2. 專案結構

```text
quiz-system/                      # 後端（PHP）
├─ public/                      # 網站根目錄，只有這裡對外
│  ├─ router.php                # php -S 用：轉送 /api/v1/*、替前端頁面加安全標頭
│  ├─ .htaccess                 # Apache 用：/admin 重寫、安全標頭
│  ├─ api/
│  │  ├─ index.php              # 前端控制器：所有 /api/v1/* 都進這裡
│  │  └─ .htaccess              # 重寫規則
│  └─ （上線時把前端 build 出來的 index.html、admin.html、assets/ 放在這裡）
├─ src/                         # 後端程式（namespace App\）
│  ├─ autoload.php              # 自寫的 PSR-4 風格 autoloader（不用 Composer）
│  ├─ Core/                     # Router、Request、Response、Database、Session、Auth、Config、Validator、ErrorHandler
│  ├─ Http/
│  │  ├─ Controllers/           # 每個 domain 一個 Controller
│  │  └─ Middleware/            # Auth、MustChangePassword、Csrf、Role
│  ├─ Services/                 # 業務規則與 transaction 邊界（含 AuthThrottle 限流規則）
│  ├─ Repositories/             # 所有 SQL
│  ├─ Domain/                   # 純邏輯：AttemptRules、ExamRules、QuestionRules
│  ├─ Serializers/              # 回應結構（學生版 / 老師版分開）
│  └─ Support/                  # AppException、RateLimiter、ClientIp、SecurityHeaders、Sql、Dates …
├─ config/
│  └─ routes.php                # 路由表
├─ database/
│  ├─ schema.sql                # 完整建表（含 CHECK、索引）
│  ├─ seed.sql 等               # 測試資料與正式用的初始資料
│  └─ migrations/               # 之後的結構變更：NNN_description.sql
├─ bin/
│  └─ finalize_overdue.php      # 逾時作答處理（排程）
├─ tests/
│  ├─ support.php               # 測試共用：HTTP Client、check()、清理函式
│  ├─ smoke_m1.php … smoke_m9.php   # 各功能群組的整合測試
│  └─ unit_domain.php           # Domain 純邏輯的單元測試
├─ docs/                        # 本規劃文件
├─ storage/                     # 日誌等執行時產生的檔案（不進版控）
└─ .env.example

space-quiz/                       # 前端（Vite）
├─ index.html                   # 學生／老師入口（選身分 → 登入 → 3D 星球）
├─ admin.html                   # 管理員後台入口（/admin）
├─ vite.config.js               # 多頁設定、/api 代理、/admin 路由
├─ public/                      # 靜態資源（圖片、貼圖）
└─ src/
   ├─ api.js                    # fetch 包裝：帶 CSRF、統一處理錯誤信封、describeError
   ├─ main.js                   # 流程：選身分 → 登入視窗 → 學生／老師場景
   ├─ auth/                     # 選身分轉場、登入／註冊視窗
   ├─ scenes/                   # MainScene（學生）、TeacherScene（老師）
   ├─ ui/                       # 作答、結果、個人資料、題目編輯、CSV 匯入等視窗
   └─ admin/                    # 管理員後台（hash 路由）
```

安全重點：只有 `public/` 是網站根目錄，`src/`、`config/`、`.env`、`database/` 都在網頁無法直接存取的位置。

## 3. 分層與 transaction

```text
HTTP 請求
  → public/api/index.php
  → Router（比對方法與路徑，建立 middleware 鏈）
  → Middleware：Auth → MustChangePassword → Csrf → Role
  → Controller   （解析輸入、驗證格式、呼叫 Service、輸出 Response）
  → Service      （業務規則、擁有權檢查、transaction 邊界）
  → Repository   （PDO 與 SQL）
  → MySQL
```

| 層 | 職責 | 禁止 |
| --- | --- | --- |
| Controller | 取參數、驗證格式、呼叫 Service、決定 HTTP 狀態碼 | 寫 SQL、做業務判斷 |
| Service | 業務規則、狀態機、權限（擁有權）、transaction | 直接拼 HTTP 回應 |
| Repository | SQL 與資料映射 | `commit` / `rollBack`、業務判斷 |
| Domain | 純函式與值物件（可不連 DB 測試） | 存取 DB、讀取 session |
| Serializer | 決定回應欄位，**學生版與老師版是不同類別** | 在學生版出現 `is_correct` |

**Transaction 慣例**

```php
public function submit(int $attemptId, int $userId, array $finalAnswers): array
{
    $this->db->beginTransaction();
    try {
        $attempt = $this->attempts->lockForUpdate($attemptId, $userId);   // SELECT ... FOR UPDATE
        if ($attempt['status'] !== 'in_progress') {
            $this->db->commit();
            return $this->resultFor($attempt);                            // 冪等
        }
        $this->grading->gradeAttempt($attemptId);                         // §04-9 的三段 SQL
        $this->db->commit();
        return $this->resultFor($this->attempts->find($attemptId));
    } catch (\Throwable $e) {
        $this->db->rollBack();
        throw $e;
    }
}
```

- Service 擁有 transaction；Repository 只用傳入的同一個 `PDO` 連線。
- 一個請求使用一條連線（`Database::connection()` 為請求內單例）。
- 例外一律 rollback 後重新拋出，由統一的錯誤處理轉成回應，Repository 不吞例外。
- 跨 Service 呼叫走 Service，不直接使用別的 domain 的 Repository。

## 4. 設定

設定放在專案根目錄的 `.env`（**不進版控**），並提供 `.env.example`。

| 變數 | 預設 | 說明 |
| --- | --- | --- |
| `APP_ENV` | `development` | `development` / `production` / `test` |
| `APP_DEBUG` | `true` | 正式環境必須 `false`，錯誤不得顯示堆疊 |
| `APP_TIMEZONE` | `Asia/Taipei` | PHP 與 MySQL session 時區 |
| `DB_HOST` | `127.0.0.1` | |
| `DB_PORT` | `3306` | |
| `DB_NAME` | `quiz_system` | |
| `DB_USER` | `quiz_app` | 應用程式帳號，最小權限 |
| `DB_PASS` | 必填 | |
| `DB_CHARSET` | `utf8mb4` | |
| `SESSION_NAME` | `QUIZSESSID` | |
| `SESSION_SECURE` | `false` | 正式環境（HTTPS）設 `true`；走 HTTPS 時即使沒設也會自動加 `Secure` |
| `TRUST_FORWARDED_FOR` | `false` | 只有放在會覆寫 `X-Forwarded-For` 的反向代理後面才設 `true`，否則會被偽造 IP 繞過限流 |
| `RATE_LIMIT_ENABLED` | `true` | `false` 關閉速率限制（只建議本機測試） |
| `RATE_LIMIT_LOGIN_PAIR_MAX` / `_WINDOW` | `5` / `60` | IP+Email 的登入失敗次數與秒數 |
| `RATE_LIMIT_LOGIN_EMAIL_MAX` / `_WINDOW` | `10` / `900` | Email 的登入失敗（達上限即暫時鎖定） |
| `RATE_LIMIT_LOGIN_IP_MAX` / `_WINDOW` | `30` / `900` | IP 的登入失敗 |
| `RATE_LIMIT_REGISTER_MAX` / `_TEACHER_MAX` / `_WINDOW` | `20` / `5` / `3600` | 註冊與老師申請（每 IP） |
| `SESSION_LIFETIME` | `7200` | 閒置 2 小時後失效 |
| `ATTEMPT_GRACE_SECONDS` | `5` | 逾時寬限，見 [04 §7.3](04-behavior.md#73-截止時間) |
| `DEFAULT_PAGE_SIZE` | `20` | 分頁預設 |
| `MAX_PAGE_SIZE` | `100` | 分頁上限 |

**PDO 連線設定**

```php
$pdo = new PDO($dsn, $user, $pass, [
    PDO::ATTR_ERRMODE            => PDO::ERRMODE_EXCEPTION,
    PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
    PDO::ATTR_EMULATE_PREPARES   => false,     // 真正的 prepared statement
]);
$pdo->exec("SET time_zone = '+08:00'");
```

資料庫帳號分兩種：

| 帳號 | 權限 | 用途 |
| --- | --- | --- |
| `quiz_admin` | 建表、改結構 | 只在部署時執行 `schema.sql` 與 migrations |
| `quiz_app` | 對 `quiz_system.*` 的 `SELECT, INSERT, UPDATE, DELETE` | 網站執行時使用；**沒有 DROP / ALTER** |

## 5. 認證與安全

| 面向 | 做法 |
| --- | --- |
| 密碼 | `password_hash(PASSWORD_DEFAULT)`、`password_verify()`、`password_needs_rehash()`；不記錄、不回傳 |
| Session | `session_start()` 前設定 Cookie：`httponly`、`samesite=Lax`、正式環境 `secure`；登入與登出時 `session_regenerate_id(true)`；`session.use_strict_mode=1` |
| CSRF | 登入時產生 `bin2hex(random_bytes(32))` 存於 session；所有 `POST / PUT / PATCH / DELETE` 要求 `X-CSRF-Token`，以 `hash_equals()` 比對 |
| SQL Injection | 全部使用 Prepared Statement；`LIMIT`、排序欄位等無法綁定的動態部分只能來自程式內白名單 |
| XSS | API 只回 JSON；前端以 `textContent` 顯示使用者內容，**不使用 `innerHTML` 拼接題目與答案**；PHP 若輸出 HTML 一律 `htmlspecialchars()` |
| 答案外洩 | 學生端 Serializer 與老師端分離；整合測試明確驗證學生的作答回應不含 `is_correct` |
| 臨時密碼 | 管理員重設時以 `random_int()` 產生 12 碼，**只回傳一次**；資料庫只存雜湊；不寫 log；回應加 `Cache-Control: no-store` |
| 強制改密碼 | `MustChangePassword` middleware：旗標為 1 時只放行改密碼、查自己、登出 |
| 權限 | Middleware 檢查角色，Service 檢查擁有權；兩層都要通過 |
| 輸入驗證 | Controller 以 `Validator` 檢查型別、長度、列舉值；失敗統一 `VALIDATION_FAILED` |
| 登入防爆破 | P2：同一 email／IP 連續失敗後短暫鎖定 |
| 錯誤訊息 | 正式環境不顯示 SQL 與堆疊，只回 `request_id` |

## 6. 背景工作

目前只有一種背景工作：**逾時作答處理**（[04 §12](04-behavior.md#12-逾時處理)）。

- P0：讀取時處理（`AttemptService::finalizeIfOverdue()`），不需要任何排程。
- P1：`php bin/finalize_overdue.php`，每分鐘執行一次。
  - Linux：`* * * * * php /var/www/quiz-system/bin/finalize_overdue.php`
  - Windows / XAMPP：工作排程器每分鐘執行 `php.exe`。
- 腳本必須**冪等**；每筆作答獨立 transaction，先 `SELECT ... FOR UPDATE` 鎖住該筆並重新檢查狀態，避免多個執行個體重複處理（不使用 MariaDB 10.4 不支援的 `SKIP LOCKED`）。
- 腳本結束時輸出處理筆數，方便觀察。

## 7. 錯誤處理

`index.php` 最外層以 `try / catch (Throwable)` 包住，統一轉成錯誤信封（格式見 [03 §1](03-api.md#1-通則)）。

| 來源 | 轉換 |
| --- | --- |
| `AppException`（含 `code`、HTTP 狀態、`details`） | 直接輸出 |
| `Validator` 失敗 | `400 VALIDATION_FAILED` |
| 路由找不到 / 方法不符 | `404 NOT_FOUND` / `405 METHOD_NOT_ALLOWED` |
| `PDOException` 連線失敗 | `503 DB_UNAVAILABLE` |
| `PDOException` 其他 | 依下表轉 domain 錯誤；轉不出來就 `500 INTERNAL_ERROR`，並寫入 log |
| 其他 `Throwable` | `500 INTERNAL_ERROR`，不外洩訊息 |

**MySQL 錯誤碼對應**（以 `errorInfo[1]` 與 constraint 名稱判斷，不比對錯誤文字）

| MySQL 錯誤 | 情境 | 轉成 |
| --- | --- | --- |
| 1062 Duplicate entry — `users.email` | 註冊／改 email | `EMAIL_TAKEN` |
| 1062 — `uq_attempt` | 併發開始作答 | `ATTEMPT_IN_PROGRESS` 或 `ATTEMPT_LIMIT_REACHED`（重查後決定） |
| 1062 — `course_enrollments` 主鍵 | 重複修課 | `ALREADY_ENROLLED` |
| 1451 Cannot delete parent row | 刪除被引用的資料 | 依資料表轉 `COURSE_NOT_EMPTY`、`CHAPTER_NOT_EMPTY`、`QUESTION_IN_USE` |
| 1452 Cannot add child row | 外鍵指向不存在 | `VALIDATION_FAILED`（或 `NOT_FOUND`） |
| 3819（MySQL）／4025（MariaDB）Check constraint violated | CHECK 失敗 | `VALIDATION_FAILED` |
| 1213 Deadlock | 死結 | Service 重試最多 2 次，仍失敗才 `500` |

Log 寫到 `storage/logs/app-YYYY-MM-DD.log`，每個請求帶 `request_id`；log 內不得出現密碼、session id 與 CSRF token。

## 8. 測試策略

| 層 | 內容 | 工具 |
| --- | --- | --- |
| 單元 | `Domain/` 的純邏輯：作答截止時間、題型規則、考卷狀態轉換 | `php tests/unit_domain.php` |
| API 整合 | 對**真實的 HTTP 服務與 MySQL** 走完整流程：註冊登入、修課、作答、批改（四種題型）、次數上限、每個端點的權限（401 / 403 / 404）、CSRF、XSS／SQL 注入輸入、速率限制、註銷帳號、CSV 匯入 | `php tests/smoke_m1.php`～`smoke_m9.php`（共用 `tests/support.php`） |
| 資料庫約束 | schema 套到空白 DB 全部成功；CHECK、UNIQUE、FK 的違反案例會被擋下 | smoke 測試與 `database/` 的實測 |
| 前端 E2E | 在真實瀏覽器走完整畫面流程：選身分、登入、作答、老師出題與匯入、管理員後台、方向鍵操作 | Playwright（Chromium） |
| 手動驗收 | 依 [01](01-features.md) 的功能逐項走流程；各角色畫面 | 檢核表 |

**測試資料**：smoke 測試會用 `smoke+…@example.test` 這類 Email 自己建立帳號與資料，結束時由 `smokeCleanup` 清掉，**不需要任何既有帳號密碼**；但它們連的是 `.env` 設定的資料庫，所以請用開發用的資料庫跑，不要對正式資料庫執行。速率限制會擋住測試反覆登入，所以 `support.php` 的 `Client` 預設在每次登入／註冊前清空 `rate_limits`，只有專門測限流的 `smoke_m8` 把它關掉。

**最少必測的情境清單**

1. 學生註冊 → 登入 → 修課 → 看到考卷 → 作答 → 交卷 → 分數正確。
2. 單選、是非、多選（全對 / 漏選 / 多選 / 空白）、簡答（待評分 → 評分 → `graded`）。
3. 次數上限；已有進行中的作答時再開始。
4. 逾時：暫存被拒、交卷只計已暫存、逾時自動處理。
5. 學生在作答中與結束前，回應**不含**正確答案與解析；結束後才開放。
6. 學生不能看他人的作答（404）；老師不能動別人的課程（404 / 403）；學生未修課不能開考。
7. 已被使用的題目不能改選項（`QUESTION_IN_USE`）；已有作答的考卷不能撤回。
8. 同時兩個請求開始作答，最後只產生一次作答。
9. 重複交卷回傳相同結果，分數不會重複計算。

## 9. 部署

### 9.1 開發環境（XAMPP）

1. 專案放在 `C:\xampp\htdocs\quiz-system`。最簡單的開發方式是不經過 Apache：在專案根目錄執行 `php -S localhost:8000 -t public public/router.php`。要用 Apache 的話，把 DocumentRoot 或 VirtualHost 指向 `public/`。
2. 啟用 `mod_rewrite`，`public/api/.htaccess`：

   ```apache
   RewriteEngine On
   RewriteCond %{REQUEST_FILENAME} !-f
   RewriteRule ^v1/(.*)$ index.php [QSA,L]
   ```

3. 以 phpMyAdmin 或指令匯入 `database/schema.sql`、`database/seed.sql`，步驟見 [`database/README.md`](../database/README.md)。XAMPP 的 MySQL 實際是 MariaDB，相容性見 [02 §3.8](02-database.md#38-xamppmariadb與-mysql-8-的相容性)。
4. 複製 `.env.example` 為 `.env` 並填入資料庫帳密（後端沒有 Composer 依賴，不需要 `composer install`）。
5. 前端另外在 `space-quiz/` 執行 `npm install`、`npm run dev`，開 `http://localhost:5173`。

### 9.2 Docker Compose（選用，**尚未實作**）

> 專案目前沒有附 `docker-compose.yml` 或 `Dockerfile`，下面只是之後想容器化時的設計草案。

```yaml
services:
  db:
    image: mysql:8.0
    environment:
      MYSQL_DATABASE: quiz_system
      MYSQL_ROOT_PASSWORD: ${DB_ROOT_PASSWORD}
      MYSQL_USER: quiz_app
      MYSQL_PASSWORD: ${DB_PASS}
    command: --character-set-server=utf8mb4 --collation-server=utf8mb4_unicode_ci
    volumes:
      - db-data:/var/lib/mysql
      - ./database/schema.sql:/docker-entrypoint-initdb.d/01-schema.sql:ro
      - ./database/seed.sql:/docker-entrypoint-initdb.d/02-seed.sql:ro
    healthcheck:
      test: ["CMD", "mysqladmin", "ping", "-h", "localhost"]
      interval: 5s
      retries: 10

  app:
    build: .                      # php:8.2-apache + pdo_mysql + a2enmod rewrite
    env_file: .env
    environment:
      DB_HOST: db
    depends_on:
      db: { condition: service_healthy }
    ports: ["8080:80"]
    volumes:
      - ./:/var/www/html

  phpmyadmin:
    image: phpmyadmin:5
    environment: { PMA_HOST: db }
    ports: ["8081:80"]
    depends_on: [db]

volumes:
  db-data: {}
```

### 9.3 展示／正式環境

- Apache + PHP-FPM（或 `mod_php`）；啟用 HTTPS，Cookie 加上 `secure`。
- `APP_ENV=production`、`APP_DEBUG=false`；PHP 設定 `display_errors=Off`。（`production` 時即使 `APP_DEBUG=true`，500 回應也不會帶除錯資訊。）
- 安全標頭：API 由 `Response` 送出；前端頁面由 `public/router.php`（`php -S`）或 `public/.htaccess`（Apache，需 `mod_headers`）送出，內容見 `src/Support/SecurityHeaders.php`。CSP 允許 Google Fonts 的樣式與字型，其餘只允許同源。
- 反向代理後面：設 `TRUST_FORWARDED_FOR=true`，並確認代理會覆寫（而不是附加）使用者送來的 `X-Forwarded-For`。
- 以 `quiz_admin` 套 migration，網站使用 `quiz_app`。
- **備份**：`mysqldump --single-transaction --routines quiz_system > backup.sql`，期末前至少演練一次還原。
- **部署順序**：備份 → 套 migration → 更新程式 → smoke test（`GET /health`、登入、查課程列表）。
- `GET /health` 回傳存活與一次 `SELECT 1` 的結果；`storage/logs` 目錄須可寫入，且不在 `public/` 內。

### 9.4 上線前檢查清單

| # | 項目 | 說明 |
| --- | --- | --- |
| 1 | **不要用 XAMPP 直接對外** | XAMPP 預設 MySQL `root` **沒有密碼**、phpMyAdmin 無保護，只適合本機開發。正式環境請用 Linux 主機（LAMP）、VPS 或支援 PHP + MySQL 的虛擬主機 |
| 2 | 只匯入 `schema.sql` + `seed_production.sql` | 不匯入含假帳號的 `seed.sql`；改 `@admin_email`，建議自己產生管理員雜湊 |
| 3 | 管理員首次登入立刻改密碼 | `must_change_password = 1` 已強制；之後把密碼存進密碼管理器 |
| 4 | 資料庫帳號 | 網站用 `quiz_app`（只有 SELECT / INSERT / UPDATE / DELETE，強密碼）；`root` 設強密碼且不對外 |
| 5 | MySQL 3306 埠不對外開放 | 防火牆只開 80 / 443（與 SSH） |
| 6 | phpMyAdmin | 不要安裝在正式站，或限制只允許你的 IP／走 SSH 通道 |
| 7 | HTTPS | 申請憑證（Let's Encrypt），Session Cookie 啟用 `secure`，HTTP 轉址到 HTTPS |
| 8 | `.env` | 不進版控、檔案權限限制；`APP_ENV=production`、`APP_DEBUG=false`、`display_errors=Off` |
| 9 | DocumentRoot 指向 `public/` | `src/`、`config/`、`database/`、`.env` 不可被網址直接存取 |
| 10 | 刪除開發用檔案 | `public/router.php`、`tests/`、`database/seed.sql` 與任何 `credentials*.csv` 不要放到正式主機 |
| 11 | 備份 | 每日 `mysqldump --single-transaction`，並實際演練還原一次 |
| 12 | 密碼清單 | `credentials-private.csv` 只留在自己電腦或密碼管理員，不上傳 GitHub、不貼進群組 |

## 10. 程式碼慣例

- 所有 PHP 檔案 `declare(strict_types=1);`，遵循 PSR-12，PSR-4 命名空間 `App\`。
- Controller 保持精簡（約 10 行以內的方法），**SQL 只能出現在 Repository**。
- 所有 SQL 使用具名參數（`:name`）；排序欄位等動態片段只能來自白名單陣列。
- Response 一律經過 Serializer，不直接把資料庫一列回傳。
- JSON 欄位名稱與資料表欄位一致（`snake_case`）；時間統一輸出 ISO 8601。
- 資料庫結構變更一律新增 `database/migrations/NNN_description.sql`，不直接手改資料庫；`schema.sql` 同步更新到最新。
- Commit 依功能切分；每個 PR／合併前需通過測試。
- 前端 `api.js` 集中處理：加上 CSRF 標頭、解析錯誤信封、`401` 導向登入；頁面腳本不直接呼叫 `fetch`。
