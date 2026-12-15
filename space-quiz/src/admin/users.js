import { api, describeError } from "../api.js";
import { formatDateTime, toast, withBusy } from "../ui/dom.js";
import { ROLES, APPROVAL } from "./labels.js";
import { esc, headHtml, openDialog, confirmDialog, showTempPassword, pagerHtml, bindPager, chip, showError, debounce } from "./ui.js";

/** 使用者管理：搜尋、篩選、建立帳號、改身份、停用／恢復、重設密碼 */
export async function mount(container, ctx) {
    const f = { q: "", role: "", is_active: "", approval_status: "", page: 1 };

    // 從總覽的搜尋框進來：#/users?q=關鍵字
    const initQ = new URLSearchParams(location.hash.split("?")[1] ?? "").get("q") ?? "";
    f.q = initQ.trim();

    container.innerHTML = `
        ${headHtml("帳號管理", "找人、改身份、停用或恢復帳號、重設密碼都在這裡。學生自己註冊，老師自己申請。", '<button type="button" class="a-btn primary" id="aCreate">建立老師／管理員帳號</button>')}
        <div class="a-filters">
            <label class="a-field inline"><span>搜尋</span><input type="search" id="aQ" placeholder="姓名或 Email" value="${esc(f.q)}" /></label>
            <label class="a-field inline"><span>身份</span><select id="aRole" class="a-select"><option value="">全部</option>${Object.entries(ROLES).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
            <label class="a-field inline"><span>帳號狀態</span><select id="aActive" class="a-select"><option value="">全部</option><option value="true">啟用中</option><option value="false">已停用</option></select></label>
            <label class="a-field inline"><span>審核</span><select id="aApproval" class="a-select"><option value="">全部</option>${Object.entries(APPROVAL).map(([k, v]) => `<option value="${k}">${v}</option>`).join("")}</select></label>
        </div>
        <div id="aUsers" class="a-loading">載入中…</div>`;
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "20px";
    const box = container.querySelector("#aUsers");

    const reload = (resetPage = true) => {
        if (resetPage) f.page = 1;
        return load();
    };
    container.querySelector("#aQ").oninput = debounce((e) => {
        f.q = e.target.value.trim();
        reload();
    });
    for (const [id, key] of [["#aRole", "role"], ["#aActive", "is_active"], ["#aApproval", "approval_status"]]) {
        container.querySelector(id).onchange = (e) => {
            f[key] = e.target.value;
            reload();
        };
    }
    container.querySelector("#aCreate").onclick = openCreate;

    let seq = 0; // 輸入很快時，比較早送出的回應可能比較晚回來：只採用最新那一次
    async function load() {
        const mine = ++seq;
        try {
            const r = await api.admin.users({ ...f, per_page: 15 });
            if (mine !== seq) return;
            box.classList.remove("a-loading");
            if (r.data.length === 0) {
                box.innerHTML = `<div class="a-empty"><p>找不到符合的人，換個條件試試。</p></div>`;
                return;
            }
            box.innerHTML = `
                <div class="a-table-wrap"><table class="a-table">
                    <thead><tr><th>使用者</th><th>身份</th><th>狀態</th><th>建立時間</th><th class="right">操作</th></tr></thead>
                    <tbody>${r.data.map(row).join("")}</tbody>
                </table></div>${pagerHtml(r.meta)}`;
            bindPager(box, (p) => {
                f.page = p;
                load();
            });
            box.querySelectorAll("tr[data-id]").forEach(bindRow);
        } catch (err) {
            if (mine === seq) showError(box, describeError(err), load);
        }
    }

    function statusChips(u) {
        const out = [];
        if (u.approval_status === "pending") out.push(chip("待審核", "warn"));
        else if (u.approval_status === "rejected") out.push(chip("已退回", "bad"));
        else out.push(u.is_active ? chip("啟用中", "ok") : chip("已停用", "bad"));
        if (u.must_change_password) out.push(chip("須改密碼", "muted"));
        return out.join(" ");
    }

    function row(u) {
        const self = u.user_id === ctx.user.user_id;
        const reviewing = u.approval_status !== "approved";
        let actions;
        if (self) actions = `<span class="a-muted small">這是你自己</span>`;
        else if (reviewing) actions = `<a class="a-btn" href="#/reviews">到老師審核處理</a>`;
        else {
            actions = `
                <select class="a-select" data-act="role" aria-label="${esc(u.username)} 的身份">
                    ${Object.entries(ROLES).map(([k, v]) => `<option value="${k}" ${k === u.role ? "selected" : ""}>${v}</option>`).join("")}
                </select>
                <button type="button" class="a-btn" data-act="reset">重設密碼</button>
                <button type="button" class="a-btn ${u.is_active ? "danger-ghost" : "gold"}" data-act="toggle">${u.is_active ? "停用" : "恢復"}</button>`;
        }
        return `<tr data-id="${u.user_id}" data-role="${u.role}" data-active="${u.is_active}" data-name="${esc(u.username)}" data-email="${esc(u.email)}">
            <td><strong>${esc(u.username)}</strong><div class="a-muted small">${esc(u.email)}</div></td>
            <td>${esc(ROLES[u.role] ?? u.role)}</td>
            <td>${statusChips(u)}</td>
            <td>${formatDateTime(u.created_at)}</td>
            <td class="right"><div class="a-row-actions">${actions}</div></td>
        </tr>`;
    }

    function bindRow(tr) {
        const id = Number(tr.dataset.id);
        const name = tr.dataset.name;
        const email = tr.dataset.email;
        const bind = (act, fn) => {
            const el = tr.querySelector(`[data-act="${act}"]`);
            if (el) el[el.tagName === "SELECT" ? "onchange" : "onclick"] = fn;
        };

        bind("role", async (e) => {
            const next = e.target.value;
            const ok = await confirmDialog({
                title: "改變身份",
                body: `把 <strong>${esc(name)}</strong> 從「${esc(ROLES[tr.dataset.role])}」改成「${esc(ROLES[next])}」？`,
                confirmText: "確定改變",
            });
            if (!ok) {
                e.target.value = tr.dataset.role;
                return;
            }
            try {
                await api.admin.updateUser(id, { role: next });
                toast("身份已更新", "success");
            } catch (err) {
                toast(describeError(err), "error");
            }
            load();
        });

        bind("toggle", async (e) => {
            const disabling = tr.dataset.active === "true";
            if (disabling) {
                const ok = await confirmDialog({
                    title: "停用帳號",
                    body: `停用 <strong>${esc(name)}</strong>？對方會立刻被登出，也無法再登入。之後可以恢復。`,
                    confirmText: "停用",
                    danger: true,
                });
                if (!ok) return;
            }
            await withBusy(e.target, async () => {
                try {
                    await api.admin.updateUser(id, { is_active: !disabling });
                    toast(disabling ? "已停用" : "已恢復", "success");
                } catch (err) {
                    toast(describeError(err), "error");
                }
            });
            load();
        });

        bind("reset", async () => {
            const ok = await confirmDialog({
                title: "重設密碼",
                body: `為 <strong>${esc(name)}</strong>（${esc(email)}）產生新的臨時密碼？舊密碼會立刻失效。`,
                confirmText: "重設密碼",
                danger: true,
            });
            if (!ok) return;
            try {
                const r = await api.admin.resetPassword(id);
                showTempPassword({ title: "臨時密碼", who: `<strong>${esc(r.data.username)}</strong> 的新密碼：`, password: r.data.temp_password });
                load();
            } catch (err) {
                toast(describeError(err), "error");
            }
        });
    }

    function openCreate() {
        const dlg = openDialog(`
            <h3>建立老師／管理員帳號</h3>
            <p class="a-dialog-body">系統會產生臨時密碼，對方第一次登入時必須先改密碼。學生請自行註冊。</p>
            <form id="aCreateForm" novalidate>
                <label class="a-field"><span>姓名</span><input name="username" maxlength="50" required /></label>
                <label class="a-field"><span>Email（登入帳號）</span><input name="email" type="email" maxlength="100" required /></label>
                <label class="a-field"><span>身份</span><select name="role" class="a-select"><option value="teacher">老師</option><option value="admin">管理員</option></select></label>
                <p class="a-error" role="alert" id="aCreateErr"></p>
                <div class="a-actions">
                    <button type="button" class="a-btn" data-close>取消</button>
                    <button type="submit" class="a-btn primary">建立</button>
                </div>
            </form>`);
        const form = dlg.querySelector("form");
        dlg.querySelector("[data-close]").onclick = () => dlg.close();
        form.username.focus();
        form.onsubmit = async (e) => {
            e.preventDefault();
            const btn = form.querySelector('[type="submit"]');
            const err = dlg.querySelector("#aCreateErr");
            err.textContent = "";
            if (!form.username.value.trim() || !form.email.value.trim()) {
                err.textContent = "姓名與 Email 都要填";
                return;
            }
            await withBusy(btn, async () => {
                try {
                    const r = await api.admin.createUser({ username: form.username.value.trim(), email: form.email.value.trim(), role: form.role.value });
                    dlg.close();
                    showTempPassword({ title: "帳號已建立", who: `<strong>${esc(r.data.user.username)}</strong>（${esc(r.data.user.email)}）的臨時密碼：`, password: r.data.temp_password });
                    reload();
                } catch (ex) {
                    err.textContent = describeError(ex);
                }
            });
        };
    }

    await load();
}
