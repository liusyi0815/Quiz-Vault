import { api, describeError } from "../api.js";
import { formatDateTime } from "../ui/dom.js";
import { ACTIONS, describeAudit } from "./labels.js";
import { esc, headHtml, pagerHtml, bindPager, chip, showError } from "./ui.js";

/** 操作紀錄：唯讀。誰、在什麼時候、對誰、做了什麼。 */
export async function mount(container) {
    const f = { action: "", from: "", to: "", page: 1 };

    container.innerHTML = `
        ${headHtml("操作紀錄", "建立帳號、改身份、停用、重設密碼、審核老師、刪除標籤，每一件事都會記一筆。只能看，不能改，也不會記密碼。")}
        <div class="a-filters">
            <label class="a-field inline"><span>操作</span>
                <select id="aAction" class="a-select"><option value="">全部</option>${Object.entries(ACTIONS).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
            <label class="a-field inline"><span>從</span><input type="date" id="aFrom" /></label>
            <label class="a-field inline"><span>到</span><input type="date" id="aTo" /></label>
        </div>
        <div id="aAudit" class="a-loading">載入中…</div>`;
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "20px";
    const box = container.querySelector("#aAudit");

    container.querySelector("#aAction").onchange = (e) => {
        f.action = e.target.value;
        f.page = 1;
        load();
    };
    // 日期用本地時間：從「當天 00:00」到「當天 23:59:59」
    container.querySelector("#aFrom").onchange = (e) => {
        f.from = e.target.value ? new Date(`${e.target.value}T00:00:00`).toISOString() : "";
        f.page = 1;
        load();
    };
    container.querySelector("#aTo").onchange = (e) => {
        f.to = e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : "";
        f.page = 1;
        load();
    };

    const KIND = { "teacher.approve": "ok", "teacher.reject": "bad", "user.reset_password": "warn", "tag.delete": "bad", "auth.login_locked": "warn" };

    let seq = 0;
    async function load() {
        const mine = ++seq;
        try {
            const r = await api.admin.auditLogs({ ...f, per_page: 20 });
            if (mine !== seq) return; // 只採用最新一次的回應
            box.classList.remove("a-loading");
            if (r.data.length === 0) {
                box.innerHTML = `<div class="a-empty"><p>沒有符合的紀錄，換個條件試試。</p></div>`;
                return;
            }
            box.innerHTML = `
                <div class="a-table-wrap"><table class="a-table">
                    <thead><tr><th>時間</th><th>操作者</th><th>操作</th><th>內容</th><th>IP</th></tr></thead>
                    <tbody>${r.data
                        .map(
                            (l) => `<tr>
                                <td class="nowrap">${formatDateTime(l.created_at)}</td>
                                <td>${esc(l.actor.username)}</td>
                                <td>${chip(ACTIONS[l.action] ?? l.action, KIND[l.action] ?? "muted")}</td>
                                <td>${esc(describeAudit(l))}</td>
                                <td class="a-muted small nowrap">${esc(l.ip ?? "—")}</td>
                            </tr>`
                        )
                        .join("")}</tbody>
                </table></div>${pagerHtml(r.meta)}`;
            bindPager(box, (p) => {
                f.page = p;
                load();
            });
        } catch (err) {
            if (mine === seq) showError(box, describeError(err), load);
        }
    }
    await load();
}
