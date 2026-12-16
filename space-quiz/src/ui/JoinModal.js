import { api, describeError } from "../api.js";
import { esc, toast, confirmBox } from "./dom.js";

/** 「加入課程」：搜尋課程名稱 → 按「加入」。後端是以課程 ID 加入，所以這裡列出可加入的課程讓學生挑。已加入的課程可按「退選」。 */
export class JoinModal {
    /** @param {{ getJoinedIds: () => Set<number>, onJoined: (course) => void, onUnenrolled: (courseId: number) => void }} hooks */
    constructor(hooks) {
        this.hooks = hooks;
        document.body.insertAdjacentHTML(
            "beforeend",
            `
            <div id="joinModal" class="modal-overlay">
                <div class="modal-box join-box">
                    <h3>加入新課程</h3>
                    <input type="search" id="courseSearchInput" placeholder="輸入課程名稱搜尋" autocomplete="off" />
                    <div id="courseResults" class="join-results" aria-live="polite"></div>
                    <div class="modal-actions">
                        <button class="btn-cancel" id="closeModalBtn" type="button">關閉</button>
                    </div>
                </div>
            </div>`
        );
        this.root = document.getElementById("joinModal");
        this.input = document.getElementById("courseSearchInput");
        this.results = document.getElementById("courseResults");

        document.getElementById("closeModalBtn").addEventListener("click", () => this.close());
        let timer = null;
        this.input.addEventListener("input", () => {
            clearTimeout(timer);
            timer = setTimeout(() => this.search(), 250);
        });
        this.results.addEventListener("click", (e) => {
            const joinBtn = e.target.closest("button[data-course-id]");
            if (joinBtn) {
                this.join(Number(joinBtn.dataset.courseId), joinBtn);
                return;
            }
            const leaveBtn = e.target.closest("button[data-leave-id]");
            if (leaveBtn) this.leave(Number(leaveBtn.dataset.leaveId), leaveBtn.dataset.courseName, leaveBtn);
        });
    }

    open() {
        this.root.classList.add("active");
        this.input.value = "";
        this.search();
        this.input.focus();
    }
    close() {
        this.root.classList.remove("active");
    }

    async search() {
        const q = this.input.value.trim();
        this.results.innerHTML = `<p class="join-empty">搜尋中…</p>`;
        try {
            const { data } = await api.courses({ q, per_page: 30 });
            const joined = this.hooks.getJoinedIds();
            if (this.input.value.trim() !== q) return; // 已經輸入了新的關鍵字，丟掉舊結果
            this.results.innerHTML = data.length
                ? data
                      .map((c) => {
                          const done = joined.has(c.course_id) || c.enrolled;
                          return `<div class="join-row">
                              <div><strong>${esc(c.name)}</strong><small>授課老師：${esc(c.teacher.username)}</small></div>
                              ${done
                                  ? `<span class="join-actions"><span class="join-done">已加入</span><button type="button" class="join-leave" data-leave-id="${c.course_id}" data-course-name="${esc(c.name)}">退選</button></span>`
                                  : `<button type="button" data-course-id="${c.course_id}">加入</button>`}
                          </div>`;
                      })
                      .join("")
                : `<p class="join-empty">找不到符合的課程</p>`;
        } catch (err) {
            this.results.innerHTML = `<p class="join-empty">${esc(describeError(err))}</p>`;
        }
    }

    async join(courseId, btn) {
        btn.disabled = true;
        try {
            await api.enroll(courseId);
            const { data } = await api.courses({ mine: 1, per_page: 100 });
            const course = data.find((c) => c.course_id === courseId);
            this.close();
            toast(`已加入【${course?.name ?? "課程"}】`, "success");
            if (course) this.hooks.onJoined(course);
        } catch (err) {
            if (err.code === "ALREADY_ENROLLED") {
                toast("你已經加入這門課了");
                this.search();
            } else {
                toast(describeError(err), "error");
                btn.disabled = false;
            }
        }
    }

    async leave(courseId, name, btn) {
        const label = name || "這門課";
        if (!(await confirmBox(`確定要退選【${label}】嗎？退選後這門課的星球會從宇宙中移除；你先前的作答與成績仍會保留，之後也可以再加入。`, { title: "退選課程", okText: "退選", danger: true }))) return;
        btn.disabled = true;
        try {
            await api.unenroll(courseId);
            toast(`已退選【${label}】`, "success");
            this.hooks.onUnenrolled?.(courseId);
            this.search(); // 重新整理清單：按鈕變回「加入」
        } catch (err) {
            toast(describeError(err), "error");
            btn.disabled = false;
        }
    }
}
