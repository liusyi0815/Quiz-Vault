/** 管理後台的文字對照（代碼 → 中文）。後端回傳的是代碼，畫面一律用這裡轉成中文。 */
import { REJECT_REASONS } from "../api.js";

export { REJECT_REASONS };

export const ROLES = { student: "學生", teacher: "老師", admin: "管理員" };

export const APPROVAL = { approved: "已核准", pending: "待審核", rejected: "已退回" };

export const ACTIONS = {
    "user.create": "建立帳號",
    "user.update": "修改帳號",
    "user.reset_password": "重設密碼",
    "teacher.approve": "核准老師",
    "teacher.reject": "退回老師",
    "tag.delete": "刪除標籤",
    "auth.login_locked": "登入失敗過多，帳號暫時鎖定",
};

/** 操作紀錄的「詳細」欄：把 detail 轉成一句人看得懂的話 */
export function describeAudit(log) {
    const d = log.detail ?? {};
    switch (log.action) {
        case "user.create":
            return `建立${ROLES[d.role] ?? d.role}帳號 ${d.email ?? ""}`;
        case "user.update": {
            const parts = [];
            if (d.changes?.role) parts.push(`身份 ${ROLES[d.changes.role[0]] ?? d.changes.role[0]} → ${ROLES[d.changes.role[1]] ?? d.changes.role[1]}`);
            if (d.changes?.is_active) parts.push(d.changes.is_active[1] ? "恢復帳號" : "停用帳號");
            return `${d.email ?? ""}：${parts.join("、")}`;
        }
        case "user.reset_password":
            return `重設 ${d.email ?? ""} 的密碼`;
        case "teacher.approve":
            return `核准 ${d.email ?? ""}`;
        case "teacher.reject": {
            const why = REJECT_REASONS[d.reason_code] ?? d.reason_code ?? "";
            return `退回 ${d.email ?? ""}（${why}${d.reason_note ? "：" + d.reason_note : ""}）`;
        }
        case "tag.delete":
            return `刪除標籤「${d.name ?? ""}」，原本用在 ${d.question_count ?? 0} 題`;
        case "auth.login_locked":
            return `${d.email ?? "某帳號"} 連續登入失敗，暫時鎖定 ${d.minutes ?? 15} 分鐘`;
        default:
            return JSON.stringify(d);
    }
}
