import { api, describeError } from "../api.js";
import { esc, toast } from "./dom.js";

/** 「加入課程」：搜尋課程名稱 → 按「加入」。後端是以課程 ID 加入，所以這裡列出可加入的課程讓學生挑。 */
export class JoinModal {
    /** @param {{ getJoinedIds: () => Set<number>, onJoined: (course) => void }} hooks */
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
            const btn = e.target.closest("button[data-course-id]");
            if (btn) this.join(Number(btn.dataset.courseId), btn);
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
                              ${done ? `<span class="join-done">已加入</span>` : `<button type="button" data-course-id="${c.course_id}">加入</button>`}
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
}
