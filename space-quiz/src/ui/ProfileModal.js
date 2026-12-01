import { api, describeError } from "../api.js";
import { confirmBox, esc, toast, withBusy } from "./dom.js";

/** 點小人開啟：看與修改姓名／Email、修改密碼、已修課程、登出 */
export class ProfileModal {
    /** @param {{ getCourses: () => string[] }} hooks */
    constructor(hooks) {
        this.hooks = hooks;
        document.body.insertAdjacentHTML(
            "beforeend",
            `
            <div id="studentInfoModal" class="modal-overlay">
                <div class="modal-box profile-box">
                    <h3>${hooks.role === "teacher" ? "教師個人檔案" : "學生個人檔案"}</h3>
                    <form id="profileForm" class="profile-form" novalidate>
                        <label class="auth-field"><span>姓名</span><input id="editStudentName" type="text" maxlength="50" /></label>
                        <label class="auth-field"><span>Email（登入帳號）</span><input id="editStudentEmail" type="email" maxlength="100" /></label>
                        <p class="profile-line">身份：<span>${hooks.role === "teacher" ? "Teacher（教師）" : "Student（學生）"}</span></p>
                        <p class="profile-line">${hooks.role === "teacher" ? "開設課程" : "已修課程"}：<span id="profileCourses"></span></p>
                        <p id="profileError" class="auth-error" role="alert"></p>
                        <div class="modal-actions">
                            <button type="button" class="btn-cancel" id="closeInfoBtn">關閉</button>
                            <button type="submit" class="btn-confirm" id="saveInfoBtn">儲存資料</button>
                        </div>
                    </form>
                    <details class="profile-pw">
                        <summary>修改密碼</summary>
                        <form id="pwForm" novalidate>
                            <label class="auth-field"><span>目前的密碼</span><input id="pwOld" type="password" autocomplete="current-password" /></label>
                            <label class="auth-field"><span>新密碼（至少 8 個字元）</span><input id="pwNew" type="password" autocomplete="new-password" /></label>
                            <p id="pwError" class="auth-error" role="alert"></p>
                            <div class="modal-actions"><button type="submit" class="btn-confirm" id="pwSubmit">更改密碼</button></div>
                        </form>
                    </details>
                    <button type="button" class="auth-link" id="logoutBtn">登出</button>
                    <button type="button" class="auth-link danger-link" id="deleteAccountBtn">註銷帳號</button>
                    <p id="deleteError" class="auth-error" role="alert"></p>
                </div>
            </div>`
        );
        this.root = document.getElementById("studentInfoModal");
        this.err = document.getElementById("profileError");

        document.getElementById("closeInfoBtn").addEventListener("click", () => this.close());
        document.getElementById("profileForm").addEventListener("submit", (e) => {
            e.preventDefault();
            this.save();
        });
        document.getElementById("pwForm").addEventListener("submit", (e) => {
            e.preventDefault();
            this.changePassword();
        });
        document.getElementById("deleteAccountBtn").addEventListener("click", () => this.deleteAccount());
        document.getElementById("logoutBtn").addEventListener("click", async () => {
            await api.logout().catch(() => {});
            location.reload();
        });
    }

    open(user) {
        this.user = user;
        document.getElementById("editStudentName").value = user.username;
        document.getElementById("editStudentEmail").value = user.email;
        document.getElementById("profileCourses").textContent = this.hooks.getCourses().join("、") || (this.hooks.role === "teacher" ? "（還沒有開設任何課程）" : "（還沒有加入任何課程）");
        this.err.textContent = "";
        document.getElementById("pwError").textContent = "";
        document.getElementById("deleteError").textContent = "";
        this.root.classList.add("active");
    }
    close() {
        this.root.classList.remove("active");
    }

    async save() {
        const username = document.getElementById("editStudentName").value.trim();
        const email = document.getElementById("editStudentEmail").value.trim();
        if (!username || !email) {
            this.err.textContent = "姓名與 Email 不得為空";
            return;
        }
        const changes = {};
        if (username !== this.user.username) changes.username = username;
        if (email.toLowerCase() !== this.user.email) changes.email = email;
        if (!Object.keys(changes).length) {
            this.err.textContent = "";
            return this.close();
        }
        await withBusy(document.getElementById("saveInfoBtn"), async () => {
            try {
                Object.assign(this.user, await api.updateMe(changes));
                this.close();
                toast("個人資料已更新", "success");
            } catch (err) {
                this.err.textContent = err.code === "EMAIL_TAKEN" ? "這個 Email 已經有人使用" : describeError(err);
            }
        });
    }

    async changePassword() {
        const oldPw = document.getElementById("pwOld").value;
        const newPw = document.getElementById("pwNew").value;
        const err = document.getElementById("pwError");
        await withBusy(document.getElementById("pwSubmit"), async () => {
            try {
                await api.changePassword(oldPw, newPw);
                err.textContent = "";
                document.getElementById("pwForm").reset();
                this.close();
                toast("密碼已更新", "success");
            } catch (e) {
                err.textContent = e.code === "WRONG_PASSWORD" ? "目前的密碼不正確" : describeError(e);
            }
        });
    }

    /** 註銷帳號：兩次確認後才真正刪除（後端會把資料庫裡的帳號一併移除） */
    async deleteAccount() {
        const err = document.getElementById("deleteError");
        err.textContent = "";
        if (!(await confirmBox("此操作會註銷你的帳號，並同步在資料庫移除帳號", { okText: "繼續", danger: true }))) return;
        if (!(await confirmBox("你確認要註銷帳號嗎? 此操作會註銷帳號。", { okText: "確認註銷", cancelText: "我再想想", image: "/milk-dragon.png", danger: true }))) return;
        await withBusy(document.getElementById("deleteAccountBtn"), async () => {
            try {
                await api.deleteMe();
                this.close();
                alertDone();
            } catch (e) {
                err.textContent = e.code === "TEACHER_HAS_DATA" || e.code === "CANNOT_DELETE_ADMIN" ? e.message : describeError(e);
            }
        });
    }
}

function alertDone() {
    toast("帳號已註銷", "success");
    setTimeout(() => location.reload(), 1200);
}
