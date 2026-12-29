import { api } from "../api.js";
import { csvBlob, downloadBlob } from "./csvExport.js";
import { formatDateTime } from "./dom.js";

export const GRADE_HEADERS = ["考卷", "姓名", "Email", "第幾次作答", "狀態", "得分", "總分", "及格分數", "是否及格", "待評分題數", "開始時間", "交卷時間"];

const STATUS = { in_progress: "作答中", submitted: "待評分", graded: "已批改" };
const passText = (a) => (a.status === "in_progress" ? "" : a.passed === true ? "及格" : a.passed === false ? "不及格" : "待評分");
const time = (iso) => (iso ? formatDateTime(iso) : "");

/** 後端一頁最多 100 筆，把所有頁都抓回來（依作答編號去重複，避免抓取期間有人交卷造成換頁重複） */
async function allAttempts(examId) {
    const seen = new Map();
    for (let page = 1; ; page++) {
        const { data, meta } = await api.examAttempts(examId, { per_page: 100, page });
        for (const a of data) seen.set(a.attempt_id, a);
        if (!data.length || page * 100 >= (meta?.total ?? 0)) return [...seen.values()];
    }
}

/**
 * 匯出成績（F-33）。
 * @param {{ name: string }} course
 * @param {{ id: number }[]} exams 要匯出的考卷
 * @returns {Promise<number>} 匯出的筆數；0 代表沒有資料，不會下載
 */
export async function exportGrades(course, exams) {
    const rows = [];
    let title = "全部考卷";
    for (const exam of exams) {
        const [detail, attempts] = [(await api.examDetail(exam.id)).data, await allAttempts(exam.id)];
        if (exams.length === 1) title = detail.title;
        attempts.sort((a, b) => a.student.username.localeCompare(b.student.username, "zh-Hant") || a.student.user_id - b.student.user_id || a.attempt_no - b.attempt_no);
        for (const a of attempts) {
            rows.push([
                detail.title, a.student.username, a.student.email, a.attempt_no, STATUS[a.status] ?? a.status, a.total_score,
                detail.total_score, detail.pass_score, passText(a), a.pending_manual_grading, time(a.started_at), time(a.submitted_at),
            ]);
        }
    }
    if (rows.length) {
        const d = new Date();
        const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
        downloadBlob(csvBlob([GRADE_HEADERS, ...rows]), `成績_${course.name}_${title}_${stamp}.csv`);
    }
    return rows.length;
}
