const { chromium } = require('playwright'); const { sql, client, mkUser, cleanup } = require('./h.cjs');
(async () => {
let ok = 0, fail = 0; const t = (n, c) => { console.log(c ? '  ✔' : '  ✘', n); c ? ok++ : fail++; };
cleanup();
const T = mkUser('teacher', 'st'), S1 = mkUser('student', 'ss1'), S2 = mkUser('student', 'ss2');
const tc = client(); await tc.login(T.email, T.pw);
const course = (await tc.call('POST', '/courses', { name: '[smoke] 統計課' })).json.data.course_id;
const c1 = (await tc.call('POST', `/courses/${course}/chapters`, { name: '弱的章' })).json.data.chapter_id;
const c2 = (await tc.call('POST', `/courses/${course}/chapters`, { name: '強的章' })).json.data.chapter_id;
const mk = async (ch, content) => (await tc.call('POST', '/questions', { chapter_id: ch, type: 'single', content, difficulty: 1, explanation: content + '的解析', options: [{ content: '對的', is_correct: true }, { content: '錯的', is_correct: false }] })).json.data.question_id;
const q1 = await mk(c1, '難題'), q2 = await mk(c2, '簡單題');
const exam = (await tc.call('POST', '/exams', { course_id: course, title: '[smoke] 統計卷', duration_min: 20, pass_score: 5 })).json.data.exam_id;
await tc.call('PUT', `/exams/${exam}/questions`, { questions: [{ question_id: q1, score: 5, sort_order: 1 }, { question_id: q2, score: 5, sort_order: 2 }] });
await tc.call('POST', `/exams/${exam}/publish`);
for (const [s, right1] of [[S1, true], [S2, false]]) {
  const c = client(); await c.login(s.email, s.pw); await c.call('POST', `/courses/${course}/enrollment`);
  const a = (await c.call('POST', `/exams/${exam}/attempts`)).json.data;
  const pick = (qid, right) => a.questions.find((q) => q.question_id === qid).options.find((o) => o.content === (right ? '對的' : '錯的')).option_id;
  await c.call('PUT', `/attempts/${a.attempt_id}/answers/${q1}`, { option_ids: [pick(q1, right1)] });
  await c.call('PUT', `/attempts/${a.attempt_id}/answers/${q2}`, { option_ids: [pick(q2, true)] });
  await c.call('POST', `/attempts/${a.attempt_id}/submit`);
}
await tc.call('POST', `/exams/${exam}/close`);

const b = await chromium.launch(); const errs = [];
const login = async (role, u) => {
  const p = await (await b.newContext({ viewport: { width: 1280, height: 900 } })).newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto('http://127.0.0.1:5173/'); await p.waitForSelector('.ufo-card'); await p.waitForTimeout(400);
  await p.click(`.ufo-card[data-role=${role}]`); await p.waitForSelector('#authLayerForm');
  await p.fill('#loginAccount', u.email); await p.fill('#loginPassword', u.pw); await p.click('#authLayerForm .auth-submit-btn');
  return p;
};
console.log('── 老師：題目與章節分析 ──');
const p = await login('teacher', T);
await p.waitForFunction(() => window.__app?.teacherScene?.planets?.length >= 1, null, { timeout: 12000 }); await p.waitForTimeout(800);
await p.evaluate(async () => { const s = window.__app.teacherScene; await s.openExamResultsList(s.planets[0].name); });
await p.click('#openCourseStatsBtn'); await p.waitForSelector('#csModal.active .cs-q');
const chNames = await p.locator('.qe-sec >> nth=0').locator('.cs-name').allTextContents();
t('章節弱點：弱的章（50%）排在強的章前面', chNames[0] === '弱的章' && chNames[1] === '強的章' && (await p.textContent('.qe-sec >> nth=0')).includes('50%'));
t('各題答對率：難題（50%）在最上面', (await p.locator('.cs-q').first().textContent()).includes('難題') && (await p.locator('.cs-q').first().textContent()).includes('50%'));
await p.selectOption('#csExam', String(exam)); await p.waitForTimeout(800);
t('可以只看某份考卷', await p.locator('.cs-q').count() === 2);
await p.screenshot({ path: '/home/claude/shots/course_stats.png' });

console.log('── 學生：章節掌握度與收藏 ──');
const ps = await login('student', S2);
await ps.waitForFunction(() => window.__app?.mainScene?.user, null, { timeout: 12000 }); await ps.waitForTimeout(800);
await ps.evaluate(async (cid) => { const m = window.__app.mainScene; await m.examFlow.openResults({ course_id: cid, name: '[smoke] 統計課' }); }, course);
await ps.waitForSelector('#resultModal.active .rs-ch');
t('章節掌握度：弱的章 0%、強的章 100%，弱的在前', (await ps.locator('.rs-ch').first().textContent()).includes('弱的章') && (await ps.locator('.rs-ch').first().textContent()).includes('0%'));
t('錯題本的題目有「收藏這題」', await ps.locator('.rs-wrong [data-bm]').count() === 1);
await ps.click('.rs-wrong [data-bm]'); await ps.waitForFunction(() => document.querySelector('.rs-wrong [data-bm]')?.textContent.includes('已收藏'), null, { timeout: 6000 });
t('收藏後資料庫有紀錄，「我的收藏」出現這題', sql(`SELECT COUNT(*) FROM bookmarks WHERE user_id=${S2.id} AND question_id=${q1}`) === '1' && (await ps.textContent('.rs-bm')).includes('難題'));
t('收藏區顯示正確答案與解析', (await ps.textContent('.rs-bm')).includes('正確答案：對的') && (await ps.textContent('.rs-bm')).includes('難題的解析'));
await ps.fill(`[data-bm-note="${q1}"]`, '要記得看清楚題目'); await ps.click(`[data-bm-save="${q1}"]`); await ps.waitForTimeout(800);
t('筆記寫進資料庫', sql(`SELECT note FROM bookmarks WHERE user_id=${S2.id} AND question_id=${q1}`) === '要記得看清楚題目');
await ps.click('.rs-row.clickable'); await ps.waitForSelector('.rs-answer [data-bm]');
t('逐題解析也能收藏，已收藏的顯示 ★', (await ps.locator('.rs-answer [data-bm]').first().textContent()).includes('已收藏') && await ps.locator('.rs-answer [data-bm]').count() === 2);
await ps.locator('.rs-answer [data-bm]').nth(1).click(); await ps.waitForFunction(() => document.querySelectorAll('.rs-answer .rs-bm-btn.on').length === 2, null, { timeout: 6000 });
t('在逐題解析收藏第 2 題', sql(`SELECT COUNT(*) FROM bookmarks WHERE user_id=${S2.id}`) === '2');
await ps.click('[data-back-list]'); await ps.waitForSelector('.rs-bm');
await ps.locator(`.rs-bm[data-bm-item="${q1}"] [data-bm]`).click(); await ps.waitForFunction((q) => !document.querySelector(`.rs-bm[data-bm-item="${q}"]`), q1, { timeout: 6000 });
t('取消收藏', sql(`SELECT COUNT(*) FROM bookmarks WHERE user_id=${S2.id} AND question_id=${q1}`) === '0');
await ps.screenshot({ path: '/home/claude/shots/student_bm.png', fullPage: false });
t('沒有 JS 錯誤', errs.length === 0 || (console.log(errs), false));
console.log(`結果：通過 ${ok}，失敗 ${fail}`); await b.close(); sql(`DELETE FROM bookmarks WHERE user_id IN (${S1.id},${S2.id})`); cleanup(); process.exit(fail ? 1 : 0);
})();
