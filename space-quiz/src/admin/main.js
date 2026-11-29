import "./admin.css";
import { api, apiEvents, describeError } from "../api.js";
import { esc, toast, withBusy } from "../ui/dom.js";
import { openDialog, brandHtml } from "./ui.js";
import * as dashboard from "./dashboard.js";
import * as reviews from "./reviews.js";
import * as users from "./users.js";
import * as audit from "./audit.js";

/**
 * 管理後台（/admin）。獨立於學生的 3D 介面，只有管理員能進來。
 * 流程：api.me → 沒登入就顯示登入 → 不是管理員就請登出 → 須改密碼就先改 → 進入後台。
 */
const root = document.getElementById("admin");

const VIEWS = {
    dashboard: { title: "總覽", mod: dashboard },
    reviews: { title: "老師審核", mod: reviews },
    users: { title: "帳號管理", mod: users },
    audit: { title: "操作紀錄", mod: audit },
};

/** 設計稿有、但後端還沒有的功能：放在側邊欄，標示「未開放」，不做假資料 */
const SOON = ["題庫管理", "學校與班級", "公告", "系統設定"];

// ---------------------------------------------------------------- 登入、改密碼

function authCard(title, inner) {
    root.innerHTML = `
        <main class="a-auth">
            <div class="a-auth-card">
                ${brandHtml()}
                <h1>${esc(title)}</h1>
                ${inner}
            </div>
        </main>`;
}

/** 登入：成功且是管理員才 resolve(user) */
function loginScreen(message = "") {
    return new Promise((resolve) => {
        authCard(
            "管理員登入",
            `<form id="aLogin" novalidate>
                <label class="a-field"><span>Email</span><input name="email" type="email" autocomplete="username" required /></label>
                <label class="a-field"><span>密碼</span><input name="password" type="password" autocomplete="current-password" required /></label>
                <p class="a-error" role="alert" id="aErr">${esc(message)}</p>
                <button type="submit" class="a-btn primary block">登入</button>
            </form>
            <p class="a-muted small" style="margin-top:16px">這裡只有管理員能使用。學生請回到<a href="/">首頁</a>。</p>`
        );
        const form = document.getElementById("aLogin");
        const err = document.getElementById("aErr");
        form.email.focus();
        form.onsubmit = async (e) => {
            e.preventDefault();
            err.textContent = "";
            if (!form.email.value.trim() || !form.password.value) {
                err.textContent = "Email 與密碼都要填";
                return;
            }
            await withBusy(form.querySelector("button"), async () => {
                form.querySelector("button").textContent = "請稍候…";
                try {
                    const data = await api.login(form.email.value.trim(), form.password.value);
                    if (data.user.role !== "admin") {
                        await api.logout().catch(() => {});
                        err.textContent = "這個帳號不是管理員，無法使用管理後台。";
                        return;
                    }
                    resolve(data);
                } catch (ex) {
                    err.textContent = describeError(ex);
                }
            });
        };
    });
}

function changePasswordForm({ forced }) {
    return `<form id="aPw" novalidate>
        ${forced ? '<p class="a-muted">這個帳號的密碼是臨時的，請先改成只有你知道的密碼。</p>' : ""}
        <label class="a-field"><span>目前的密碼</span><input name="old" type="password" autocomplete="current-password" required /></label>
        <label class="a-field"><span>新密碼（至少 8 個字元）</span><input name="new1" type="password" autocomplete="new-password" required /></label>
        <label class="a-field"><span>再輸入一次新密碼</span><input name="new2" type="password" autocomplete="new-password" required /></label>
        <p class="a-error" role="alert" id="aPwErr"></p>
        <div class="a-actions">
            ${forced ? "" : '<button type="button" class="a-btn" data-close>取消</button>'}
            <button type="submit" class="a-btn primary ${forced ? "block" : ""}">更改密碼</button>
        </div>
    </form>`;
}

function bindChangePassword(form, onDone) {
    const err = form.querySelector("#aPwErr");
    form.onsubmit = async (e) => {
        e.preventDefault();
        err.textContent = "";
        if (form.new1.value !== form.new2.value) {
            err.textContent = "兩次輸入的新密碼不一樣";
            return;
        }
        await withBusy(form.querySelector('[type="submit"]'), async () => {
            try {
                await api.changePassword(form.old.value, form.new1.value);
                onDone();
            } catch (ex) {
                err.textContent = describeError(ex);
            }
        });
    };
}

function forceChangeScreen() {
    return new Promise((resolve) => {
        authCard("請先設定新密碼", changePasswordForm({ forced: true }));
        const form = document.getElementById("aPw");
        form.old.focus();
        bindChangePassword(form, resolve);
    });
}

function openChangePassword() {
    const dlg = openDialog(`<h3>修改我的密碼</h3>${changePasswordForm({ forced: false })}`);
    const form = dlg.querySelector("form");
    dlg.querySelector("[data-close]").onclick = () => dlg.close();
    form.old.focus();
    bindChangePassword(form, () => {
        dlg.close();
        toast("密碼已更新", "success");
    });
}

// ---------------------------------------------------------------- 主畫面

let user = null;
let navToken = 0;

function shell() {
    root.innerHTML = `
        <div class="a-shell">
            <aside class="a-side">
                ${brandHtml()}
                <nav aria-label="主選單" id="aNav">
                    ${Object.entries(VIEWS)
                        .map(([k, v]) => `<a href="#/${k}" data-view="${k}">${esc(v.title)}${k === "reviews" ? '<span class="a-badge" id="aBadge" hidden></span>' : ""}</a>`)
                        .join("")}
                    <span class="a-nav-label">之後會開放</span>
                    ${SOON.map((t) => `<span class="a-nav-soon" aria-disabled="true">${esc(t)}<small>未開放</small></span>`).join("")}
                </nav>
                <div class="a-me">
                    <div class="a-me-row">
                        <div class="a-avatar" aria-hidden="true">${esc([...user.username][0] ?? "管")}</div>
                        <div class="a-me-who"><span class="a-me-name">${esc(user.username)}</span><span class="a-muted small">管理員</span></div>
                    </div>
                    <div class="a-me-actions">
                        <button type="button" class="a-btn small" id="aPwBtn">修改密碼</button>
                        <button type="button" class="a-btn small" id="aLogout">登出</button>
                    </div>
                </div>
            </aside>
            <main class="a-main" id="aMain" tabindex="-1"></main>
        </div>`;
    document.getElementById("aPwBtn").onclick = openChangePassword;
    document.getElementById("aLogout").onclick = async () => {
        await api.logout().catch(() => {});
        location.hash = "";
        location.reload();
    };
}

const ctx = {
    get user() {
        return user;
    },
    setBadge(n) {
        const el = document.getElementById("aBadge");
        if (!el) return;
        el.hidden = !n;
        el.textContent = n > 99 ? "99+" : String(n);
        el.setAttribute("aria-label", `${n} 筆待審核`);
    },
};

async function refreshBadge() {
    try {
        const r = await api.admin.pendingTeachers({ per_page: 1 });
        ctx.setBadge(r.meta.total);
    } catch {
        /* 側邊欄的數字取不到不影響使用 */
    }
}

async function route() {
    const key = (location.hash.match(/^#\/(\w+)/) ?? [])[1];
    const name = VIEWS[key] ? key : "dashboard";
    const token = ++navToken;
    document.querySelectorAll("#aNav a").forEach((a) => {
        const on = a.dataset.view === name;
        a.classList.toggle("on", on);
        if (on) a.setAttribute("aria-current", "page");
        else a.removeAttribute("aria-current");
    });
    document.title = `${VIEWS[name].title}｜題庫星空 管理員後台`;
    const main = document.getElementById("aMain");
    main.innerHTML = '<p class="a-loading">載入中…</p>';
    const view = document.createElement("div");
    await VIEWS[name].mod.mount(view, ctx);
    if (token !== navToken) return; // 載入途中又換頁了
    main.replaceChildren(view);
    if (name !== "reviews") refreshBadge();
}

async function start() {
    let data = null;
    let message = "";
    try {
        data = await api.me();
        if (data.user.role !== "admin") {
            await api.logout().catch(() => {});
            data = null;
            message = "目前登入的帳號不是管理員，已為你登出。請改用管理員帳號。";
        }
    } catch (err) {
        if (err.status !== 401) message = describeError(err);
    }
    if (!data) data = await loginScreen(message);
    if (data.must_change_password) await forceChangeScreen();

    user = data.user;
    shell();
    window.addEventListener("hashchange", route);
    await route();
}

// 登入逾時（任何 API 回 401）：回到登入畫面
apiEvents.addEventListener("unauthenticated", () => location.reload());

start();
