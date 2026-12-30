import { api, describeError } from "../api.js";
import { barRows, histogram } from "./charts.js";
import { esc } from "./dom.js";

const TYPES = { single: "單選", multiple: "多選", truefalse: "是非", short: "簡答" };
const WEAK = 60;   // 答對率低於這個百分比，用紅色標出來

/**
 * 老師的「統計圖表」（F-15）：
 *  - 各考卷平均得分率：點一份考卷，下面全部只看那一份
 *  - 平均、及格率、最高、最低，以及成績分布圖
 *  - 章節答對率、各題答對率：由低到高
 * 只算已評分完成的作答；分數一律換算成得分率（得分 ÷ 配分總和），不同滿分的考卷才能比較。
 */
export class CourseStats {
    constructor() {
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="csModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box qe-box">
                    <h3 id="csTitle">統計圖表</h3>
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
        document.getElementById("csTitle").textContent = `【${course.name}】統計圖表`;
        this.body.innerHTML = `<p class="qe-muted">載入中…</p>`;
        this.root.classList.add("active");
        try {
            const stats = await Promise.all(this.exams.map((e) => api.examStats(e.id)));
            if (this.course !== course) return;                 // 等待時已經改看別門課
            this.examStats = stats.map((r) => r.data);
            await this.select("");
        } catch (err) {
            this.body.innerHTML = `<p class="qe-error">${esc(describeError(err))}</p>`;
        }
    }

    /** 只看某份考卷（空字串＝全部） */
    async select(examId) {
        const id = String(examId);
        this.pending = id;
        this.body.classList.add("ch-loading");
        try {
            const query = { exam_id: id || undefined };
            const [chapters, questions] = await Promise.all([
                api.courseChapterStats(this.course.course_id, query),
                api.courseQuestionStats(this.course.course_id, { ...query, per_page: 50 }),
            ]);
            if (this.pending !== id) return;                    // 又點了別份考卷，丟掉舊結果
            this.examId = id;
            this.chapters = chapters.data.chapters ?? [];
            this.questions = questions.data;
            this.qTotal = questions.meta?.total ?? questions.data.length;
            this.render();
        } finally {
            if (this.pending === id) this.body.classList.remove("ch-loading");
        }
    }

    /** 目前範圍（全部或一份考卷）的總計，都換算成得分率 */
    summary() {
        const inScope = this.examStats.filter((s) => !this.examId || String(s.exam_id) === this.examId);
        const list = inScope.filter((s) => s.attempts > 0 && s.total_points > 0);
        const n = list.reduce((sum, s) => sum + s.attempts, 0);
        const pct = (s, v) => (v / s.total_points) * 100;
        const one = this.examId ? list[0] : null;
        return {
            n,
            waiting: inScope.reduce((sum, s) => sum + s.pending_attempts, 0),
            avg: n ? list.reduce((sum, s) => sum + pct(s, s.avg_score) * s.attempts, 0) / n : null,
            pass: n ? list.reduce((sum, s) => sum + s.pass_rate * s.attempts, 0) / n : null,
            max: n ? Math.max(...list.map((s) => pct(s, s.max_score))) : null,
            min: n ? Math.min(...list.map((s) => pct(s, s.min_score))) : null,
            passPct: one ? pct(one, one.pass_score) : null,
            bins: Array.from({ length: 10 }, (_, i) => ({
                from: i * 10,
                to: i === 9 ? 100 : i * 10 + 9,
                count: list.reduce((sum, s) => sum + (s.histogram?.[i]?.count ?? 0), 0),
            })),
        };
    }

    render() {
        const s = this.summary();
        const p = (v) => (v === null ? "—" : `${Math.round(v)}%`);
        const compared = this.examStats.filter((e) => e.attempts > 0 && e.total_points > 0);
        const chapters = this.chapters.filter((c) => c.total > 0);

        const compareHtml = compared.length > 1
            ? `<section class="qe-sec">
                <h4>各考卷平均得分率</h4>
                <div class="ch-card">${barRows(
                    compared.map((e) => ({
                        key: e.exam_id,
                        name: e.title,
                        pct: (e.avg_score / e.total_points) * 100,
                        detail: `${e.attempts} 份・及格率 ${Math.round(e.pass_rate)}%`,
                        current: String(e.exam_id) === this.examId,
                    })),
                    { pickable: true }
                )}</div>
                <p class="qe-muted">點一份考卷，下面就只看那一份；再點一次回到全部。</p>
            </section>`
            : "";

        const chapterHtml = chapters.length
            ? `<div class="ch-card">${barRows(chapters.map((c) => ({ name: c.name, pct: c.correct_rate, detail: `答對 ${c.correct}／${c.total} 題次` })), { weakBelow: WEAK })}</div>
               <p class="qe-muted">低於 ${WEAK}% 的章節用紅色標示。</p>`
            : `<p class="qe-muted">還沒有評分完成的作答。</p>`;

        const questionHtml = this.questions.length
            ? `<div class="ch-card">${barRows(
                this.questions.map((q, i) => ({
                    name: `${i + 1}. ${q.content}`,
                    pct: q.correct_rate,
                    detail: `${TYPES[q.type] ?? q.type}・${q.chapter?.name ?? ""}・${q.correct}／${q.answered} 人次答對`,
                })),
                { weakBelow: WEAK }
            )}</div>`
            : `<p class="qe-muted">${this.examId ? "這份考卷還沒有評分完成的作答。" : "還沒有評分完成的作答。"}</p>`;

        this.body.innerHTML = `
            ${compareHtml}
            <div class="qe-line ch-filter">
                <label for="csExam">看哪份考卷</label>
                <select id="csExam"><option value="">全部考卷</option>${this.exams.map((e) => `<option value="${e.id}" ${this.examId === String(e.id) ? "selected" : ""}>${esc(e.title)}</option>`).join("")}</select>
            </div>
            <div class="result-stat-card ch-kpis">
                <div class="result-stat-item"><p>已評分作答</p><span>${s.n} 份</span></div>
                <div class="result-stat-item"><p>平均得分率</p><span>${p(s.avg)}</span></div>
                <div class="result-stat-item"><p>及格率</p><span>${p(s.pass)}</span></div>
                <div class="result-stat-item"><p>最高／最低</p><span>${s.n ? `${Math.round(s.max)}／${Math.round(s.min)}%` : "—"}</span></div>
            </div>
            <section class="qe-sec">
                <h4>成績分布</h4>
                ${s.n ? `<div class="ch-card" id="csHist"></div>` : `<p class="qe-muted">還沒有評分完成的作答，等學生交卷（簡答題評完分）後就會出現。</p>`}
                ${s.waiting ? `<p class="qe-muted">還有 ${s.waiting} 份等待評分，沒有算進來。</p>` : ""}
            </section>
            <section class="qe-sec">
                <h4>章節答對率（由弱到強）</h4>
                ${chapterHtml}
            </section>
            <section class="qe-sec">
                <h4>各題答對率（最低的在最上面）</h4>
                <p class="qe-muted">答對率特別低的題目，可能是太難，也可能是題目或正解設錯了，值得檢查一下。${this.qTotal > this.questions.length ? `（顯示最低的 ${this.questions.length} 題，共 ${this.qTotal} 題）` : ""}</p>
                ${questionHtml}
            </section>`;

        const hist = document.getElementById("csHist");
        if (hist) histogram(hist, s.bins, { passPct: s.passPct });

        const pick = (id) =>
            this.select(id).catch((err) => {
                document.getElementById("csExam").value = this.examId;
                this.body.insertAdjacentHTML("afterbegin", `<p class="qe-error" role="alert">${esc(describeError(err))}</p>`);
            });
        document.getElementById("csExam").onchange = (e) => pick(e.target.value);
        this.body.querySelectorAll(".ch-row[data-key]").forEach((row) => {
            row.onclick = () => pick(row.dataset.key === this.examId ? "" : row.dataset.key);
        });
    }
}
