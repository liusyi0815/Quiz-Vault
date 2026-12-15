import { api, describeError } from "../api.js";
import { confirmBox, esc, toast, withBusy } from "./dom.js";

/**
 * 老師的「課程設定」視窗：
 *  ① 課程資料：改名稱與說明（F-03）
 *  ② 章節：改名、上下移動排序、刪除空章節、新增（F-05）
 *  ③ 修課學生：名單與移除（F-04；移除只刪修課紀錄，成績保留）
 */
export class CourseManager {
    constructor() {
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="cmModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box qe-box">
                    <h3 id="cmTitle">課程設定</h3>
                    <div id="cmBody" class="qe-body"></div>
                    <div class="modal-actions qe-actions">
                        <button type="button" class="btn-confirm" id="cmClose" style="width:100%">關閉</button>
                    </div>
                </div>
            </div>`
        );
        this.root = document.getElementById("cmModal");
        this.body = document.getElementById("cmBody");
        document.getElementById("cmClose").onclick = () => this.close();
    }

    close() {
        this.root.classList.remove("active");
        if (this.renamed) location.reload(); // 星球用課程名稱當標籤，改名後重新載入最簡單可靠
    }

    async open(course) {
        this.course = course;
        this.renamed = false;
        document.getElementById("cmTitle").textContent = `【${course.name}】課程設定`;
        this.body.innerHTML = `<p class="qe-muted">載入中…</p>`;
        this.root.classList.add("active");
        await this.load();
    }

    async load() {
        try {
            const [c, ch, st] = await Promise.all([
                api.course(this.course.course_id),
                api.chapters(this.course.course_id),
                api.courseStudents(this.course.course_id, { per_page: 100 }),
            ]);
            this.info = c.data;
            this.chapters = ch.data;
            this.students = st.data;
            this.studentTotal = st.meta?.total ?? st.data.length;
            this.render();
        } catch (err) {
            this.body.innerHTML = `<p class="qe-error">${esc(describeError(err))}</p>`;
        }
    }

    render() {
        const chRows = this.chapters.length
            ? this.chapters
                  .map(
                      (c, i) => `<div class="qe-row cm-ch" data-id="${c.chapter_id}">
                        <input class="cm-name" type="text" maxlength="100" value="${esc(c.name)}" aria-label="章節名稱" />
                        <small class="cm-count">${c.question_count ?? 0} 題</small>
                        <button type="button" class="exam-item-btn qe-small" data-up="${i}" ${i === 0 ? "disabled" : ""} aria-label="往上移">↑</button>
                        <button type="button" class="exam-item-btn qe-small" data-down="${i}" ${i === this.chapters.length - 1 ? "disabled" : ""} aria-label="往下移">↓</button>
                        <button type="button" class="exam-item-btn qe-small" data-rename="${c.chapter_id}">改名</button>
                        <button type="button" class="btn-cancel qe-small" data-delch="${c.chapter_id}" ${c.question_count ? 'title="章節裡還有題目，不能刪除"' : ""}>刪除</button>
                    </div>`
                  )
                  .join("")
            : `<p class="qe-muted">還沒有章節。</p>`;
        const stRows = this.students.length
            ? this.students
                  .map(
                      (s) => `<div class="qe-row"><span class="qe-text">${esc(s.username)}<small>　${esc(s.email)}・${esc((s.enrolled_at ?? "").slice(0, 10))} 加入</small></span>
                        <button type="button" class="btn-cancel qe-small" data-rmst="${s.user_id}" data-name="${esc(s.username)}">移出課程</button></div>`
                  )
                  .join("")
            : `<p class="qe-muted">還沒有學生修這門課。</p>`;
        this.body.innerHTML = `
            <section class="qe-sec">
                <h4>① 課程資料</h4>
                <form id="cmInfo" class="es-form" novalidate>
                    <label>課程名稱<input name="name" type="text" maxlength="100" value="${esc(this.info.name)}" required /></label>
                    <label>課程說明（選填）<input name="description" type="text" maxlength="1000" value="${esc(this.info.description ?? "")}" /></label>
                    <p id="cmInfoErr" class="qe-error" role="alert"></p>
                    <button type="submit" class="exam-item-btn" id="cmInfoSave" style="align-self:flex-start">儲存課程資料</button>
                </form>
            </section>
            <section class="qe-sec">
                <h4>② 章節（共 ${this.chapters.length} 個）</h4>
                ${chRows}
                <div class="qe-line">
                    <input id="cmNewCh" type="text" maxlength="100" placeholder="新章節名稱" />
                    <button type="button" class="exam-item-btn" id="cmAddCh">新增章節</button>
                </div>
            </section>
            <section class="qe-sec">
                <h4>③ 修課學生（共 ${this.studentTotal} 人）</h4>
                <p class="qe-muted">移出課程只會刪掉修課紀錄，他以前的作答與成績會保留。</p>
                ${stRows}
            </section>`;
        this.bind();
    }

    bind() {
        const $ = (id) => document.getElementById(id);
        $("cmInfo").onsubmit = (e) => {
            e.preventDefault();
            this.saveInfo();
        };
        this.body.querySelectorAll("[data-rename]").forEach((b) => (b.onclick = () => this.rename(+b.dataset.rename, b)));
        this.body.querySelectorAll("[data-delch]").forEach((b) => (b.onclick = () => this.deleteChapter(+b.dataset.delch)));
        this.body.querySelectorAll("[data-up]").forEach((b) => (b.onclick = () => this.move(+b.dataset.up, -1)));
        this.body.querySelectorAll("[data-down]").forEach((b) => (b.onclick = () => this.move(+b.dataset.down, 1)));
        this.body.querySelectorAll("[data-rmst]").forEach((b) => (b.onclick = () => this.removeStudent(+b.dataset.rmst, b.dataset.name)));
        $("cmAddCh").onclick = () => this.addChapter();
        $("cmNewCh").onkeydown = (e) => e.key === "Enter" && (e.preventDefault(), this.addChapter());
    }

    async saveInfo() {
        const f = document.getElementById("cmInfo").elements;
        const err = document.getElementById("cmInfoErr");
        err.textContent = "";
        const name = f.name.value.trim();
        const description = f.description.value.trim();
        if (!name) return void (err.textContent = "課程名稱不能空白");
        await withBusy(document.getElementById("cmInfoSave"), async () => {
            try {
                await api.updateCourse(this.course.course_id, { name, description: description || null });
                if (name !== this.info.name) this.renamed = true;
                this.info = { ...this.info, name, description };
                document.getElementById("cmTitle").textContent = `【${name}】課程設定`;
                toast(this.renamed ? "已儲存，關閉視窗後星球名稱會更新" : "課程資料已儲存", "success");
            } catch (e) {
                err.textContent = describeError(e);
            }
        });
    }

    async rename(id, btn) {
        const input = btn.closest(".cm-ch").querySelector(".cm-name");
        const name = input.value.trim();
        if (!name) return toast("章節名稱不能空白", "error");
        try {
            await api.updateChapter(id, { name });
            toast("章節已改名", "success");
            await this.load();
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    async move(i, dir) {
        const ids = this.chapters.map((c) => c.chapter_id);
        const j = i + dir;
        if (j < 0 || j >= ids.length) return;
        [ids[i], ids[j]] = [ids[j], ids[i]];
        try {
            await api.reorderChapters(this.course.course_id, ids);
            await this.load();
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    async deleteChapter(id) {
        const c = this.chapters.find((x) => x.chapter_id === id);
        if (c?.question_count) return toast(`「${c.name}」裡還有 ${c.question_count} 題（含停用的），不能刪除。`, "error", 5000);
        if (!(await confirmBox(`要刪除章節「${c?.name ?? ""}」嗎？`, { okText: "刪除", danger: true }))) return;
        try {
            await api.deleteChapter(id);
            toast("章節已刪除", "success");
            await this.load();
        } catch (e) {
            toast(e.code === "CHAPTER_NOT_EMPTY" ? "章節裡還有題目（含停用的），不能刪除。" : describeError(e), "error", 5000);
        }
    }

    async addChapter() {
        const input = document.getElementById("cmNewCh");
        const name = input.value.trim();
        if (!name) return input.focus();
        try {
            await api.createChapter(this.course.course_id, name);
            toast("章節已新增", "success");
            await this.load();
            document.getElementById("cmNewCh").focus();
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    async removeStudent(userId, name) {
        if (!(await confirmBox(`要把「${name}」移出這門課嗎？他以前的作答與成績會保留，之後也可以自己再加入。`, { okText: "移出", danger: true }))) return;
        try {
            await api.removeStudent(this.course.course_id, userId);
            toast(`已把 ${name} 移出課程`, "success");
            await this.load();
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }
}
