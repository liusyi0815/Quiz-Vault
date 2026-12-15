const { chromium } = require('playwright'); const { sql, client, mkUser, cleanup } = require('./h.cjs');
(async () => {
let ok = 0, fail = 0; const t = (n, c) => { console.log(c ? '  ✔' : '  ✘', n); c ? ok++ : fail++; };
cleanup();
const T = mkUser('teacher', 'ct'), S = mkUser('student', 'cs'), S2 = mkUser('student', 'cs2');
const tc = client(); await tc.login(T.email, T.pw);
const course = (await tc.call('POST', '/courses', { name: '[smoke] 課程設定課' })).json.data.course_id;
const c1 = (await tc.call('POST', `/courses/${course}/chapters`, { name: '第一章' })).json.data.chapter_id;
const c2 = (await tc.call('POST', `/courses/${course}/chapters`, { name: '第二章' })).json.data.chapter_id;
await tc.call('POST', '/questions', { chapter_id: c1, type: 'short', content: 'x', difficulty: 1, options: [] });
for (const s of [S, S2]) { const c = client(); await c.login(s.email, s.pw); await c.call('POST', `/courses/${course}/enrollment`); }

const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const dialogs = async (yes = true) => { await p.waitForSelector('.sys-confirm'); await p.click(yes ? '.sys-confirm .btn-confirm' : '.sys-confirm .btn-cancel'); };
const toastHas = (txt) => p.waitForFunction((x) => document.querySelector('.app-toast')?.textContent.includes(x), txt, { timeout: 6000 }).then(() => true, () => false);
await p.goto('http://127.0.0.1:5173/'); await p.waitForSelector('.ufo-card'); await p.waitForTimeout(400);
await p.click('.ufo-card[data-role=teacher]'); await p.waitForSelector('#authLayerForm');
await p.fill('#loginAccount', T.email); await p.fill('#loginPassword', T.pw); await p.click('#authLayerForm .auth-submit-btn');
await p.waitForFunction(() => window.__app?.teacherScene?.planets?.length >= 1, null, { timeout: 12000 }); await p.waitForTimeout(800);
await p.evaluate(() => { const s = window.__app.teacherScene; s.openExamEditor(s.planets[0].name); });
await p.click('#courseSettingsBtn'); await p.waitForSelector('#cmModal.active .cm-ch');
t('顯示 2 個章節與 2 位修課學生', await p.locator('.cm-ch').count() === 2 && (await p.textContent('#cmBody')).includes('共 2 人'));

console.log('── 章節 ──');
await p.locator('.cm-ch').nth(1).locator('.cm-name').fill('第二章：JOIN'); await p.locator('.cm-ch').nth(1).locator('[data-rename]').click();
await p.waitForFunction(() => document.querySelectorAll('.cm-ch .cm-name')[1]?.value === '第二章：JOIN');
t('改名寫進資料庫', sql(`SELECT name FROM chapters WHERE chapter_id=${c2}`) === '第二章：JOIN');
await p.locator('.cm-ch').nth(1).locator('[data-up]').click();
await p.waitForFunction(() => document.querySelectorAll('.cm-ch .cm-name')[0]?.value === '第二章：JOIN');
t('往上移：順序改變並寫進資料庫', sql(`SELECT GROUP_CONCAT(chapter_id ORDER BY sort_order) FROM chapters WHERE course_id=${course}`) === `${c2},${c1}`);
await p.locator(`[data-delch="${c1}"]`).click();
t('有題目的章節不能刪，並說明原因', await toastHas('還有 1 題') && sql(`SELECT COUNT(*) FROM chapters WHERE chapter_id=${c1}`) === '1');
await p.fill('#cmNewCh', '第三章'); await p.click('#cmAddCh'); await p.waitForFunction(() => document.querySelectorAll('.cm-ch').length === 3);
t('新增章節', sql(`SELECT COUNT(*) FROM chapters WHERE course_id=${course} AND name='第三章'`) === '1');
const c3 = sql(`SELECT chapter_id FROM chapters WHERE course_id=${course} AND name='第三章'`);
await p.locator(`[data-delch="${c3}"]`).click(); await dialogs(true); await p.waitForFunction(() => document.querySelectorAll('.cm-ch').length === 2);
t('刪除空章節', sql(`SELECT COUNT(*) FROM chapters WHERE chapter_id=${c3}`) === '0');

console.log('── 修課學生 ──');
await p.locator(`[data-rmst="${S.id}"]`).click(); await dialogs(false); await p.waitForTimeout(300);
t('取消 → 還在課程裡', sql(`SELECT COUNT(*) FROM course_enrollments WHERE course_id=${course} AND user_id=${S.id}`) === '1');
await p.locator(`[data-rmst="${S.id}"]`).click(); await dialogs(true); await p.waitForFunction(() => document.getElementById('cmBody').textContent.includes('共 1 人'));
t('移出課程：修課紀錄刪除、帳號還在', sql(`SELECT COUNT(*) FROM course_enrollments WHERE course_id=${course} AND user_id=${S.id}`) === '0' && sql(`SELECT COUNT(*) FROM users WHERE user_id=${S.id}`) === '1');

console.log('── 課程資料 ──');
await p.fill('#cmInfo [name=description]', '期末專題用的示範課程'); await p.click('#cmInfoSave'); await toastHas('課程資料已儲存');
t('說明寫進資料庫', sql(`SELECT description FROM courses WHERE course_id=${course}`) === '期末專題用的示範課程');
await p.fill('#cmInfo [name=name]', '[smoke] 改名後的課'); await p.click('#cmInfoSave'); await toastHas('星球名稱會更新');
t('改名寫進資料庫', sql(`SELECT name FROM courses WHERE course_id=${course}`) === '[smoke] 改名後的課');
await p.click('#cmClose');
await p.waitForFunction(() => window.__app?.teacherScene?.planets?.[0]?.name === '[smoke] 改名後的課', null, { timeout: 12000 }).catch(() => {});
t('關閉後重新載入，星球顯示新名稱', await p.evaluate(() => window.__app?.teacherScene?.planets?.[0]?.name) === '[smoke] 改名後的課');
t('沒有 JS 錯誤', errs.length === 0 || (console.log(errs), false));
console.log(`結果：通過 ${ok}，失敗 ${fail}`); await b.close(); cleanup(); process.exit(fail ? 1 : 0);
})();
