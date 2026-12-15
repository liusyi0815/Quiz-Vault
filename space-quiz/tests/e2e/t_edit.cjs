const { chromium } = require('playwright'); const { sql, client, mkUser, cleanup } = require('./h.cjs');
(async () => {
let ok = 0, fail = 0; const t = (n, c) => { console.log(c ? '  ✔' : '  ✘', n); c ? ok++ : fail++; };
cleanup();
const T = mkUser('teacher', 'et'), S = mkUser('student', 'es');
const tc = client(); await tc.login(T.email, T.pw);
const course = (await tc.call('POST', '/courses', { name: '[smoke] 編修課' })).json.data.course_id;
const ch = (await tc.call('POST', `/courses/${course}/chapters`, { name: '章1' })).json.data.chapter_id;
const mkQ = async (content) => (await tc.call('POST', '/questions', { chapter_id: ch, type: 'single', content, difficulty: 1, options: [{ content: 'A對', is_correct: true }, { content: 'B錯', is_correct: false }] })).json.data.question_id;
const q1 = await mkQ('未使用的題目'), q2 = await mkQ('已被作答的題目'), q3 = await mkQ('要停用的題目'), q4 = await mkQ('沒人考卷的題目');
const mkE = async (title, qs) => { const id = (await tc.call('POST', '/exams', { course_id: course, title, duration_min: 20, pass_score: 5 })).json.data.exam_id; await tc.call('PUT', `/exams/${id}/questions`, { questions: qs.map((q, i) => ({ question_id: q, score: 10, sort_order: i + 1 })) }); return id; };
const e1 = await mkE('[smoke] 草稿卷', [q1]), e2 = await mkE('[smoke] 已作答卷', [q2]), e3 = await mkE('[smoke] 沒人考卷', [q4]);
await tc.call('POST', `/exams/${e2}/publish`); await tc.call('POST', `/exams/${e3}/publish`);
const sc = client(); await sc.login(S.email, S.pw); await sc.call('POST', `/courses/${course}/enrollment`);
const _r = await sc.call('POST', `/exams/${e2}/attempts`); if (!_r.json?.data) console.log('START', _r.status, JSON.stringify(_r.json)); const at = _r.json.data; await sc.call('POST', `/attempts/${at.attempt_id}/submit`);

const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
const dialogs = async (ok = true) => { await p.waitForSelector('.sys-confirm'); await p.click(ok ? '.sys-confirm .btn-confirm' : '.sys-confirm .btn-cancel'); };
await p.goto('http://127.0.0.1:5173/'); await p.waitForSelector('.ufo-card'); await p.waitForTimeout(400);
await p.click('.ufo-card[data-role=teacher]'); await p.waitForSelector('#authLayerForm');
await p.fill('#loginAccount', T.email); await p.fill('#loginPassword', T.pw); await p.click('#authLayerForm .auth-submit-btn');
await p.waitForFunction(() => window.__app?.teacherScene?.planets?.length >= 1, null, { timeout: 12000 }); await p.waitForTimeout(800);
await p.evaluate(() => { const s = window.__app.teacherScene; s.openExamEditor(s.planets[0].name); });
const card = (title) => p.locator('.exam-item-card', { hasText: title });
t('已發佈的考卷有「設定」「撤回」「關閉」', await card('沒人考卷').locator('[data-act=settings]').count() === 1 && await card('沒人考卷').locator('[data-act=unpublish]').count() === 1);

console.log('── 修改題目 ──');
await card('草稿卷').locator('[data-act=edit]').click(); await p.waitForSelector('#qeModal.active [data-edit]');
await p.locator(`.qe-sec >> nth=0`).locator(`[data-edit="${q1}"]`).click();
await p.waitForFunction(() => document.getElementById('qeContent')?.value === '未使用的題目');
t('表單帶入原本的題目與選項', (await p.inputValue('.qe-optText >> nth=0')) === 'A對' && await p.textContent('#qeFormTitle') === '② 修改題目');
await p.fill('#qeContent', '改過的題目'); await p.fill('.qe-optText >> nth=1', 'B改'); await p.fill('#qeTags', 'SQL, JOIN');
await p.click('#qeAdd'); await p.waitForFunction(() => document.getElementById('qeFormTitle')?.textContent === '② 新增題目', null, { timeout: 6000 });
t('資料庫：題目內容與選項已更新', sql(`SELECT content FROM questions WHERE question_id=${q1}`) === '改過的題目' && sql(`SELECT GROUP_CONCAT(content ORDER BY sort_order) FROM question_options WHERE question_id=${q1}`) === 'A對,B改');
t('資料庫：標籤已加上', sql(`SELECT GROUP_CONCAT(t.name ORDER BY t.name) FROM question_tags qt JOIN tags t ON t.tag_id=qt.tag_id WHERE qt.question_id=${q1}`) === 'JOIN,SQL');
t('考卷題目清單同步顯示新內容', (await p.textContent('.qe-sec >> nth=0')).includes('改過的題目'));

console.log('── 已被作答的題目 ──');
await p.locator(`[data-edit="${q2}"]`).click(); await p.waitForSelector('.qe-note-warn');
t('顯示「不能改題目內容」的說明，且內容欄停用', await p.isDisabled('#qeContent') && await p.isDisabled('#qeType'));
await p.selectOption('#qeDiff', '3'); await p.fill('#qeExplain', '補上解析'); await p.click('#qeAdd');
await p.waitForFunction(() => !document.querySelector('.qe-note-warn'), null, { timeout: 6000 });
t('資料庫：難度與解析改了、題目內容沒變', sql(`SELECT CONCAT(difficulty,'|',explanation,'|',content) FROM questions WHERE question_id=${q2}`) === '3|補上解析|已被作答的題目');

console.log('── 停用題目 ──');
await p.locator(`[data-off="${q3}"]`).click(); await dialogs(false); await p.waitForTimeout(300);
t('取消 → 仍是啟用', sql(`SELECT is_active FROM questions WHERE question_id=${q3}`) === '1');
await p.locator(`[data-off="${q3}"]`).click(); await dialogs(true); await p.waitForTimeout(800);
t('確認 → 停用，題庫清單不再出現', sql(`SELECT is_active FROM questions WHERE question_id=${q3}`) === '0' && await p.locator(`[data-pick="${q3}"]`).count() === 0);
await p.click('#qeClose'); await p.waitForTimeout(300);

console.log('── 考卷設定 ──');
await card('草稿卷').locator('[data-act=settings]').click(); await p.waitForFunction(() => document.querySelector('#esForm [name=title]').value === '[smoke] 草稿卷');
t('草稿：所有欄位可改', !(await p.isDisabled('#esForm [name=duration_min]')));
await p.fill('#esForm [name=duration_min]', '45'); await p.fill('#esForm [name=pass_score]', '50'); await p.fill('#esForm [name=max_attempts]', '3');
await p.fill('#esForm [name=end_time]', '2030-01-31T18:00'); await p.click('#esSave'); await p.waitForTimeout(1200);
console.log('E1', sql(`SELECT CONCAT(duration_min,'|',pass_score+0,'|',max_attempts,'|',IFNULL(end_time,'null')) FROM exams WHERE exam_id=${e1}`)); t('資料庫：限時、及格、次數、結束時間都更新', sql(`SELECT CONCAT(duration_min,'|',pass_score+0,'|',max_attempts,'|',end_time) FROM exams WHERE exam_id=${e1}`) === '45|50.00|3|2030-01-31 18:00:00');
t('考卷列表顯示新的限時', (await card('草稿卷').textContent()).includes('45 分鐘'));
await card('已作答卷').locator('[data-act=settings]').click(); await p.waitForFunction(() => document.querySelector('#esForm [name=title]').value === '[smoke] 已作答卷');
t('已發佈：限時欄位鎖住、結束時間可改', await p.isDisabled('#esForm [name=duration_min]') && !(await p.isDisabled('#esForm [name=end_time]')));
await p.fill('#esForm [name=title]', '[smoke] 已作答卷（改名）'); await p.click('#esSave'); await p.waitForTimeout(1200);
t('資料庫：已發佈考卷改標題成功', sql(`SELECT title FROM exams WHERE exam_id=${e2}`) === '[smoke] 已作答卷（改名）');

console.log('── 撤回 ──');
await card('沒人考卷').locator('[data-act=unpublish]').click(); await dialogs(true); await p.waitForTimeout(1000);
t('沒人作答的考卷撤回成草稿', sql(`SELECT status FROM exams WHERE exam_id=${e3}`) === 'draft' && (await card('沒人考卷').textContent()).includes('草稿'));
await card('改名').locator('[data-act=unpublish]').click(); await dialogs(true); await p.waitForFunction(() => document.querySelector('.app-toast')?.textContent.includes('已經有學生'), null, { timeout: 6000 }).catch(() => {});
console.log('TOAST', await p.textContent('.app-toast'), sql(`SELECT status FROM exams WHERE exam_id=${e2}`)); t('有人作答的考卷不能撤回，並說明原因', (await p.textContent('.app-toast')).includes('已經有學生作答過') && sql(`SELECT status FROM exams WHERE exam_id=${e2}`) === 'published');
t('沒有 JS 錯誤', errs.length === 0 || (console.log(errs), false));
console.log(`結果：通過 ${ok}，失敗 ${fail}`); await b.close(); cleanup(); process.exit(fail ? 1 : 0);
})();
