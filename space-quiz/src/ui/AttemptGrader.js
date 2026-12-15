import { api, describeError } from "../api.js";
import { esc, toast, withBusy } from "./dom.js";

const TYPES = { single: "單選", multiple: "多選", truefalse: "是非", short: "簡答" };

/**
 * 老師看單份作答的明細，並替簡答題打分數（F-13）。
 * 客觀題只顯示學生選了什麼、對不對；簡答題顯示學生寫的內容與「給分」欄位（0 ~ 該題配分）。
 */
export class AttemptGrader {
    /** @param {{ onChanged?: () => void }} hooks 有存過分數時，關閉視窗會通知外面重新整理列表 */
    constructor(hooks = {}) {
        this.hooks = hooks;
        this.changed = false;
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="agModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box qe-box">
                    <h3 id="agTitle">作答明細</h3>
                    <div id="agSummary" class="ag-summary"></div>
                    <div id="agBody" class="qe-body"></div>
                    <div class="modal-actions qe-actions">
                        <button type="button" class="btn-confirm" id="agClose" style="width:100%">關閉</button>
                    </div>
                </div>
            </div>`
        );
        this.root = document.getElementById("agModal");
        this.body = document.getElementById("agBody");
        document.getElementById("agClose").onclick = () => this.close();
    }

    close() {
        this.root.classList.remove("active");
        if (this.changed) this.hooks.onChanged?.();
        this.changed = false;
    }

    async open(attemptId, who) {
        this.attemptId = attemptId;
        document.getElementById("agTitle").textContent = `${who} 的作答`;
        document.getElementById("agSummary").textContent = "";
        this.body.innerHTML = `<p class="qe-note">載入中…</p>`;
        this.root.classList.add("active");
        await this.load();
    }

    async load() {
        try {
            const r = await api.result(this.attemptId);
            this.render(r.data ?? r);
        } catch (err) {
            this.body.innerHTML = `<p class="qe-note" style="color:#ff8a95">${esc(describeError(err))}</p>`;
        }
    }

    render(r) {
        const pending = (r.answers ?? []).filter((a) => a.type === "short" && a.is_correct === null).length;
        document.getElementById("agSummary").innerHTML =
            `總分 <b>${esc(r.total_score)}</b>・${r.status === "graded" ? "已評完" : `還有 <b>${pending}</b> 題簡答題等你給分`}`;
        this.body.innerHTML = (r.answers ?? [])
            .map((a, i) => (a.type === "short" ? this.shortHtml(a, i) : this.objectiveHtml(a, i)))
            .join("") || `<p class="qe-note">這份作答沒有題目。</p>`;
        this.body.querySelectorAll("[data-grade]").forEach((btn) => {
            btn.onclick = () => this.saveScore(btn);
        });
    }

    head(a, i) {
        return `<div class="ag-q-head"><span class="qe-type">${TYPES[a.type] ?? a.type}</span><b>${i + 1}.</b> ${esc(a.content)}<span class="ag-pts">${esc(a.score)} 分</span></div>`;
    }

    objectiveHtml(a, i) {
        const mine = new Set(a.my_option_ids ?? []);
        const opts = (a.options ?? [])
            .map((o) => `<li class="${o.is_correct ? "ag-ok" : ""}${mine.has(o.option_id) && !o.is_correct ? " ag-wrong" : ""}">${mine.has(o.option_id) ? "▶ " : "　"}${esc(o.content)}${o.is_correct ? "（正解）" : ""}</li>`)
            .join("");
        return `<div class="ag-q">${this.head(a, i)}<ul class="ag-opts">${opts}</ul>
            <div class="ag-result ${a.is_correct ? "good" : "bad"}">${a.is_correct ? "答對" : "答錯"}，得 ${esc(a.score_awarded)} 分</div></div>`;
    }

    shortHtml(a, i) {
        const text = (a.answer_text ?? "").trim();
        return `<div class="ag-q">${this.head(a, i)}
            <div class="ag-answer">${text ? esc(text) : "<i>（學生沒有作答）</i>"}</div>
            <div class="ag-grade">
                <label>給分（0 ~ ${esc(a.score)}）
                    <input type="number" min="0" max="${esc(a.score)}" step="0.5" value="${a.is_correct === null ? "" : esc(a.score_awarded)}" placeholder="輸入分數" data-score-for="${a.question_id}" />
                </label>
                <button type="button" class="btn-confirm" data-grade="${a.question_id}" data-max="${esc(a.score)}">儲存分數</button>
                <span class="ag-state">${a.is_correct === null ? "待評分" : "已評：" + esc(a.score_awarded) + " 分"}</span>
            </div>
            <p class="ag-err" role="alert"></p></div>`;
    }

    async saveScore(btn) {
        const qid = btn.dataset.grade;
        const box = btn.closest(".ag-q");
        const input = box.querySelector(`[data-score-for="${qid}"]`);
        const err = box.querySelector(".ag-err");
        err.textContent = "";
        const v = input.value.trim();
        const n = Number(v);
        if (v === "" || Number.isNaN(n)) return void (err.textContent = "請輸入分數");
        if (n < 0 || n > Number(btn.dataset.max)) return void (err.textContent = `分數要在 0 ~ ${btn.dataset.max} 之間`);
        await withBusy(btn, async () => {
            try {
                await api.gradeAnswer(this.attemptId, qid, n);
                this.changed = true;
                toast("分數已儲存", "success");
                await this.load();
            } catch (e) {
                err.textContent = describeError(e);
            }
        });
    }
}
