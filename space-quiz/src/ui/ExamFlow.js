import { api, describeError } from "../api.js";
import { trendLine } from "./charts.js";
import { esc, formatDateTime, formatScore, toast, withBusy, confirmBox } from "./dom.js";

const TYPE_LABEL = { single: "單選題", multiple: "多選題", truefalse: "是非題", short: "簡答題" };
const STATUS_LABEL = { in_progress: "作答中", submitted: "等待老師評分", graded: "已批改" };

const optionTexts = (options, ids) => (options ?? []).filter((o) => ids.includes(o.option_id)).map((o) => o.content);

function passBadge(passed) {
    if (passed === true) return `<span class="rs-badge ok">及格</span>`;
    if (passed === false) return `<span class="rs-badge bad">不及格</span>`;
    return `<span class="rs-badge wait">待評分</span>`;
}

const TYPING_DELAY = 800;     // 簡答題：停止打字多久後自動儲存
const RETRY_DELAY = 5000;     // 自動儲存失敗後多久再試一次

/**
 * 考試清單（鉛筆）→ 作答 → 交卷結果，以及成績與解析（書本）。
 * 所有規則（時間、次數、答案可見度）都以後端回應為準：這裡只負責顯示與送出。
 */
export class ExamFlow {
    /** @param {{ onChanged: (courseId: number) => void }} hooks 作答或交卷後通知主畫面更新 HUD */
    constructor(hooks) {
        this.hooks = hooks;
        document.body.insertAdjacentHTML(
            "beforeend",
            `
            <div id="examSelectModal" class="quiz-modal-overlay">
                <div class="quiz-box quiz-list">
                    <h3 id="examSelectTitle">選擇考試場次</h3>
                    <div id="examListContainer" class="exam-list"></div>
                    <div class="modal-actions" style="margin-top: 20px;">
                        <button class="btn-cancel" id="closeExamSelectBtn" style="width: 100%;">返回星球表面</button>
                    </div>
                </div>
            </div>

            <div id="quizModal" class="quiz-modal-overlay">
                <div class="quiz-box quiz-wide">
                    <div class="quiz-head">
                        <h3 id="quizSubjectTitle">線上測驗</h3>
                        <span id="quizSaveState" class="quiz-save" role="status"></span>
                        <span id="quizTimer" class="quiz-timer" aria-live="off">--:--</span>
                    </div>
                    <div id="quizContainer"></div>
                    <div class="modal-actions quiz-actions" id="quizActions" style="margin-top: 20px;">
                        <button class="btn-cancel" id="closeQuizBtn" type="button">先離開（可稍後繼續）</button>
                        <button class="btn-cancel" id="prevQuizBtn" type="button">上一題</button>
                        <button class="btn-confirm" id="nextQuizBtn" type="button">下一題</button>
                    </div>
                </div>
            </div>

            <div id="resultModal" class="quiz-modal-overlay">
                <div class="result-box">
                    <h3 id="resultModalTitle">學習成績與錯題解析</h3>
                    <div id="resultContentContainer"></div>
                    <div class="modal-actions" style="margin-top: 20px;">
                        <button class="btn-confirm" id="closeResultBtn" style="width: 100%;">關閉視窗</button>
                    </div>
                </div>
            </div>`
        );
        this.$ = (id) => document.getElementById(id);

        this.$("closeExamSelectBtn").addEventListener("click", () => this.$("examSelectModal").classList.remove("active"));
        this.$("closeResultBtn").addEventListener("click", () => this.$("resultModal").classList.remove("active"));
        this.$("closeQuizBtn").addEventListener("click", () => this.leaveQuiz());
        this.$("prevQuizBtn").addEventListener("click", () => this.go(this.qIndex - 1));
        this.$("nextQuizBtn").addEventListener("click", () => this.onNext());

        const qc = this.$("quizContainer");
        qc.addEventListener("change", (e) => this.onAnswerInput(e, 0));
        qc.addEventListener("input", (e) => e.target.matches("textarea") && this.onAnswerInput(e, TYPING_DELAY));
        window.addEventListener("pagehide", () => this.saveBeforeUnload());
        window.addEventListener("online", () => this.isWorking() && this.dirtyQuestions().length && this.autoSave());
        window.addEventListener("beforeunload", (e) => {
            if (this.saveFailed && this.isWorking() && this.dirtyQuestions().length) e.preventDefault();   // 真的存不進去時才攔住使用者
        });
        qc.addEventListener("click", (e) => {
            const chip = e.target.closest("[data-goto]");
            if (chip) this.go(Number(chip.dataset.goto));
        });
        this.$("examListContainer").addEventListener("click", (e) => {
            const card = e.target.closest(".exam-item-card:not(.disabled)");
            if (card) this.startOrResume(this.exams.find((x) => x.exam_id === Number(card.dataset.examId)));
        });
        this.$("resultContentContainer").addEventListener("click", (e) => {
            const bm = e.target.closest("[data-bm]");
            if (bm) return this.toggleBookmark(Number(bm.dataset.bm), bm.dataset.on === "1");
            const save = e.target.closest("[data-bm-save]");
            if (save) return this.saveNote(Number(save.dataset.bmSave));
            const row = e.target.closest("[data-attempt-id]");
            if (row) return this.showAttemptDetail(Number(row.dataset.attemptId));
            if (e.target.closest("[data-back-list]")) {
                this.detailAttemptId = null;
                this.renderResultList();
            }
        });
    }

    // ================================================================ 考試清單

    async openExamList(course) {
        this.course = course;
        this.$("examSelectTitle").textContent = `【${course.name}】可考測驗列表`;
        const box = this.$("examListContainer");
        box.innerHTML = `<p class="rs-empty">載入中…</p>`;
        this.$("examSelectModal").classList.add("active");
        try {
            const { data } = await api.exams({ course_id: course.course_id, per_page: 100 });
            this.exams = data;
            box.innerHTML = data.length
                ? data.map((e) => this.examCard(e)).join("")
                : `<p class="rs-empty">這門課目前沒有已發佈的測驗</p>`;
        } catch (err) {
            box.innerHTML = `<p class="rs-empty">${esc(describeError(err))}</p>`;
        }
    }

    examCard(e) {
        const m = e.my_attempts;
        let action = "";
        let enabled = false;
        if (m.in_progress_attempt_id) {
            action = "繼續作答 ➔";
            enabled = true;
        } else if (m.can_start) {
            action = "開始作答 ➔";
            enabled = true;
        } else if (e.effective_status === "closed") action = "已關閉";
        else if (e.effective_status === "ended") action = "已結束";
        else if (m.used >= m.max_attempts) action = "次數已用完";
        else if (!e.is_open && e.start_time && new Date(e.start_time) > new Date()) action = `${formatDateTime(e.start_time)} 開放`;
        else action = "目前無法作答";

        const best = m.best_score === null ? "" : ` ｜ 最高 ${formatScore(m.best_score)} / ${formatScore(e.total_score)} 分`;
        return `
            <div class="exam-item-card${enabled ? "" : " disabled"}" data-exam-id="${e.exam_id}">
                <div>
                    <div class="exam-item-title">${esc(e.title)}</div>
                    <div class="exam-item-meta">題數：${e.question_count} 題 ｜ 限時：${e.duration_min} 分鐘 ｜ 及格：${formatScore(e.pass_score)} 分<br>
                    已作答 ${m.used} / ${e.max_attempts} 次${best}${e.end_time ? ` ｜ 截止 ${formatDateTime(e.end_time)}` : ""}</div>
                </div>
                <span class="exam-item-btn">${esc(action)}</span>
            </div>`;
    }

    async startOrResume(exam) {
        if (!exam) return;
        const m = exam.my_attempts;
        try {
            let payload;
            if (m.in_progress_attempt_id) {
                payload = (await api.getAttempt(m.in_progress_attempt_id)).data;
            } else {
                if (!(await confirmBox(`開始「${exam.title}」？按下確定後立刻開始計時，限時 ${exam.duration_min} 分鐘。`))) return;
                payload = (await api.startAttempt(exam.exam_id)).data;
            }
            this.$("examSelectModal").classList.remove("active");
            this.beginQuiz(payload);
            this.hooks.onChanged(this.course.course_id);
        } catch (err) {
            toast(describeError(err), "error");
            // 狀態可能已經改變（例如被關閉、次數用完），重新整理清單
            if (["EXAM_NOT_OPEN", "ATTEMPT_LIMIT_REACHED", "ATTEMPT_IN_PROGRESS", "ATTEMPT_NOT_EDITABLE"].includes(err.code)) this.openExamList(this.course);
        }
    }

    // ================================================================ 作答

    beginQuiz(payload) {
        this.attempt = payload;
        this.qIndex = 0;
        this.finished = false;
        this.answers = {};
        this.saved = {};             // 後端已經有的答案（JSON 字串），用來判斷有沒有還沒存的修改
        this.saveFailed = false;
        this.saveChain = Promise.resolve();
        clearTimeout(this.saveTimer);
        this.setSaveState("");
        for (const q of payload.questions) {
            this.answers[q.question_id] = { option_ids: [...q.answer.option_ids], answer_text: q.answer.answer_text ?? "" };
            this.saved[q.question_id] = JSON.stringify(this.payloadOf(q));
        }
        this.deadline = performance.now() + payload.remaining_seconds * 1000;
        this.$("quizSubjectTitle").textContent = `【${payload.exam.title}】`;
        this.$("quizActions").style.display = "";
        this.$("quizModal").classList.add("active");
        this.renderQuestion();
        this.startTimer();
    }

    startTimer() {
        clearInterval(this.timer);
        const tick = () => {
            const left = Math.max(0, Math.ceil((this.deadline - performance.now()) / 1000));
            const el = this.$("quizTimer");
            el.textContent = `${String(Math.floor(left / 60)).padStart(2, "0")}:${String(left % 60).padStart(2, "0")}`;
            el.classList.toggle("urgent", left <= 60);
            if (left <= 0) {
                clearInterval(this.timer);
                this.submit({ timeUp: true });
            }
        };
        tick();
        this.timer = setInterval(tick, 500);
    }

    get question() {
        return this.attempt.questions[this.qIndex];
    }

    /** 作答進行中（視窗開著、還沒交卷） */
    isWorking() {
        return Boolean(this.attempt) && !this.finished && this.$("quizModal").classList.contains("active");
    }

    payloadOf(q) {
        const a = this.answers?.[q.question_id] ?? { option_ids: [], answer_text: "" };
        return q.type === "short" ? { answer_text: a.answer_text } : { option_ids: a.option_ids };
    }

    isAnswered(q) {
        const a = this.answers[q.question_id];
        return q.type === "short" ? a.answer_text.trim() !== "" : a.option_ids.length > 0;
    }

    renderQuestion() {
        const q = this.question;
        const total = this.attempt.questions.length;
        const a = this.answers[q.question_id];
        const chips = this.attempt.questions
            .map((x, i) => `<button type="button" class="q-chip${i === this.qIndex ? " current" : ""}${this.isAnswered(x) ? " done" : ""}" data-goto="${i}" aria-label="第 ${i + 1} 題">${i + 1}</button>`)
            .join("");

        let body;
        if (q.type === "short") {
            body = `<textarea id="shortAnswer" rows="6" maxlength="5000" placeholder="在這裡寫下你的答案">${esc(a.answer_text)}</textarea>`;
        } else {
            const kind = q.type === "multiple" ? "checkbox" : "radio";
            body = q.options
                .map((o) => `<label class="option-label"><input type="${kind}" name="quizOption" value="${o.option_id}" ${a.option_ids.includes(o.option_id) ? "checked" : ""} />${esc(o.content)}</label>`)
                .join("");
        }
        this.$("quizContainer").innerHTML = `
            <div class="q-chips">${chips}</div>
            <p class="q-meta">第 ${this.qIndex + 1} 題 / 共 ${total} 題 ｜ ${TYPE_LABEL[q.type] ?? q.type} ｜ ${formatScore(q.score)} 分${q.type === "multiple" ? " ｜ 必須全部選對才給分" : ""}</p>
            <div class="question-title">${esc(q.content)}</div>
            <div class="q-options">${body}</div>`;

        const last = this.qIndex === total - 1;
        this.$("nextQuizBtn").textContent = last ? "提交答案" : "下一題";
        this.$("prevQuizBtn").disabled = this.qIndex === 0;
    }

    /** @param {number} delay 幾毫秒後自動儲存（選擇題立刻存，簡答題等停止打字） */
    onAnswerInput(e, delay) {
        const q = this.question;
        const a = this.answers[q.question_id];
        if (q.type === "short") {
            a.answer_text = e.target.value;
        } else {
            a.option_ids = [...this.$("quizContainer").querySelectorAll("input[name=quizOption]:checked")].map((i) => Number(i.value));
        }
        this.$("quizContainer").querySelector(`[data-goto="${this.qIndex}"]`)?.classList.toggle("done", this.isAnswered(q));
        this.scheduleSave(delay);
    }

    // ---------------------------------------------------------------- 自動儲存

    setSaveState(state) {
        const el = this.$("quizSaveState");
        el.dataset.state = state;
        el.textContent = { pending: "尚未儲存…", saving: "儲存中…", saved: "✓ 已自動儲存", error: "⚠ 尚未存成功，會自動重試" }[state] ?? "";
    }

    dirtyQuestions() {
        return this.attempt.questions.filter((q) => JSON.stringify(this.payloadOf(q)) !== this.saved[q.question_id]);
    }

    scheduleSave(delay) {
        clearTimeout(this.saveTimer);
        if (this.finished) return;
        if (!this.dirtyQuestions().length) {                 // 改回原本的答案：沒有東西要存
            if (!this.saveFailed && this.$("quizSaveState").dataset.state === "pending") this.setSaveState("saved");
            return;
        }
        if (!this.saveFailed) this.setSaveState("pending");
        this.saveTimer = setTimeout(() => this.autoSave(), delay);
    }

    async autoSave() {
        clearTimeout(this.saveTimer);
        const attempt = this.attempt;
        const result = await this.saveDirty();
        if (this.attempt !== attempt || !this.isWorking()) return;
        if (result === "expired") return this.submit({ timeUp: true });
        if (result === "error") {
            clearTimeout(this.saveTimer);
            this.saveTimer = setTimeout(() => this.autoSave(), RETRY_DELAY);
        }
    }

    /**
     * 把所有還沒存的答案送到後端。請求一個接一個送（排隊），才不會較舊的答案較晚到、蓋掉新的。
     * @returns {Promise<"ok"|"error"|"expired">}
     */
    saveDirty() {
        const { attempt, answers, saved } = this;
        const run = async () => {
            if (this.attempt !== attempt || this.answers !== answers) return "ok";      // 已經換成另一次作答
            for (const q of this.dirtyQuestions()) {
                const body = this.payloadOf(q);
                const json = JSON.stringify(body);
                this.setSaveState("saving");
                try {
                    await api.saveAnswer(attempt.attempt_id, q.question_id, body);
                    saved[q.question_id] = json;
                } catch (err) {
                    this.lastSaveError = err;
                    if (err.code === "ATTEMPT_EXPIRED" || err.code === "ATTEMPT_NOT_EDITABLE") return "expired";
                    if (this.attempt === attempt) {
                        this.saveFailed = true;
                        this.setSaveState("error");
                    }
                    return "error";
                }
                if (this.attempt !== attempt) return "ok";
            }
            this.saveFailed = false;
            if (this.$("quizSaveState").dataset.state) this.setSaveState(this.dirtyQuestions().length ? "pending" : "saved");
            return "ok";
        };
        const result = this.saveChain.then(run);
        this.saveChain = result.catch(() => {});
        return result;
    }

    /** 重新整理或關掉分頁：等不到排隊了，直接把還沒存的答案送出去（keepalive） */
    saveBeforeUnload() {
        if (!this.isWorking()) return;
        clearTimeout(this.saveTimer);
        for (const q of this.dirtyQuestions()) api.saveAnswer(this.attempt.attempt_id, q.question_id, this.payloadOf(q)).catch(() => {});
    }

    /** 馬上存（沒改過就不送），換題、離開、交卷前都會呼叫。回傳 false 代表存失敗，不應該離開這一題。 */
    async saveCurrent() {
        clearTimeout(this.saveTimer);
        const result = await this.saveDirty();
        if (result === "ok") return true;
        if (result === "expired") {
            await this.submit({ timeUp: true, force: true });
            return false;
        }
        toast(`答案沒有存成功：${describeError(this.lastSaveError)}`, "error");
        this.scheduleSave(RETRY_DELAY);
        return false;
    }

    async go(index) {
        if (this.finished || this.busy || index < 0 || index >= this.attempt.questions.length || index === this.qIndex) return;
        this.busy = true;
        try {
            if (await this.saveCurrent()) {
                this.qIndex = index;
                this.renderQuestion();
            }
        } finally {
            this.busy = false;
        }
    }

    async onNext() {
        if (this.finished) return;
        if (this.qIndex < this.attempt.questions.length - 1) return this.go(this.qIndex + 1);
        return this.submit({});
    }

    /** force：交卷過程中才發現已經逾時，要接手改成「時間到」的交卷 */
    async submit({ timeUp, force = false }) {
        if (this.finished || (this.submitting && !force)) return;
        this.submitting = true;
        const btn = this.$("nextQuizBtn");
        try {
            if (!timeUp) {
                if (!(await this.saveCurrent())) return;
                const blank = this.attempt.questions.filter((q) => !this.isAnswered(q)).length;
                const msg = blank ? `還有 ${blank} 題沒作答，確定要交卷嗎？` : "確定要交卷嗎？交卷後就不能再修改答案。";
                if (!(await confirmBox(msg))) {
                    if (performance.now() >= this.deadline) await this.submit({ timeUp: true, force: true });   // 確認視窗開著時時間到了
                    return;
                }
            } else {
                // 時間到：能存就存（後端有幾秒寬限），失敗也沒關係，直接交卷
                clearTimeout(this.saveTimer);
                await Promise.race([this.saveDirty(), new Promise((r) => setTimeout(r, 3000))]);
            }
            btn.disabled = true;
            const { data } = await api.submit(this.attempt.attempt_id);
            this.finished = true;
            clearInterval(this.timer);
            clearTimeout(this.saveTimer);
            this.setSaveState("");
            this.showSummary(data, timeUp);
            this.hooks.onChanged(this.course.course_id);
        } catch (err) {
            toast(describeError(err), "error");
        } finally {
            this.submitting = false;
            btn.disabled = false;
        }
    }

    showSummary(r, timeUp) {
        const pending = r.pending_manual_grading > 0;
        const verdict = r.passed === true ? "恭喜及格！" : r.passed === false && !pending ? "這次沒有及格，再接再厲。" : "簡答題等老師評分後，才會知道是否及格。";
        this.$("quizTimer").textContent = "已交卷";
        this.$("quizTimer").classList.remove("urgent");
        this.$("quizContainer").innerHTML = `
            <div class="summary">
                <p class="summary-note">${timeUp || r.late ? "作答時間已到，系統已依照你已暫存的答案交卷。" : "已交卷。"}</p>
                <div class="summary-score">${formatScore(r.total_score)}<small> 分</small></div>
                <p>及格分數 ${formatScore(r.pass_score)} 分 ${passBadge(r.passed)}</p>
                <p class="summary-verdict">${esc(verdict)}</p>
                ${pending ? `<p class="summary-note">有 ${r.pending_manual_grading} 題簡答題等待老師評分，目前的分數只包含選擇題。</p>` : ""}
                <p class="summary-note">逐題對錯與解析會在考卷結束後開放。</p>
            </div>`;
        this.$("quizActions").style.display = "none";
        this.$("quizContainer").insertAdjacentHTML(
            "beforeend",
            `<div class="modal-actions"><button class="btn-cancel" id="sumClose" type="button">關閉</button><button class="btn-confirm" id="sumResults" type="button">查看成績與解析</button></div>`
        );
        this.$("sumClose").onclick = () => this.$("quizModal").classList.remove("active");
        this.$("sumResults").onclick = () => {
            this.$("quizModal").classList.remove("active");
            this.openResults(this.course);
        };
    }

    async leaveQuiz() {
        if (!this.finished && this.attempt) {
            if (!(await this.saveCurrent())) {
                if (this.finished) return;       // 剛好逾時：已經自動交卷，留在成績畫面
                if (!(await confirmBox("最後的答案還沒存成功，現在離開會遺失這些修改。確定要離開嗎？", { okText: "仍要離開", danger: true }))) return;
            }
            clearInterval(this.timer);
            clearTimeout(this.saveTimer);
            toast("作答還在進行中（計時不會暫停），可以從考試清單繼續", "info", 5000);
            this.hooks.onChanged(this.course.course_id);
        }
        this.$("quizModal").classList.remove("active");
    }

    // ================================================================ 成績與解析

    async openResults(course) {
        this.course = course;
        this.$("resultModalTitle").textContent = `【${course.name}】成績與錯題解析`;
        const box = this.$("resultContentContainer");
        box.innerHTML = `<p class="rs-empty">載入中…</p>`;
        this.$("resultModal").classList.add("active");
        try {
            const [att, wrong, chs, bms, exams] = await Promise.all([
                api.myAttempts({ course_id: course.course_id, per_page: 100 }),
                api.wrongQuestions({ course_id: course.course_id, per_page: 50 }),
                api.myChapterStats({ course_id: course.course_id }).catch(() => null),
                api.bookmarks({ course_id: course.course_id, per_page: 100 }).catch(() => ({ data: [] })),
                api.exams({ course_id: course.course_id, per_page: 100 }).catch(() => ({ data: [] })),
            ]);
            this.examTotals = new Map(exams.data.map((e) => [e.exam_id, e.total_score]));   // 滿分，用來換算得分率
            this.attempts = att.data;
            this.wrong = wrong.data;
            this.chapterStats = chs?.data?.chapters ?? [];
            this.bookmarks = bms.data;
            this.bookmarked = new Set(this.bookmarks.map((b) => b.question_id));
            this.renderResultList();
        } catch (err) {
            box.innerHTML = `<p class="rs-empty">${esc(describeError(err))}</p>`;
        }
    }

    renderResultList() {
        const done = this.attempts.filter((a) => a.status !== "in_progress");
        const latest = done[0];
        const passedCount = done.filter((a) => a.passed === true).length;
        const trend = this.trendPoints();
        const attemptRows = this.attempts
            .map((a) => {
                const clickable = a.status !== "in_progress";
                return `<div class="rs-row${clickable ? " clickable" : ""}" ${clickable ? `data-attempt-id="${a.attempt_id}"` : ""}>
                    <div><strong>${esc(a.exam.title)}</strong> <small>第 ${a.attempt_no} 次</small><br>
                    <small>${esc(STATUS_LABEL[a.status] ?? a.status)} ｜ ${formatDateTime(a.submitted_at ?? a.started_at)}</small></div>
                    <div class="rs-score">${a.status === "in_progress" ? "—" : formatScore(a.total_score)}${a.status === "in_progress" ? "" : " 分"}<br>${a.status === "in_progress" ? "" : passBadge(a.passed)}</div>
                </div>`;
            })
            .join("");

        const wrongRows = this.wrong
            .map((w) => {
                const mine = w.last_answer?.option_ids?.length ? optionTexts(w.options, w.last_answer.option_ids).join("、") : w.last_answer?.answer_text?.trim() || "（未作答）";
                const right = w.type === "short" ? "（簡答題由老師評分）" : optionTexts(w.options, (w.options ?? []).filter((o) => o.is_correct).map((o) => o.option_id)).join("、");
                return `<div class="wrong-question-item rs-wrong">
                    <div class="rs-q">${esc(w.content)}</div>
                    <div class="rs-mine">你上次的答案：${esc(mine)} ｜ 正確答案：${esc(right)}</div>
                    <div class="rs-meta">答錯 ${w.wrong_times} 次${w.explanation ? `<br>解析：${esc(w.explanation)}` : ""}</div>
                    ${bmButton(w.question_id, this.bookmarked.has(w.question_id))}
                </div>`;
            })
            .join("");

        this.$("resultContentContainer").innerHTML = `
            <div class="result-stat-card">
                <div class="result-stat-item"><p>最新成績</p><span>${latest ? formatScore(latest.total_score) + " 分" : "—"}</span></div>
                <div class="result-stat-item"><p>已交卷次數</p><span>${done.length} 次</span></div>
                <div class="result-stat-item"><p>及格次數</p><span style="color:#63ff7f">${passedCount} 次</span></div>
            </div>
            ${trend.length ? `<h4 class="rs-h">成績趨勢（得分率 %）</h4><div class="ch-card" id="rsTrend"></div>` : ""}
            ${this.chapterHtml()}
            <h4 class="rs-h">作答紀錄（點一筆看逐題解析）</h4>
            ${attemptRows || `<p class="rs-empty">還沒有作答紀錄</p>`}
            <h4 class="rs-h">錯題本</h4>
            ${wrongRows || `<p class="rs-empty">${this.attempts.length ? "目前沒有可檢視的錯題（考卷結束後才會出現）" : "太棒了！目前沒有錯題紀錄"}</p>`}
            ${this.bookmarkHtml()}`;
        if (trend.length) trendLine(this.$("rsTrend"), trend);
    }

    /** 成績趨勢的資料：已評分的作答，由舊到新；換算成得分率，滿分不同的考卷才能一起比較 */
    trendPoints() {
        return this.attempts
            .filter((a) => a.status === "graded" && this.examTotals.get(a.exam.exam_id) > 0)
            .map((a) => {
                const total = this.examTotals.get(a.exam.exam_id);
                return {
                    label: `${a.exam.title} 第 ${a.attempt_no} 次`,
                    date: formatDateTime(a.submitted_at),
                    pct: Math.round((a.total_score / total) * 100),
                    note: `${formatScore(a.total_score)}／${formatScore(total)} 分`,
                    at: a.submitted_at,
                };
            })
            .sort((x, y) => (x.at < y.at ? -1 : 1));
    }

    /** 章節掌握度（F-15）：只算考卷結束、可以看解析的題目，由弱到強 */
    chapterHtml() {
        const rows = (this.chapterStats ?? []).filter((c) => c.total > 0);
        if (!rows.length) return "";
        return `<h4 class="rs-h">章節掌握度（由弱到強）</h4>
            <div class="rs-chapters">${rows
                .map((c) => {
                    const pct = Math.round(c.correct_rate ?? 0); // 後端回的是百分比 0～100
                    return `<div class="rs-ch"><span class="rs-ch-name">${esc(c.name)}</span>
                        <span class="rs-bar" role="img" aria-label="${esc(c.name)} 答對 ${pct}%"><i style="width:${pct}%" class="${pct < 60 ? "weak" : ""}"></i></span>
                        <span class="rs-ch-pct">${pct}%<small>（${c.correct}/${c.total}）</small></span></div>`;
                })
                .join("")}</div>
            <p class="rs-note">只算已經結束、可以看解析的考卷。低於 60% 的章節值得再複習。</p>`;
    }

    /** 我的收藏（F-16）：可以寫筆記、取消收藏 */
    bookmarkHtml() {
        const items = this.bookmarks ?? [];
        return `<h4 class="rs-h">我的收藏（${items.length} 題）</h4>${
            items.length
                ? items
                      .map((b) => {
                          const right = b.answers_revealed && b.type !== "short" ? optionTexts(b.options ?? [], (b.options ?? []).filter((o) => o.is_correct).map((o) => o.option_id)).join("、") : "";
                          return `<div class="rs-bm" data-bm-item="${b.question_id}">
                            <div class="rs-q">${esc(b.content)}</div>
                            ${right ? `<div class="rs-mine">正確答案：${esc(right)}</div>` : ""}
                            ${b.explanation ? `<div class="rs-meta">解析：${esc(b.explanation)}</div>` : ""}
                            <div class="rs-bm-note"><input type="text" maxlength="255" placeholder="寫點筆記給自己（選填）" value="${esc(b.note ?? "")}" data-bm-note="${b.question_id}" />
                            <button type="button" class="rs-bm-btn" data-bm-save="${b.question_id}">存筆記</button>
                            <button type="button" class="rs-bm-btn ghost" data-bm="${b.question_id}" data-on="1">取消收藏</button></div>
                          </div>`;
                      })
                      .join("")
                : `<p class="rs-empty">還沒有收藏。在錯題本或逐題解析裡按「收藏這題」就會出現在這裡。</p>`
        }`;
    }

    async toggleBookmark(qid, on) {
        try {
            if (on) {
                await api.unbookmark(qid);
                this.bookmarked.delete(qid);
                this.bookmarks = this.bookmarks.filter((b) => b.question_id !== qid);
                toast("已取消收藏", "success");
            } else {
                await api.bookmark(qid);
                this.bookmarked.add(qid);
                this.bookmarks = (await api.bookmarks({ course_id: this.course.course_id, per_page: 100 })).data;
                toast("已收藏，可以在「我的收藏」寫筆記", "success");
            }
        } catch (e) {
            toast(e.status === 404 ? "這題要等考卷結束、可以看解析之後才能收藏" : describeError(e), "error", 5000);
            return;
        }
        if (this.detailAttemptId) this.showAttemptDetail(this.detailAttemptId);
        else this.renderResultList();
    }

    async saveNote(qid) {
        const input = this.$("resultContentContainer").querySelector(`[data-bm-note="${qid}"]`);
        try {
            await api.bookmark(qid, input.value.trim());
            const b = this.bookmarks.find((x) => x.question_id === qid);
            if (b) b.note = input.value.trim();
            toast("筆記已儲存", "success");
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    async showAttemptDetail(attemptId) {
        this.detailAttemptId = attemptId;
        const box = this.$("resultContentContainer");
        box.innerHTML = `<p class="rs-empty">載入中…</p>`;
        try {
            const { data: r } = await api.result(attemptId);
            const head = `
                <button type="button" class="auth-link rs-back" data-back-list>⬅ 回到列表</button>
                <h4 class="rs-h">${esc(r.exam.title)}（第 ${r.attempt_no} 次）</h4>
                <p class="rs-line">總分 <strong>${formatScore(r.total_score)}</strong> 分 ｜ 及格 ${formatScore(r.pass_score)} 分 ${passBadge(r.passed)}${r.late ? " ｜ 逾時自動交卷" : ""}</p>`;
            if (!r.answers_revealed) {
                box.innerHTML = head + `<p class="rs-empty">這份考卷還沒結束，逐題對錯與解析會在考卷結束後開放。</p>`;
                return;
            }
            box.innerHTML =
                head +
                r.answers
                    .map((a, i) => {
                        const mine = a.my_option_ids.length ? optionTexts(a.options, a.my_option_ids).join("、") : a.answer_text?.trim() || "（未作答）";
                        const right = a.type === "short" ? "（簡答題由老師評分）" : optionTexts(a.options, a.options.filter((o) => o.is_correct).map((o) => o.option_id)).join("、");
                        const state = a.is_correct === null ? "wait" : a.is_correct ? "ok" : "bad";
                        const mark = a.is_correct === null ? "待評分" : a.is_correct ? "答對" : "答錯";
                        return `<div class="rs-answer ${state}">
                            <div class="rs-q">第 ${i + 1} 題（${TYPE_LABEL[a.type] ?? a.type}）<span class="rs-mark">${mark} ｜ ${formatScore(a.score_awarded)} / ${formatScore(a.score)} 分</span></div>
                            <div class="rs-q">${esc(a.content)}</div>
                            <div class="rs-mine">你的答案：${esc(mine)}</div>
                            <div class="rs-mine">正確答案：${esc(right)}</div>
                            ${a.explanation ? `<div class="rs-meta">解析：${esc(a.explanation)}</div>` : ""}
                            ${bmButton(a.question_id, this.bookmarked?.has(a.question_id))}
                        </div>`;
                    })
                    .join("");
        } catch (err) {
            box.innerHTML = `<button type="button" class="auth-link rs-back" data-back-list>⬅ 回到列表</button><p class="rs-empty">${esc(describeError(err))}</p>`;
        }
    }
}

/** 收藏按鈕：已收藏的再按一次就取消 */
function bmButton(qid, on) {
    return `<button type="button" class="rs-bm-btn${on ? " on" : ""}" data-bm="${qid}" data-on="${on ? 1 : 0}" aria-pressed="${on ? "true" : "false"}">${on ? "★ 已收藏" : "☆ 收藏這題"}</button>`;
}
