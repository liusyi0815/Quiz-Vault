// 測試共用：帶 cookie 與 CSRF 的 API 客戶端、SQL 與建資料的小工具
const { execSync } = require('child_process');
const B = 'http://127.0.0.1:8000/api/v1';
const sql = (q) => execSync('mysql -N -uroot --default-character-set=utf8mb4 quiz_system', { input: q }).toString().trim();
function client() {
  let cookie = '', csrf = '';
  const call = async (method, path, body) => {
    const r = await fetch(B + path, { method, headers: { 'Content-Type': 'application/json', Cookie: cookie, ...(csrf && method !== 'GET' ? { 'X-CSRF-Token': csrf } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = r.headers.getSetCookie?.() ?? []; if (sc.length) cookie = sc.map((c) => c.split(';')[0]).join('; ');
    const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch {}
    return { status: r.status, json: j };
  };
  return { call, login: async (e, p) => { sql('DELETE FROM rate_limits'); const r = await call('POST', '/auth/login', { email: e, password: p }); csrf = r.json?.data?.csrf_token ?? ''; return r; } };
}
function mkUser(role, tag) {
  const email = `smoke+${tag}${Date.now() % 100000}@example.test`, pw = 'Smoke#Pass12345';
  const hash = execSync(`php -r "echo password_hash('${pw}',PASSWORD_DEFAULT);"`).toString();
  sql(`INSERT INTO users (username,email,password_hash,role,approval_status) VALUES ('冒煙${tag}','${email}','${hash}','${role}','approved')`);
  return { email, pw, id: sql(`SELECT user_id FROM users WHERE email='${email}'`) };
}
function cleanup() {
  sql(`DELETE a FROM exam_attempts a JOIN exams e ON e.exam_id=a.exam_id JOIN courses c ON c.course_id=e.course_id WHERE c.name LIKE '[smoke]%';
       DELETE e FROM exams e JOIN courses c ON c.course_id=e.course_id WHERE c.name LIKE '[smoke]%';
       DELETE q FROM questions q JOIN chapters h ON h.chapter_id=q.chapter_id JOIN courses c ON c.course_id=h.course_id WHERE c.name LIKE '[smoke]%';
       DELETE FROM courses WHERE name LIKE '[smoke]%';
       DELETE FROM audit_logs WHERE actor_id IN (SELECT user_id FROM users WHERE email LIKE 'smoke+%');
       DELETE FROM users WHERE email LIKE 'smoke+%';`);
}
module.exports = { sql, client, mkUser, cleanup, B };
