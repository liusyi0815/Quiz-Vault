# 瀏覽器 E2E 測試（老師與學生的操作畫面）

每支測試都會自己建立 `smoke+…@example.test` 帳號與 `[smoke]` 課程，結束時清掉。**只能對開發用的資料庫跑。**

| 檔案 | 測什麼 |
| --- | --- |
| `t_grade.cjs` | 簡答題評分（F-13） |
| `t_edit.cjs` | 修改題目、停用題目、考卷設定、撤回（F-06、F-08、F-10） |
| `t_course.cjs` | 課程資料、章節管理、修課名單（F-03、F-05、F-04） |
| `t_random.cjs` | 隨機抽題、管理員標籤頁（F-09、F-07） |
| `t_stats.cjs` | 題目與章節分析、章節掌握度、收藏（F-15、F-16） |

需要：後端在 `127.0.0.1:8000`、前端 `npm run dev` 在 `127.0.0.1:5173`、命令列有 `mysql` 與 `php`（XAMPP 的 root 預設沒有密碼），以及 Playwright：

```bash
npm install -D playwright
npx playwright install chromium
node tests/e2e/t_grade.cjs
```
