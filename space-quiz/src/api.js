/**
 * 後端 API 的唯一出入口（docs/03-api.md）。
 *  - 一律走同網域的 /api/v1，cookie 由瀏覽器自動帶。
 *  - 寫入類請求（POST / PUT / PATCH / DELETE）自動帶 X-CSRF-Token。
 *  - 錯誤統一丟出 ApiError（status、code、message、details），畫面只要顯示 message。
 *  - 登入逾時（401）會發出 "unauthenticated" 事件，由 main.js 統一處理。
 */
const BASE = "/api/v1";

let csrfToken = null;

export class ApiError extends Error {
    constructor(status, code, message, details = []) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

export const apiEvents = new EventTarget();

/** 老師申請被退回的原因（代碼對應後端 teacher_reviews.reason_code） */
export const REJECT_REASONS = {
    incomplete_info: "資料不完整",
    unverifiable_identity: "無法確認教師身份",
    duplicate_registration: "重複註冊",
    other: "其他",
};

function toQuery(query) {
    if (!query) return "";
    const p = new URLSearchParams();
    for (const [k, v] of Object.entries(query)) {
        if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
    }
    const s = p.toString();
    return s ? `?${s}` : "";
}

async function request(method, path, { body, query, retryCsrf = true, keepalive = false } = {}) {
    const headers = { Accept: "application/json" };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (method !== "GET" && csrfToken) headers["X-CSRF-Token"] = csrfToken;

    let res;
    try {
        res = await fetch(BASE + path + toQuery(query), {
            method,
            headers,
            credentials: "same-origin",
            keepalive,
            body: body === undefined ? undefined : JSON.stringify(body),
        });
    } catch {
        throw new ApiError(0, "NETWORK", "無法連線到伺服器，請確認網路或後端是否已啟動");
    }

    if (res.status === 204) return { data: null, meta: null };

    let json = null;
    try {
        json = await res.json();
    } catch {
        /* 不是 JSON（例如 Vite 找不到後端時的錯誤頁） */
    }

    // 200 但不是 JSON：幾乎都是 /api 沒有被轉給後端（Vite 回了 index.html），或後端沒在跑
    if (res.ok && json === null) {
        throw new ApiError(
            res.status,
            "NOT_JSON",
            "連不到後端 API（收到的不是 JSON）。請確認：1) 後端已啟動（php -S localhost:8000 -t public public\\router.php）；2) 專案裡有 vite.config.js 且含 /api 代理，改過後要重開 npm run dev；3) 網址是 localhost:5173"
        );
    }
    if (!res.ok) {
        const e = json?.error ?? {};
        // CSRF token 不見了（例如 session 重建）：重新取一次再重試一次
        if (res.status === 403 && e.code === "CSRF_FAILED" && retryCsrf) {
            await api.me();
            return request(method, path, { body, query, retryCsrf: false, keepalive });
        }
        if (res.status === 401 && !path.startsWith("/auth/") && path !== "/me") {
            apiEvents.dispatchEvent(new Event("unauthenticated"));
        }
        throw new ApiError(
            res.status,
            e.code ?? "HTTP_" + res.status,
            e.message ?? `伺服器回應異常（HTTP ${res.status}）`,
            e.details ?? []
        );
    }
    return { data: json?.data ?? null, meta: json?.meta ?? null };
}

/** 驗證失敗時，把第一個欄位的原因附在訊息後面，方便使用者知道哪裡錯 */
export function describeError(err) {
    if (!(err instanceof ApiError)) {
        console.error("[Quiz Vault] 未預期的錯誤：", err);
        return `發生未預期的錯誤（${err?.name ?? "Error"}：${err?.message ?? err}）。請按 F12 開啟 Console 查看詳細資訊`;
    }
    const d = err.details?.[0];
    if (err.code === "VALIDATION_FAILED" && d?.reason) {
        const field = {
            email: "Email", password: "密碼", username: "姓名", new_password: "新密碼", old_password: "舊密碼", note: "筆記",
            application_note: "申請說明", reason_code: "原因", reason_note: "原因說明", role: "身份",
        }[d.field] ?? d.field;
        return `${field}：${d.reason}`;
    }
    // 老師申請被退回：把管理員填的原因一起告訴申請人
    if (err.code === "ACCOUNT_REJECTED" && err.details?.[0]?.reason_code) {
        const r = err.details[0];
        const note = r.reason_note ? `（${r.reason_note}）` : "";
        return `${err.message}。原因：${REJECT_REASONS[r.reason_code] ?? r.reason_code}${note}。可以修正後重新申請。`;
    }
    return err.message;
}

export const api = {
    // ---- 帳號
    async me() {
        const r = await request("GET", "/me");
        csrfToken = r.data.csrf_token;
        return r.data; // { user, csrf_token, must_change_password }
    },
    async login(email, password) {
        const r = await request("POST", "/auth/login", { body: { email, password } });
        if (!r.data?.user) throw new ApiError(200, "BAD_RESPONSE", "伺服器回應的格式不對（登入成功但沒有帳號資料），請確認後端是最新版並已執行資料庫更新");
        csrfToken = r.data.csrf_token;
        return r.data;
    },
    async register(username, email, password) {
        await request("POST", "/auth/register", { body: { username, email, password } });
        return api.login(email, password);
    },
    /** 老師申請：不會自動登入，要等管理員審核通過 */
    registerTeacher: (body) => request("POST", "/auth/register-teacher", { body }),
    async logout() {
        try {
            await request("POST", "/auth/logout");
        } finally {
            csrfToken = null;
        }
    },
    async updateMe(fields) {
        return (await request("PATCH", "/me", { body: fields })).data.user;
    },
    /** 註銷帳號：資料庫裡的帳號與自己的作答、修課、收藏一併移除。成功後 session 已被後端銷毀 */
    async deleteMe() {
        await request("DELETE", "/me", { body: { confirm: true } });
        csrfToken = null;
    },
    async changePassword(oldPassword, newPassword) {
        await request("PUT", "/me/password", { body: { old_password: oldPassword, new_password: newPassword } });
        await api.me(); // 改密碼後 session 會重建，重新取得 CSRF token
    },

    // ---- 課程
    courses: (query) => request("GET", "/courses", { query }),
    enroll: (courseId) => request("POST", `/courses/${courseId}/enrollment`),
    /** 刪除課程；cascade=true 時連同章節、題目、考卷、學生作答與修課一併刪除，回傳刪掉的數量 */
    async deleteCourse(courseId, cascade = false) {
        return (await request("DELETE", `/courses/${courseId}`, { query: cascade ? { cascade: 1 } : undefined })).data?.deleted ?? null;
    },
    unenroll: (courseId) => request("DELETE", `/courses/${courseId}/enrollment`),

    createCourse: (body) => request("POST", "/courses", { body }),

    // ---- 老師：章節、題庫、考卷出題
    course: (id) => request("GET", `/courses/${id}`),
    updateCourse: (id, body) => request("PATCH", `/courses/${id}`, { body }),
    courseStudents: (id, query) => request("GET", `/courses/${id}/students`, { query }),
    removeStudent: (courseId, userId) => request("DELETE", `/courses/${courseId}/students/${userId}`),
    updateChapter: (id, body) => request("PATCH", `/chapters/${id}`, { body }),
    deleteChapter: (id) => request("DELETE", `/chapters/${id}`),
    reorderChapters: (courseId, ids) => request("PUT", `/courses/${courseId}/chapters/order`, { body: { chapter_ids: ids } }),
    chapters: (courseId) => request("GET", `/courses/${courseId}/chapters`),
    createChapter: (courseId, name) => request("POST", `/courses/${courseId}/chapters`, { body: { name } }),
    questions: (query) => request("GET", "/questions", { query }),
    question: (id) => request("GET", `/questions/${id}`),
    replaceQuestion: (id, body) => request("PUT", `/questions/${id}`, { body }),
    patchQuestion: (id, body) => request("PATCH", `/questions/${id}`, { body }),
    deactivateQuestion: (id) => request("DELETE", `/questions/${id}`),
    tags: (query) => request("GET", "/tags", { query }),
    createTag: (name) => request("POST", "/tags", { body: { name } }),
    deleteTag: (id) => request("DELETE", `/tags/${id}`),
    randomQuestions: (examId, body) => request("POST", `/exams/${examId}/questions/random`, { body }),
    createQuestion: (body) => request("POST", "/questions", { body }),
    importQuestions: (body, dryRun) => request("POST", `/questions/import${dryRun ? "?dry_run=1" : ""}`, { body }),
    examDetail: (id) => request("GET", `/exams/${id}`),
    setExamQuestions: (id, questions) => request("PUT", `/exams/${id}/questions`, { body: { questions } }),

    // ---- 老師：考卷管理與作答結果
    createExam: (body) => request("POST", "/exams", { body }),
    deleteExam: (id) => request("DELETE", `/exams/${id}`),
    updateExam: (id, body) => request("PATCH", `/exams/${id}`, { body }),
    unpublishExam: (id) => request("POST", `/exams/${id}/unpublish`),
    publishExam: (id) => request("POST", `/exams/${id}/publish`),
    closeExam: (id) => request("POST", `/exams/${id}/close`),
    gradeAnswer: (attemptId, questionId, score) => request("PATCH", `/attempts/${attemptId}/answers/${questionId}/grade`, { body: { score_awarded: score } }),
    examStats: (id) => request("GET", `/exams/${id}/stats`),
    examAttempts: (id, query) => request("GET", `/exams/${id}/attempts`, { query }),

    // ---- 考卷與作答
    exams: (query) => request("GET", "/exams", { query }),
    startAttempt: (examId) => request("POST", `/exams/${examId}/attempts`),
    getAttempt: (attemptId) => request("GET", `/attempts/${attemptId}`),
    /** keepalive：即使使用者立刻重新整理或關掉分頁，瀏覽器也會把這個請求送完 */
    saveAnswer: (attemptId, questionId, body) => request("PUT", `/attempts/${attemptId}/answers/${questionId}`, { body, keepalive: true }),
    submit: (attemptId) => request("POST", `/attempts/${attemptId}/submit`),
    result: (attemptId) => request("GET", `/attempts/${attemptId}/result`),
    myAttempts: (query) => request("GET", "/me/attempts", { query }),
    myChapterStats: (query) => request("GET", "/me/stats/chapters", { query }),
    bookmarks: (query) => request("GET", "/me/bookmarks", { query }),
    bookmark: (questionId, note) => request("PUT", `/me/bookmarks/${questionId}`, { body: note ? { note } : {} }),
    unbookmark: (questionId) => request("DELETE", `/me/bookmarks/${questionId}`),
    courseQuestionStats: (courseId, query) => request("GET", `/courses/${courseId}/stats/questions`, { query }),
    courseChapterStats: (courseId) => request("GET", `/courses/${courseId}/stats/chapters`),
    wrongQuestions: (query) => request("GET", "/me/wrong-questions", { query }),

    // ---- 管理員（M6）
    admin: {
        overview: () => request("GET", "/admin/stats/overview"),
        dailyAttempts: (days) => request("GET", "/admin/stats/daily-attempts", { query: { days } }),
        pendingTeachers: (query) => request("GET", "/admin/teacher-applications", { query }),
        approveTeacher: (id) => request("POST", `/admin/teacher-applications/${id}/approve`),
        rejectTeacher: (id, body) => request("POST", `/admin/teacher-applications/${id}/reject`, { body }),
        reviews: (query) => request("GET", "/admin/teacher-reviews", { query }),
        users: (query) => request("GET", "/admin/users", { query }),
        createUser: (body) => request("POST", "/admin/users", { body }),
        updateUser: (id, body) => request("PATCH", `/admin/users/${id}`, { body }),
        resetPassword: (id) => request("POST", `/admin/users/${id}/reset-password`),
        auditLogs: (query) => request("GET", "/admin/audit-logs", { query }),
    },
};
