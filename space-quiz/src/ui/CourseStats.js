import { api, describeError } from "../api.js";
import { esc } from "./dom.js";

const TYPES = { single: "單選", multiple: "多選", truefalse: "是非", short: "簡答" };

/**
 * 老師的「題目與章節分析」（F-15）：
 *  - 章節弱點：全班在各章節的答對率，由低到高
 *  - 各題答對率：由低到高，最難（或可能出錯）的題目在最上面；可以只看某一份考卷
 * 只算已評分完成的作答。
 */
export class CourseStats {
    constructor() {
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="csModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box qe-box">
                    <h3 id="csTitle">題目與章節分析</h3>
                    <div id="csBody" class="qe-body"></div>
                    <div class="modal-actions qe-actions">
                        <button type="button" class="btn-confirm" id="csClose" style="width:100%">關閉</button>
                    </div>
                </div>
            </div>`
        );
        this.root = document.getElementById("csModal");
        this.body = document.getElementById("csBody");
        document.getElementById("csClose").onclick = () => this.root.classList.remove("active");
    }

    /** @param {{course_id:number,name:string}} course @param {{id:number,title:string,status:string}[]} exams */
    async open(course, exams) {
        this.course = course;
        this.exams = exams.filter((e) => e.status !== "draft");
        this.examId = "";
        document.getElementById("csTitle").textContent = `【${course.name}】題目與章節分析`;
        this.body.innerHTML = `<p class="qe-muted">載入中…</p>`;
        this.root.classList.add("active");
        try {
            this.chapters = (await api.courseChapterStats(course.course_id)).data.chapters ?? [];
            await this.loadQuestions();
            this.render();
        } catch (err) {
            this.body.innerHTML = `<p class="qe-error">${esc(describeError(err))}</p>`;
        }
    }

    async loadQuestions() {
        const r = await api.courseQuestionStats(this.course.course_id, { exam_id: this.examId || undefined, per_page: 50 });
        this.questions = r.data;
        this.qTotal = r.meta?.total ?? r.data.length;
    }

    bar(pct) {
        return `<span class="cs-bar" aria-hidden="true"><i style="width:${Math.max(0, Math.min(100, pct))}%" class="${pct < 60 ? "weak" : ""}"></i></span>`;
    }

    render() {
        const chs = this.chapters.filter((c) => c.total > 0);
        const chHtml = chs.length
            ? chs.map((c) => `<div class="cs-row"><span class="cs-name">${esc(c.name)}</span>${this.bar(c.correct_rate)}<span class="cs-pct">${Math.round(c.correct_rate)}%</span><small class="cs-n">${c.correct}/${c.total} 題次</small></div>`).join("")
            : `<p class="qe-muted">還沒有評分完成的作答，等學生交卷（簡答題評完分）後就會出現。</p>`;
        const qHtml = this.questions.length
            ? this.questions
                  .map(
                      (q, i) => `<div class="cs-q">
                        <div class="cs-q-head"><span class="qe-type">${TYPES[q.type] ?? q.type}</span><span class="cs-q-text">${i + 1}. ${esc(q.content)}</span></div>
                        <div class="cs-row">${this.bar(q.correct_rate)}<span class="cs-pct">${Math.round(q.correct_rate)}%</span><small class="cs-n">${q.correct}/${q.answered} 人次答對・${esc(q.chapter?.name ?? "")}</small></div>
                      </div>`
                  )
                  .join("")
            : `<p class="qe-muted">${this.examId ? "這份考卷還沒有評分完成的作答。" : "還沒有評分完成的作答。"}</p>`;
        this.body.innerHTML = `
            <section class="qe-sec">
                <h4>章節弱點（全班，由弱到強）</h4>
                ${chHtml}
            </section>
            <section class="qe-sec">
                <div class="qe-line" style="justify-content:space-between">
                    <h4 style="margin:0">各題答對率（最低的在最上面）</h4>
                    <select id="csExam" aria-label="只看某份考卷"><option value="">全部考卷</option>${this.exams.map((e) => `<option value="${e.id}" ${String(this.examId) === String(e.id) ? "selected" : ""}>${esc(e.title)}</option>`).join("")}</select>
                </div>
                <p class="qe-muted">答對率特別低的題目，可能是太難，也可能是題目或正解設錯了，值得檢查一下。${this.qTotal > this.questions.length ? `（顯示最低的 ${this.questions.length} 題，共 ${this.qTotal} 題）` : ""}</p>
                ${qHtml}
            </section>`;
        document.getElementById("csExam").onchange = async (e) => {
            this.examId = e.target.value;
            try {
                await this.loadQuestions();
                this.render();
            } catch (err) {
                this.body.insertAdjacentHTML("beforeend", `<p class="qe-error">${esc(describeError(err))}</p>`);
            }
        };
    }
}
