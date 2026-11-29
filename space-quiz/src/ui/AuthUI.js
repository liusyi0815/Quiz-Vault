import { api, describeError } from "../api.js";
import { esc, withBusy } from "./dom.js";

/**
 * 登入／註冊／強制改密碼。用 .modal-overlay.active，所以開著的時候 3D 場景不會被點到。
 * 每個方法都回傳 Promise，成功才 resolve，主流程用 await 串起來。
 */
export class AuthUI {
    constructor() {
        document.body.insertAdjacentHTML(
            "beforeend",
            `
            <div id="authModal" class="modal-overlay">
                <div class="modal-box auth-box">
                    <h3 id="authTitle">Quiz Vault</h3>
                    <div class="auth-tabs" id="authTabs">
                        <button type="button" data-mode="login" class="active">登入</button>
                        <button type="button" data-mode="register">註冊</button>
                    </div>
                    <form id="authForm" novalidate>
                        <p id="authNote" class="auth-note"></p>
                        <div id="authFields"></div>
                        <p id="authError" class="auth-error" role="alert"></p>
                        <div class="modal-actions">
                            <button type="submit" class="btn-confirm" id="authSubmit">登入</button>
                        </div>
                        <button type="button" class="auth-link" id="authAlt" hidden></button>
                    </form>
                </div>
            </div>`
        );
        this.root = document.getElementById("authModal");
        this.form = document.getElementById("authForm");
        this.tabs = document.getElementById("authTabs");
        this.fields = document.getElementById("authFields");
        this.error = document.getElementById("authError");
        this.note = document.getElementById("authNote");
        this.submitBtn = document.getElementById("authSubmit");
        this.alt = document.getElementById("authAlt");
    }

    show() {
        this.root.classList.add("active");
    }
    hide() {
        this.root.classList.remove("active");
    }

    showAlt(text, mode) {
        this.alt.hidden = false;
        this.alt.textContent = text;
        this.alt.onclick = () => this.renderMode(mode);
    }

    setError(msg = "") {
        this.error.textContent = msg;
    }

    field(id, label, type, extra = "") {
        return `<label class="auth-field"><span>${esc(label)}</span><input id="${id}" type="${type}" ${extra} /></label>`;
    }

    renderMode(mode) {
        this.mode = mode;
        this.setError();
        this.note.textContent = "";
        this.alt.hidden = true;
        this.tabs.style.display = mode === "login" || mode === "register" ? "" : "none";
        this.alt.onclick = null;
        [...this.tabs.children].forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));

        if (mode === "login") {
            document.getElementById("authTitle").textContent = "登入 Quiz Vault";
            this.fields.innerHTML =
                this.field("authEmail", "Email", "email", 'autocomplete="username"') +
                this.field("authPassword", "密碼", "password", 'autocomplete="current-password"');
            this.submitBtn.textContent = "登入";
            this.showAlt("我是老師，申請老師帳號", "teacher");
        } else if (mode === "teacher") {
            document.getElementById("authTitle").textContent = "申請老師帳號";
            this.note.textContent = "送出後要等管理員審核。通過後就能用這組 Email 與密碼登入。";
            this.fields.innerHTML =
                this.field("authName", "姓名", "text", 'autocomplete="name" maxlength="50"') +
                this.field("authEmail", "Email（之後用它登入）", "email", 'autocomplete="username"') +
                this.field("authPassword", "密碼（至少 8 個字元）", "password", 'autocomplete="new-password"') +
                this.field("authApplyNote", "申請說明（任教單位、課程等，選填）", "text", 'maxlength="255"');
            this.submitBtn.textContent = "送出申請";
            this.showAlt("回到登入", "login");
        } else if (mode === "register") {
            document.getElementById("authTitle").textContent = "建立學生帳號";
            this.fields.innerHTML =
                this.field("authName", "姓名", "text", 'autocomplete="name" maxlength="50"') +
                this.field("authEmail", "Email（之後用它登入）", "email", 'autocomplete="username"') +
                this.field("authPassword", "密碼（至少 8 個字元）", "password", 'autocomplete="new-password"');
            this.submitBtn.textContent = "註冊並登入";
            this.showAlt("我是老師，申請老師帳號", "teacher");
        } else if (mode === "changePassword") {
            document.getElementById("authTitle").textContent = "請先設定新密碼";
            this.note.textContent = "這個帳號的密碼是管理員設定的，為了安全，請先改成只有你知道的密碼。";
            this.fields.innerHTML =
                this.field("authOld", "目前的密碼（管理員給你的）", "password", 'autocomplete="current-password"') +
                this.field("authNew", "新密碼（至少 8 個字元）", "password", 'autocomplete="new-password"') +
                this.field("authNew2", "再輸入一次新密碼", "password", 'autocomplete="new-password"');
            this.submitBtn.textContent = "更改密碼";
        } else if (mode === "notStudent") {
            document.getElementById("authTitle").textContent = "這裡是學生專用的介面";
            this.note.textContent = "老師的功能目前沒有畫面，請改用學生帳號登入。管理員請前往 /admin。";
            this.fields.innerHTML = "";
            this.submitBtn.textContent = "登出";
        }
        this.fields.querySelector("input")?.focus();
    }

    /** 等到使用者成功登入（或註冊）後回傳 user */
    login() {
        return new Promise((resolve) => {
            this.show();
            this.renderMode("login");
            this.tabs.onclick = (e) => {
                const mode = e.target.dataset?.mode;
                if (mode) this.renderMode(mode);
            };
            this.form.onsubmit = async (e) => {
                e.preventDefault();
                const v = (id) => document.getElementById(id)?.value ?? "";
                const email = v("authEmail").trim();
                const password = v("authPassword");
                if (!email || !password || ((this.mode === "register" || this.mode === "teacher") && !v("authName").trim())) {
                    return this.setError("姓名、Email、密碼都要填");
                }
                await withBusy(this.submitBtn, async () => {
                    this.submitBtn.textContent = "請稍候…";
                    try {
                        if (this.mode === "teacher") {
                            await api.registerTeacher({
                                username: v("authName").trim(),
                                email,
                                password,
                                application_note: v("authApplyNote").trim() || undefined,
                            });
                            this.renderMode("login");
                            this.note.textContent = "申請已送出。管理員審核通過後，就可以用剛才的 Email 與密碼登入。";
                            return;
                        }
                        const data = this.mode === "register" ? await api.register(v("authName").trim(), email, password) : await api.login(email, password);
                        this.hide();
                        resolve(data.user);
                    } catch (err) {
                        this.setError(describeError(err));
                    }
                });
            };
        });
    }

    /** 被標記「須先改密碼」的帳號：改完才 resolve */
    forceChangePassword() {
        return new Promise((resolve) => {
            this.show();
            this.renderMode("changePassword");
            this.form.onsubmit = async (e) => {
                e.preventDefault();
                const oldPw = document.getElementById("authOld").value;
                const newPw = document.getElementById("authNew").value;
                if (newPw !== document.getElementById("authNew2").value) return this.setError("兩次輸入的新密碼不一樣");
                await withBusy(this.submitBtn, async () => {
                    this.submitBtn.textContent = "請稍候…";
                    try {
                        await api.changePassword(oldPw, newPw);
                        this.hide();
                        resolve();
                    } catch (err) {
                        this.setError(describeError(err));
                    }
                });
            };
        });
    }

    /** 老師、管理員登入了學生專用的介面：請他們登出 */
    notStudent() {
        return new Promise((resolve) => {
            this.show();
            this.renderMode("notStudent");
            this.form.onsubmit = async (e) => {
                e.preventDefault();
                await api.logout().catch(() => {});
                resolve();
            };
        });
    }
}
