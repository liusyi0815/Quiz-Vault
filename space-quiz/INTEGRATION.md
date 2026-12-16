# 前端與後端的串接說明

這個前端（Three.js 星球介面）已接上 `quiz-system` 後端。畫面與動畫維持原樣，只把假資料換成真的 API。

## 怎麼跑（開發）

開兩個終端機：

```powershell
# 1) 後端（在 quiz-system 資料夾）
C:\xampp\php\php.exe -S localhost:8000 -t public public\router.php

# 2) 前端（在 space-quiz 資料夾）
npm install
npm run dev
```

然後開 **http://localhost:5173**（不是 8000）。管理員後台在 **http://localhost:5173/admin**。

`vite.config.js` 把 `/api` 轉給後端，所以瀏覽器看到的前後端是同一個網站：
登入的 cookie 與防偽 token（CSRF）都不需要額外設定，也不需要 CORS。
後端不在 8000 時：`$env:VITE_BACKEND="http://localhost:8080"; npm run dev`。

## 怎麼上線

```powershell
npm run build          # 產生 dist/
```

把 `dist/` 裡面的**全部內容**（index.html、assets/、planet*.jpg …）複製到後端的 `public/` 資料夾，
和原本的 `public/api/` 放在一起。這樣前端與 API 在同一個網址底下，不需要任何額外設定。
正式環境請用 HTTPS，後端 `.env` 設 `APP_ENV=production`、`APP_DEBUG=false`。

## 畫面與 API 的對應

| 畫面 | 使用的 API |
| --- | --- |
| 選身分 → 登入／註冊（學生）、教師申請 | `POST /auth/login`、`POST /auth/register`、`POST /auth/register-teacher`、`GET /me` |
| 老師星空場景：課程星球、創建課程 | `GET /courses?mine=1`、`POST /courses` |
| 老師：考試列表（鉛筆） | `GET /exams?course_id=`、`POST /exams`（草稿）、`POST /exams/{id}/publish`、`/close`、`DELETE /exams/{id}`（僅草稿） |
| 老師：編輯題目 | `GET /courses/{id}/chapters`、`POST /courses/{id}/chapters`、`GET/POST /questions`、`GET /exams/{id}`、`PUT /exams/{id}/questions` |
| 老師：CSV 匯入題目 | `POST /questions/import`（先 `?dry_run=1` 預覽，再正式匯入；**後端要換成新版**） |
| 老師：考試結果（書本）、班級均分 | `GET /exams/{id}/attempts`、`GET /exams/{id}/stats` |
| 被要求先改密碼 | `PUT /me/password` |
| 星球（一門課一顆） | `GET /courses?mine=1` |
| HUD（可考測驗、平均分數、等級） | 等級來自 `GET /courses?mine=1`（後端回傳）；可考數與平均分由 `GET /exams` 的作答摘要算出 |
| 左上角「加入課程」 | `GET /courses?q=`、`POST /courses/{id}/enrollment` |
| 小人（個人檔案） | `PATCH /me`、`PUT /me/password`、`POST /auth/logout` |
| 鉛筆（考試清單） | `GET /exams?course_id=` |
| 作答、倒數、暫存、交卷 | `POST /exams/{id}/attempts`、`GET /attempts/{id}`、`PUT /attempts/{id}/answers/{qid}`、`POST /attempts/{id}/submit` |
| 書本（成績與解析） | `GET /me/attempts`、`GET /attempts/{id}/result`、`GET /me/wrong-questions` |

## 和原本假資料不同的地方（請確認）

1. **「課程代碼」改成搜尋課程名稱**：後端是用課程 ID 加入，沒有「代碼」這個欄位。
2. **「學號」欄位改成 Email**：後端沒有學號，Email 是登入帳號。
3. **「等級」由後端計算並儲存**：每門課累積經驗值 `course_enrollments.xp`，等級由 `App\Services\LevelService` 推導，成績確定時（交卷、逾時結算、人工評分）自動重算；學生課程列表與老師修課名單都會回傳等級與進度。前端只負責顯示。
4. **登入流程是「選身分 → 登入」**：選學生或老師後登入；帳號身分和所選不同會被擋下並提示「重新選擇身分」；管理員請走 `/admin`。
   已有登入狀態時（重新整理）會直接進入對應的場景。老師申請送出後要等管理員審核；被退回時，登入會看到退回原因。
   設計稿的「學號」「邀請碼」後端沒有對應欄位，已拿掉；老師的「任教學校」會寫進申請說明。審核結果不會寄 Email，請用同組帳號登入查看。
   老師場景：課程、考卷、題目都是真的資料。鉛筆 → 新增考卷（草稿）→「編輯題目」可新增單選／多選／是非／簡答題（可順便新增章節）、從題庫挑題、設定配分；儲存後即可「發佈」。也可以用 CSV 一次匯入很多題（視窗裡有範本可下載）。
5. **作答**：支援單選、多選、是非、簡答；每換一題就存到後端；倒數以伺服器回傳的剩餘時間為準；時間到自動交卷。
   「先離開」不會暫停計時，之後可以從考試清單「繼續作答」。
6. **逐題解析在考卷結束後才開放**（後端規則，前端會說明原因）。

## 檔案

- `src/api.js`：所有 API 呼叫、CSRF、錯誤處理（要改端點只改這裡）
- `src/auth/AuthTransition.js`（選身分轉場）、`AuthModal.js`（登入／註冊視窗，已接 API）、`src/scenes/TeacherScene.js`（老師場景，已接 API）、`src/ui/ExamQuestionEditor.js`（出題視窗）、`src/ui/csvImport.js`（CSV 解析與範本）
- `src/ui/AuthUI.js`（只負責「被要求先改密碼」）、`JoinModal.js`、`ProfileModal.js`、`ExamFlow.js`：新增的畫面
- `src/ui.css`：新增畫面的樣式
- `src/scenes/MainScene.js`：原本的場景；假資料與舊的測驗視窗已移除，改呼叫上面的模組
- `src/main.js`：加入登入流程；輸入文字時方向鍵不再切換星球

## 管理員後台（M6）

網址 `/admin`（`admin.html`，獨立於 3D 介面，不載入 three.js）。只有管理員能進入；學生或老師登入會被登出並提示。

| 畫面 | 使用的 API |
| --- | --- |
| 總覽 | `GET /admin/stats/overview`、`GET /admin/stats/daily-attempts` |
| 老師審核 | `GET /admin/teacher-applications`、`POST .../approve`、`POST .../reject`、`GET /admin/teacher-reviews` |
| 使用者 | `GET/POST /admin/users`、`PATCH /admin/users/{id}`、`POST /admin/users/{id}/reset-password` |
| 操作紀錄 | `GET /admin/audit-logs` |

- 開發：`npm run dev` 後開 `http://localhost:5173/admin`（`vite.config.js` 把 `/admin` 對應到 `admin.html`）。
- 上線：`npm run build` 會同時產生 `index.html` 與 `admin.html`，一起複製到後端 `public/`。
  用 `php -S`：`public/router.php` 已處理 `/admin`；用 Apache：`public/.htaccess` 已處理。沒設定也可以直接開 `/admin.html`。
- 檔案：`src/admin/`（`main.js` 登入與版面、`dashboard.js`、`reviews.js`、`users.js`、`audit.js`、`labels.js` 代碼轉中文、`ui.js` 對話框與分頁、`admin.css`）。
- 第一次使用前，資料庫要先升級：舊資料庫執行 `database/migrations/002_m6_admin.sql`，或重新匯入 `schema.sql`。

### 管理員後台畫面（依設計稿）
側邊欄：總覽、老師審核、帳號管理、操作紀錄；設計稿中尚無後端的「題庫管理、學校與班級、公告、系統設定」顯示為「未開放」（不可點）。
進入方式：啟動後端與 `npm.cmd run dev` 後開 http://localhost:5173/admin ，用管理員帳號登入（正式環境為 `/admin`）。
