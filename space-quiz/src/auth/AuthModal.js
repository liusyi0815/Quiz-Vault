import { api, describeError } from "../api.js";

export class AuthModal {
    /**
     * @param {Object} options
     * @param {"student" | "teacher"} [options.role="student"]
     * @param {(payload: { role: "student" | "teacher", mode: "login" | "register", user: Object }) => string | void | Promise<string | void>  回傳字串＝顯示為錯誤訊息} [options.onSuccess]
     * @param {() => void} [options.onBackToRoleSelect]
     */
    constructor(options = {}) {
        this.role = options.role === "teacher" ? "teacher" : "student";
        this.mode = "login"; // "login" | "register"
        this.onSuccess = options.onSuccess || (() => {});
        this.onBackToRoleSelect = options.onBackToRoleSelect || null;
        this.rootEl = null;
    }

    mount(role = this.role) {
        this.role = role === "teacher" ? "teacher" : "student";
        this.mode = "login";

        if (!this.rootEl) {
            const html = `
                <div id="authLayer" class="auth-layer" data-role="${this.role}">
                    <div class="auth-card" id="authCard"></div>
                </div>

                <div id="teacherPendingModal" class="auth-pending-overlay" aria-hidden="true">
                    <div class="auth-pending-box">
                        <h3>申請已送出</h3>
                        <p>您的教師帳號已送交管理員審核。<br />審核通過後，請用剛才填的 Email 與密碼登入；若被退回，登入時會看到原因。</p>
                        <button type="button" id="closePendingBtn" class="auth-submit-btn">確定</button>
                    </div>
                </div>
            `;
            document.body.insertAdjacentHTML("beforeend", html);
            this.rootEl = document.getElementById("authLayer");
            this.bindStaticEvents();
        } else {
            this.rootEl.dataset.role = this.role;
            this.rootEl.classList.remove("hidden");
        }

        this.render();
    }

    setRole(role) {
        this.role = role === "teacher" ? "teacher" : "student";
        this.mode = "login";
        if (this.rootEl) {
            this.rootEl.dataset.role = this.role;
            this.render();
        }
    }

    hide() {
        if (this.rootEl) {
            this.rootEl.classList.add("hidden");
        }
    }

    show() {
        if (this.rootEl) {
            this.rootEl.classList.remove("hidden");
        }
    }

    bindStaticEvents() {
        const pendingModal = document.getElementById("teacherPendingModal");
        const closePendingBtn = document.getElementById("closePendingBtn");

        closePendingBtn.addEventListener("click", () => {
            pendingModal.classList.remove("active");
            pendingModal.setAttribute("aria-hidden", "true");
            this.mode = "login";
            this.render();
        });
    }

    render() {
        const cardEl = document.getElementById("authCard");
        if (!cardEl) return;

        const isTeacher = this.role === "teacher";
        const isLogin = this.mode === "login";

        let headingText = "";
        let fieldsHTML = "";
        let submitText = "";
        let footerHTML = "";

        if (isLogin) {
            headingText = isTeacher ? "教師登入" : "學生登入";
            const idLabel = "Email";
            const idPlaceholder = isTeacher ? "teacher@school.edu.tw" : "example@mail.edu.tw";
            submitText = "登入";

            fieldsHTML = `
                <div class="auth-field">
                    <label for="loginAccount">${idLabel}</label>
                    <input type="email" id="loginAccount" name="account" placeholder="${idPlaceholder}" autocomplete="username" required />
                </div>
                <div class="auth-field">
                    <label for="loginPassword">密碼</label>
                    <input type="password" id="loginPassword" name="password" placeholder="請輸入密碼" autocomplete="current-password" required />
                </div>
            `;

            footerHTML = `
                <div class="auth-footer">
                    <span>還沒有帳號嗎？</span>
                    <button type="button" id="switchToRegisterBtn" class="auth-link-btn">
                        ${isTeacher ? "申請註冊" : "建立一個"}
                    </button>
                </div>
            `;
        } else if (!isTeacher) {
            // 學生註冊
            headingText = "學生註冊";
            submitText = "建立帳號";

            fieldsHTML = `
                <div class="auth-field">
                    <label for="regName">姓名</label>
                    <input type="text" id="regName" name="name" placeholder="請輸入姓名" required />
                </div>
                <div class="auth-field">
                    <label for="regEmail">Email</label>
                    <input type="email" id="regEmail" name="email" placeholder="example@mail.edu.tw" required />
                </div>
                <div class="auth-field">
                    <label for="regPassword">密碼</label>
                    <input type="password" id="regPassword" name="password" placeholder="至少 8 個字元" required />
                </div>
                <div class="auth-field">
                    <label for="regConfirmPassword">確認密碼</label>
                    <input type="password" id="regConfirmPassword" name="confirmPassword" placeholder="請再次輸入密碼" required />
                </div>
            `;

            footerHTML = `
                <div class="auth-footer">
                    <span>已經有帳號了？</span>
                    <button type="button" id="switchToLoginBtn" class="auth-link-btn">返回登入</button>
                </div>
            `;
        } else {
            // 教師申請註冊
            headingText = "教師申請註冊";
            submitText = "送出申請";

            fieldsHTML = `
                <div class="auth-field">
                    <label for="teacherName">姓名</label>
                    <input type="text" id="teacherName" name="name" placeholder="請輸入姓名" required />
                </div>
                <div class="auth-field">
                    <label for="teacherSchool">任教學校</label>
                    <input type="text" id="teacherSchool" name="school" placeholder="請輸入任教學校" required />
                </div>
                <div class="auth-field">
                    <label for="teacherNote">補充說明（選填）</label>
                    <input type="text" id="teacherNote" name="note" placeholder="例如：負責的課程" maxlength="150" />
                </div>
                <div class="auth-field">
                    <label for="teacherEmail">Email（之後用它登入）</label>
                    <input type="email" id="teacherEmail" name="email" placeholder="teacher@school.edu.tw" required />
                </div>
                <div class="auth-field">
                    <label for="teacherPassword">密碼</label>
                    <input type="password" id="teacherPassword" name="password" placeholder="請設定密碼" required />
                </div>
                <div class="auth-field">
                    <label for="teacherConfirmPassword">確認密碼</label>
                    <input type="password" id="teacherConfirmPassword" name="confirmPassword" placeholder="請再次輸入密碼" required />
                </div>
            `;

            footerHTML = `
                <div class="auth-footer">
                    <span>已經有帳號了？</span>
                    <button type="button" id="switchToLoginBtn" class="auth-link-btn">返回登入</button>
                </div>
            `;
        }

        const backRoleHTML = this.onBackToRoleSelect
            ? `<button type="button" id="backToRoleBtn" class="auth-back-role-btn">← 重新選擇身分</button>`
            : "";

        cardEl.innerHTML = `
            <div class="auth-header-row">
                <h2 class="auth-title">${headingText}</h2>
                ${backRoleHTML}
            </div>
            <form id="authLayerForm" class="auth-form" novalidate>
                <div class="auth-fields-scroll">
                    ${fieldsHTML}
                </div>
                <p id="authErrorMsg" class="auth-error-msg" role="alert"></p>
                <button type="submit" class="auth-submit-btn">${submitText}</button>
            </form>
            ${footerHTML}
        `;

        this.bindFormEvents();
    }

    bindFormEvents() {
        const formEl = document.getElementById("authLayerForm");
        const errorEl = document.getElementById("authErrorMsg");
        const toRegisterBtn = document.getElementById("switchToRegisterBtn");
        const toLoginBtn = document.getElementById("switchToLoginBtn");
        const backToRoleBtn = document.getElementById("backToRoleBtn");

        if (toRegisterBtn) {
            toRegisterBtn.addEventListener("click", () => {
                this.mode = "register";
                this.render();
            });
        }

        if (toLoginBtn) {
            toLoginBtn.addEventListener("click", () => {
                this.mode = "login";
                this.render();
            });
        }

        if (backToRoleBtn && this.onBackToRoleSelect) {
            backToRoleBtn.addEventListener("click", () => {
                this.onBackToRoleSelect();
            });
        }

        const submitBtn = formEl.querySelector(".auth-submit-btn");
        const val = (id) => document.getElementById(id)?.value ?? "";

        formEl.addEventListener("submit", async (e) => {
            e.preventDefault();
            errorEl.textContent = "";
            if (submitBtn.disabled) return;

            let task;
            if (this.mode === "login") {
                const email = val("loginAccount").trim();
                const password = val("loginPassword");
                if (!email || !password) {
                    errorEl.textContent = "請完整填寫 Email 與密碼。";
                    return;
                }
                task = async () => (await api.login(email, password)).user;
            } else if (this.role === "student") {
                const name = val("regName").trim();
                const email = val("regEmail").trim();
                const password = val("regPassword");
                if (!name || !email || !password || !val("regConfirmPassword")) {
                    errorEl.textContent = "請完整填寫所有註冊欄位。";
                    return;
                }
                if (password !== val("regConfirmPassword")) {
                    errorEl.textContent = "兩次輸入的密碼不一致。";
                    return;
                }
                task = async () => (await api.register(name, email, password)).user;
            } else {
                const name = val("teacherName").trim();
                const school = val("teacherSchool").trim();
                const note = val("teacherNote").trim();
                const email = val("teacherEmail").trim();
                const password = val("teacherPassword");
                if (!name || !school || !email || !password || !val("teacherConfirmPassword")) {
                    errorEl.textContent = "請完整填寫必填欄位。";
                    return;
                }
                if (password !== val("teacherConfirmPassword")) {
                    errorEl.textContent = "兩次輸入的密碼不一致。";
                    return;
                }
                const application_note = `任教學校：${school}${note ? "；" + note : ""}`;
                if (application_note.length > 255) {
                    errorEl.textContent = "學校與補充說明太長了。";
                    return;
                }
                task = async () => {
                    await api.registerTeacher({ username: name, email, password, application_note });
                    return null;
                };
            }

            const label = submitBtn.textContent;
            submitBtn.disabled = true;
            submitBtn.textContent = "請稍候…";
            try {
                const user = await task();
                if (user === null) {
                    const pendingModal = document.getElementById("teacherPendingModal");
                    pendingModal.classList.add("active");
                    pendingModal.setAttribute("aria-hidden", "false");
                    return;
                }
                const msg = await this.onSuccess({ role: this.role, mode: this.mode, user });
                if (typeof msg === "string" && msg) errorEl.textContent = msg;
            } catch (err) {
                errorEl.textContent = describeError(err);
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = label;
            }
        });
    }
}
