const { chromium } = require('playwright'); const { sql, client, mkUser, cleanup } = require('./h.cjs');
(async () => {
let ok = 0, fail = 0; const t = (n, c) => { console.log(c ? '  ✔' : '  ✘', n); c ? ok++ : fail++; };
cleanup(); sql("DELETE FROM tags WHERE name LIKE 'smoke%'");
const T = mkUser('teacher', 'rt');
const tc = client(); await tc.login(T.email, T.pw);
const course = (await tc.call('POST', '/courses', { name: '[smoke] 抽題課' })).json.data.course_id;
const cA = (await tc.call('POST', `/courses/${course}/chapters`, { name: '章A' })).json.data.chapter_id;
const cB = (await tc.call('POST', `/courses/${course}/chapters`, { name: '章B' })).json.data.chapter_id;
const mk = async (ch, d, content, tags = []) => (await tc.call('POST', '/questions', { chapter_id: ch, type: 'short', content, difficulty: d, options: [], tags })).json.data.question_id;
const q0 = await mk(cA, 1, '已在考卷');
for (let i = 0; i < 3; i++) await mk(cA, 1, 'A易' + i, ['smokeSQL']);
for (let i = 0; i < 2; i++) await mk(cB, 2, 'B中' + i);
const exam = (await tc.call('POST', '/exams', { course_id: course, title: '[smoke] 抽題卷', duration_min: 20 })).json.data.exam_id;
await tc.call('PUT', `/exams/${exam}/questions`, { questions: [{ question_id: q0, score: 10, sort_order: 1 }] });
const n = () => Number(sql(`SELECT COUNT(*) FROM exam_questions WHERE exam_id=${exam}`));

const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
const errs = []; p.on('pageerror', (e) => errs.push(e.message));
await p.goto('http://127.0.0.1:5173/'); await p.waitForSelector('.ufo-card'); await p.waitForTimeout(400);
await p.click('.ufo-card[data-role=teacher]'); await p.waitForSelector('#authLayerForm');
await p.fill('#loginAccount', T.email); await p.fill('#loginPassword', T.pw); await p.click('#authLayerForm .auth-submit-btn');
await p.waitForFunction(() => window.__app?.teacherScene?.planets?.length >= 1, null, { timeout: 12000 }); await p.waitForTimeout(800);
await p.evaluate(() => { const s = window.__app.teacherScene; s.openExamEditor(s.planets[0].name); });
await p.locator('.exam-item-card', { hasText: '抽題卷' }).locator('[data-act=edit]').click(); await p.waitForSelector('#qeModal.active #qeRandom');
await p.click('#qeRandom summary');
t('標籤欄有既有標籤的建議', await p.locator('#qeTagList option[value="smokeSQL"]').count() === 1);

await p.fill('#qeR1', '2'); await p.fill('#qeR2', '1'); await p.fill('#qeRScore', '5'); await p.click('#qeRandomGo');
await p.waitForFunction(() => document.querySelector('.app-toast')?.textContent.includes('抽到'), null, { timeout: 8000 });
t('依難度抽 2+1 題：考卷變成 4 題，原本那題還在', n() === 4 && sql(`SELECT COUNT(*) FROM exam_questions WHERE exam_id=${exam} AND question_id=${q0}`) === '1');
t('抽到的題目每題 5 分', sql(`SELECT COUNT(*) FROM exam_questions WHERE exam_id=${exam} AND score=5`) === '3');
t('畫面上的考卷清單也是 4 題', (await p.textContent('.qe-sec >> nth=0')).includes('共 4 題'));
t('抽題區塊保持展開', await p.evaluate(() => document.getElementById('qeRandom').open));

await p.fill('#qeR1', '0'); await p.fill('#qeR2', '0'); await p.fill('#qeR3', '1'); await p.click('#qeRandomGo');
await p.waitForFunction(() => document.getElementById('qeRErr').textContent.length > 0, null, { timeout: 6000 });
t('困難題不夠 → 說明缺多少、整批不寫入', (await p.textContent('#qeRErr')).includes('困難題要 1 題，只有 0 題') && n() === 4);

await p.check(`.qe-rch[value="${cB}"]`); await p.check('input[name=qeRMode][value=count]'); await p.fill('#qeRCount', '2'); await p.click('#qeRandomGo');
await p.waitForFunction(() => document.getElementById('qeRErr').textContent.length > 0, null, { timeout: 6000 });
t('只抽章 B 要 2 題（只剩 1 題）→ 題數不足', (await p.textContent('#qeRErr')).includes('要 2 題，只有 1 題') && n() === 4);
await p.uncheck(`.qe-rch[value="${cB}"]`); await p.fill('#qeRTags', 'smokeSQL'); await p.fill('#qeRCount', '1'); await p.click('#qeRandomGo');
await p.waitForFunction(() => document.querySelector('.app-toast')?.textContent.includes('現在共 5 題'), null, { timeout: 8000 }).catch(() => {});
t('用標籤篩選抽 1 題 → 5 題', n() === 5);
await p.click('#qeClose');

console.log('── 管理員：標籤頁 ──');
const A = mkUser('admin', 'ra');
const pa = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
pa.on('pageerror', (e) => errs.push(e.message));
await pa.goto('http://127.0.0.1:5173/admin'); await pa.fill('input[name=email]', A.email); await pa.fill('input[name=password]', A.pw); await pa.click('#aLogin button');
await pa.waitForSelector('.a-stats'); await pa.click('#aNav a[data-view=tags]'); await pa.waitForSelector('#aTagQ');
await pa.fill('#aTagQ', 'smoke'); await pa.waitForFunction(() => document.querySelector('#aTags table')?.textContent.includes('smokeSQL'), null, { timeout: 6000 });
t('看得到老師出題用的標籤與題數（3 題）', (await pa.locator('#aTags tr', { hasText: 'smokeSQL' }).textContent()).includes('3'));
await pa.fill('#aTagName', 'smoke新標籤'); await pa.click('#aTagNew button[type=submit]'); await pa.waitForTimeout(800);
t('新增標籤', sql("SELECT COUNT(*) FROM tags WHERE name='smoke新標籤'") === '1');
await pa.fill('#aTagName', 'SMOKE新標籤'); await pa.click('#aTagNew button[type=submit]'); await pa.waitForTimeout(800);
t('大小寫不同也算重複，並說明', (await pa.textContent('#aTagErr')).includes('已經有了'));
await pa.locator('#aTags tr', { hasText: 'smokeSQL' }).locator('[data-del]').click(); await pa.waitForSelector('dialog.a-dialog');
t('刪除前提醒用在 3 題', (await pa.textContent('dialog.a-dialog')).includes('用在 3 題'));
await pa.click('dialog.a-dialog [data-act=yes]'); await pa.waitForTimeout(1000);
t('刪除後題目還在、標籤關聯移除', sql("SELECT COUNT(*) FROM tags WHERE name='smokeSQL'") === '0' && sql(`SELECT COUNT(*) FROM questions WHERE content LIKE 'A易%'`) === '3');
t('操作紀錄寫入 tag.delete', sql(`SELECT COUNT(*) FROM audit_logs WHERE action='tag.delete' AND actor_id=${A.id}`) === '1');
t('沒有 JS 錯誤', errs.length === 0 || (console.log(errs), false));
console.log(`結果：通過 ${ok}，失敗 ${fail}`); await b.close(); cleanup(); sql("DELETE FROM tags WHERE name LIKE 'smoke%'"); process.exit(fail ? 1 : 0);
})();
