import { api, describeError } from "../api.js";
import { confirmBox, esc, toast } from "./dom.js";
import { parseCsv, readCsvFile, templateBlob, toQuestions } from "./csvImport.js";

const TYPES = { single: "單選", multiple: "多選", truefalse: "是非", short: "簡答" };

/**
 * 老師的「編輯考卷題目」視窗（只能改草稿）：
 *  1) 目前考卷裡的題目（可改配分、移除）
 *  2) 新增題目到題庫（並自動加入考卷）
 *  3) 從題庫挑題加入
 * 按「儲存題目」才會寫進後端（整份取代，PUT /exams/{id}/questions）。
 */
export class ExamQuestionEditor {
    /** @param {{ onSaved?: (examId: number, count: number) => void }} hooks */
    constructor(hooks = {}) {
        this.hooks = hooks;
        this.chosen = [];
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="qeModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box qe-box">
                    <h3 id="qeTitle">編輯考卷題目</h3>
                    <div id="qeBody" class="qe-body"></div>
                    <div class="modal-actions qe-actions">
                        <button type="button" class="btn-cancel" id="qeClose">關閉（不儲存）</button>
                        <button type="button" class="btn-confirm" id="qeSave">儲存題目</button>
                    </div>
                </div>
            </div>`
        );
        this.root = document.getElementById("qeModal");
        this.body = document.getElementById("qeBody");
        document.getElementById("qeClose").onclick = () => this.close();
        document.getElementById("qeSave").onclick = () => this.save();
    }

    close() {
        this.root.classList.remove("active");
    }

    async open(course, exam) {
        this.course = course;
        this.exam = exam;
        this.bankType = "";
        this.bankQ = "";
        this.importOpen = false;
        this.pending = null;
        this.editing = null;
        this.randomOpen = false;
        this.bank = [];
        this.chapters = [];
        document.getElementById("qeTitle").textContent = `【${exam.title}】編輯題目`;
        this.body.innerHTML = `<p class="qe-muted">載入中…</p>`;
        this.root.classList.add("active");
        try {
            const [detail, chapters] = await Promise.all([api.examDetail(exam.id), api.chapters(course.course_id)]);
            this.chosen = (detail.data.questions ?? []).map((q) => ({
                question_id: q.question_id, content: q.content, type: q.type, score: Number(q.score) || 10,
            }));
            this.chapters = chapters.data;
            this.allTags = (await api.tags({ per_page: 100 }).catch(() => ({ data: [] }))).data;
            await this.loadBank();
        } catch (err) {
            this.body.innerHTML = `<p class="qe-error">${esc(describeError(err))}</p>`;
            return;
        }
        this.render();
    }

    async loadBank() {
        const res = await api.questions({
            course_id: this.course.course_id, is_active: 1, type: this.bankType || undefined, q: this.bankQ || undefined, per_page: 50,
        });
        this.bank = res.data;
    }

    total() {
        return this.chosen.reduce((s, q) => s + (Number(q.score) || 0), 0);
    }

    render() {
        const chosenIds = new Set(this.chosen.map((q) => q.question_id));
        const rows = this.chosen.length
            ? this.chosen
                  .map(
                      (q, i) => `<div class="qe-row">
                        <span class="qe-type">${TYPES[q.type] ?? q.type}</span>
                        <span class="qe-text">${i + 1}. ${esc(q.content)}</span>
                        <input class="qe-score" type="number" min="0.5" max="100" step="0.5" value="${q.score}" data-i="${i}" aria-label="配分" />
                        <button type="button" class="exam-item-btn qe-small" data-edit="${q.question_id}">修改</button>
                        <button type="button" class="qe-x" data-rm="${i}" aria-label="移除">✕</button>
                    </div>`
                  )
                  .join("")
            : `<p class="qe-muted">這份考卷還沒有題目。從下面新增題目或挑題。</p>`;
        const bankRows = this.bank.filter((q) => !chosenIds.has(q.question_id));
        this.body.innerHTML = `
            <section class="qe-sec">
                <h4>① 這份考卷的題目（共 ${this.chosen.length} 題，總分 <span id="qeTotal">${this.total()}</span>）</h4>
                ${rows}
            </section>
            <section class="qe-sec">
                <h4 id="qeFormTitle">${this.editing ? `② 修改題目` : "② 新增題目"}</h4>
                ${this.editing?.in_use ? `<p class="qe-note-warn">這題已經有人作答，或在已發佈的考卷裡，所以題型、題目內容與選項不能改（避免成績對不上）；難度、章節、解析、標籤還可以改。</p>` : ""}
                <form id="qeForm" class="qe-form ${this.editing ? "qe-editing" : ""}" novalidate>
                    <div class="qe-line">
                        <select id="qeChapter" aria-label="章節">
                            ${this.chapters.map((c) => `<option value="${c.chapter_id}">${esc(c.name)}</option>`).join("")}
                            <option value="__new">＋ 新增章節…</option>
                        </select>
                        <input id="qeChapterNew" type="text" maxlength="100" placeholder="新章節名稱" hidden />
                        <select id="qeType" aria-label="題型">
                            ${Object.entries(TYPES).map(([k, v]) => `<option value="${k}">${v}題</option>`).join("")}
                        </select>
                        <select id="qeDiff" aria-label="難度"><option value="1">簡單</option><option value="2">中等</option><option value="3">困難</option></select>
                    </div>
                    <textarea id="qeContent" rows="2" maxlength="2000" placeholder="題目內容"></textarea>
                    <div id="qeOpts"></div>
                    <input id="qeExplain" type="text" maxlength="1000" placeholder="解析（選填，考卷結束後學生看得到）" />
                    <input id="qeTags" type="text" maxlength="300" placeholder="標籤（選填，用逗號分隔，例如：SQL, JOIN）" list="qeTagList" />
                    <datalist id="qeTagList">${(this.allTags ?? []).map((t) => `<option value="${esc(t.name)}"></option>`).join("")}</datalist>
                    <p id="qeFormErr" class="qe-error" role="alert"></p>
                    <div class="qe-line">
                        <button type="submit" class="exam-item-btn" id="qeAdd">${this.editing ? "儲存修改" : "新增並加入考卷"}</button>
                        ${this.editing ? '<button type="button" class="btn-cancel qe-small" id="qeCancelEdit">取消修改</button>' : ""}
                    </div>
                </form>
            </section>
            <section class="qe-sec">
                <h4>③ 從題庫挑題</h4>
                <div class="qe-line">
                    <select id="qeBankType" aria-label="題型篩選"><option value="">全部題型</option>${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${this.bankType === k ? "selected" : ""}>${v}題</option>`).join("")}</select>
                    <input id="qeBankQ" type="search" placeholder="搜尋題目文字" value="${esc(this.bankQ)}" />
                </div>
                ${bankRows.length ? `<button type="button" class="exam-item-btn qe-all" id="qePickAll">全部加入考卷（${bankRows.length} 題）</button>` : ""}
                ${
                    bankRows.length
                        ? bankRows.map((q) => `<div class="qe-row"><span class="qe-type">${TYPES[q.type] ?? q.type}</span><span class="qe-text">${esc(q.content)}<small>　${esc(q.chapter?.name ?? "")}</small></span><button type="button" class="exam-item-btn" data-pick="${q.question_id}">加入</button><button type="button" class="exam-item-btn qe-small" data-edit="${q.question_id}">修改</button><button type="button" class="btn-cancel qe-small" data-off="${q.question_id}" title="停用後組卷不會再挑到這題">停用</button></div>`).join("")
                        : `<p class="qe-muted">題庫裡沒有（更多）符合的題目。</p>`
                }
            </section>
            <section class="qe-sec">
                <details id="qeRandom" ${this.randomOpen ? "open" : ""}>
                    <summary>③-2 隨機抽題（依章節、難度、標籤）</summary>
                    <p class="qe-muted">抽題會先把上面目前的題目清單存起來，再把抽到的題目加進考卷；已經在考卷裡、或已停用的題目不會被抽到。</p>
                    <div class="qe-chips">${this.chapters.map((c) => `<label class="qe-chip"><input type="checkbox" class="qe-rch" value="${c.chapter_id}" /> ${esc(c.name)}</label>`).join("") || '<span class="qe-muted">還沒有章節</span>'}</div>
                    <p class="qe-muted" style="margin-top:2px">不勾章節＝整門課都可以抽。</p>
                    <input id="qeRTags" type="text" maxlength="300" placeholder="只抽有這些標籤的題目（選填，逗號分隔，有任一個就算）" list="qeTagList" />
                    <div class="qe-line qe-rmode">
                        <label><input type="radio" name="qeRMode" value="diff" checked /> 依難度</label>
                        <label>簡單 <input type="number" id="qeR1" min="0" max="200" value="0" /></label>
                        <label>中等 <input type="number" id="qeR2" min="0" max="200" value="0" /></label>
                        <label>困難 <input type="number" id="qeR3" min="0" max="200" value="0" /></label>
                    </div>
                    <div class="qe-line qe-rmode">
                        <label><input type="radio" name="qeRMode" value="count" /> 不分難度，共</label>
                        <label><input type="number" id="qeRCount" min="1" max="200" value="5" /> 題</label>
                        <label style="margin-left:auto">每題配分 <input type="number" id="qeRScore" min="0.5" max="100" step="0.5" value="10" /></label>
                    </div>
                    <p id="qeRErr" class="qe-error" role="alert"></p>
                    <button type="button" class="exam-item-btn" id="qeRandomGo">開始抽題</button>
                </details>
            </section>
            <section class="qe-sec">
                <details id="qeImport" ${this.importOpen ? "open" : ""}>
                    <summary>④ 從 CSV 檔匯入題目（一次很多題）</summary>
                    <p class="qe-muted">用 Excel 填好存成 CSV（UTF-8 或一般的 CSV 都可以），匯入到題庫；匯入後在上面「③ 從題庫挑題」按「全部加入考卷」。</p>
                    <div class="qe-line">
                        <button type="button" class="exam-item-btn" id="qeTemplate">下載範本</button>
                        <input type="file" id="qeFile" accept=".csv,text/csv" />
                    </div>
                    <div id="qePreview"></div>
                </details>
            </section>`;
        this.bind(bankRows);
        this.renderOptions();
        if (this.editing) this.fillForm(this.editing);
    }

    /** 把要修改的題目填進 ② 的表單 */
    fillForm(q) {
        const $ = (id) => document.getElementById(id);
        $("qeChapter").value = String(q.chapter?.chapter_id ?? "");
        $("qeChapterNew").hidden = true;
        $("qeType").value = q.type;
        $("qeDiff").value = String(q.difficulty ?? 1);
        $("qeContent").value = q.content ?? "";
        $("qeExplain").value = q.explanation ?? "";
        $("qeTags").value = (q.tags ?? []).map((t) => t.name ?? t).join(", ");
        this.renderOptions(q.options ?? []);
        if (q.in_use) {
            ["qeType", "qeContent"].forEach((id) => ($(id).disabled = true));
            $("qeOpts").querySelectorAll("input").forEach((el) => (el.disabled = true));
        }
        $("qeFormTitle").scrollIntoView({ block: "start", behavior: "smooth" });
    }

    /** 隨機抽題：先把目前清單存起來（後端是直接加進考卷），再抽，最後重新讀回考卷題目 */
    async randomDraw() {
        const $ = (id) => document.getElementById(id);
        const err = (m) => ($("qeRErr").textContent = m);
        err("");
        const body = { score_each: Number($("qeRScore").value) || 1 };
        const chs = [...this.body.querySelectorAll(".qe-rch:checked")].map((x) => Number(x.value));
        if (chs.length) body.chapter_ids = chs;
        const tags = [...new Set($("qeRTags").value.split(/[,，、;]/).map((t) => t.trim()).filter(Boolean))];
        if (tags.length) body.tags = tags;
        if (this.body.querySelector("input[name=qeRMode]:checked").value === "diff") {
            const by = {};
            ["1", "2", "3"].forEach((d) => { const n = Number($("qeR" + d).value) || 0; if (n > 0) by[d] = n; });
            if (!Object.keys(by).length) return err("請至少填一種難度的題數");
            body.by_difficulty = by;
        } else {
            const n = Number($("qeRCount").value) || 0;
            if (n < 1) return err("題數至少 1 題");
            body.count = n;
        }
        const btn = $("qeRandomGo");
        btn.disabled = true;
        try {
            await api.setExamQuestions(this.exam.id, this.chosen.map((q, i) => ({ question_id: q.question_id, score: Number(q.score), sort_order: i + 1 })));
            const r = await api.randomQuestions(this.exam.id, body);
            const detail = (await api.examDetail(this.exam.id)).data;
            this.chosen = (detail.questions ?? []).map((q) => ({ question_id: q.question_id, content: q.content, type: q.type, score: Number(q.score) || 10 }));
            this.hooks.onSaved?.(this.exam.id, this.chosen.length);
            await this.loadBank().catch(() => {});
            this.render();
            toast(`抽到 ${r.meta?.added ?? r.data?.length ?? 0} 題，已加進考卷（現在共 ${this.chosen.length} 題）`, "success", 5000);
        } catch (e) {
            const DIFF = { 1: "簡單", 2: "中等", 3: "困難" };
            if (e.code === "INSUFFICIENT_QUESTIONS") {
                const lack = (e.details ?? []).map((d) => `${d.difficulty ? DIFF[d.difficulty] + "題" : "題目"}要 ${d.requested} 題，只有 ${d.available} 題`).join("；");
                err(`符合條件的題目不夠，這次沒有抽任何題：${lack}`);
            } else err(describeError(e));
        } finally {
            btn.disabled = false;
        }
    }

    async startEdit(id) {
        try {
            this.editing = (await api.question(id)).data;
            this.render();
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    async deactivate(id) {
        const q = this.bank.find((x) => x.question_id === id);
        if (!(await confirmBox(`要停用這題嗎？「${q?.content ?? ""}」\n停用後組卷不會再挑到它；已經考過的成績不受影響。`, { okText: "停用", danger: true }))) return;
        try {
            await api.deactivateQuestion(id);
            if (this.editing?.question_id === id) this.editing = null;
            await this.loadBank();
            this.render();
            toast("已停用這題", "success");
        } catch (e) {
            toast(describeError(e), "error", 5000);
        }
    }

    renderOptions(prefill = null) {
        const type = document.getElementById("qeType").value;
        const box = document.getElementById("qeOpts");
        if (type === "short") {
            box.innerHTML = `<p class="qe-muted">簡答題沒有選項，交卷後由老師評分。</p>`;
        } else if (type === "truefalse") {
            const ansIsFalse = prefill ? prefill.some((o) => o.content === "錯" && o.is_correct) : false;
            box.innerHTML = `<label class="qe-opt"><input type="radio" name="qeTF" value="對" ${ansIsFalse ? "" : "checked"} /> 答案是「對」</label>
                             <label class="qe-opt"><input type="radio" name="qeTF" value="錯" ${ansIsFalse ? "checked" : ""} /> 答案是「錯」</label>`;
        } else {
            const multi = type === "multiple";
            const n = Math.max(4, prefill?.length ?? 0);
            box.innerHTML =
                Array.from({ length: n }, (_, i) => {
                    const o = prefill?.[i];
                    const on = o ? o.is_correct : !multi && i === 0;
                    return `<label class="qe-opt">
                    <input type="${multi ? "checkbox" : "radio"}" name="qeCorrect" value="${i}" ${on ? "checked" : ""} aria-label="正確答案" />
                    <input type="text" class="qe-optText" maxlength="500" placeholder="選項 ${String.fromCharCode(65 + i)}" value="${o ? esc(o.content) : ""}" /></label>`;
                }).join("") +
                `<p class="qe-muted">勾選／點選的是正確答案${multi ? "（可複選，至少 1 個）" : ""}。空白的選項會被忽略。</p>`;
        }
    }

    bind() {
        const $ = (id) => document.getElementById(id);
        const chosenIds = new Set(this.chosen.map((q) => q.question_id));
        this.body.querySelectorAll(".qe-score").forEach((el) =>
            el.addEventListener("input", () => {
                this.chosen[+el.dataset.i].score = Number(el.value) || 0;
                $("qeTotal").textContent = this.total();
            })
        );
        this.body.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = () => { this.chosen.splice(+b.dataset.rm, 1); this.render(); }));
        this.body.querySelectorAll("[data-pick]").forEach((b) =>
            b.onclick = () => {
                const q = this.bank.find((x) => x.question_id === +b.dataset.pick);
                this.chosen.push({ question_id: q.question_id, content: q.content, type: q.type, score: 10 });
                this.render();
            }
        );
        $("qeType").onchange = () => this.renderOptions();
        this.body.querySelectorAll("[data-edit]").forEach((b) => (b.onclick = () => this.startEdit(+b.dataset.edit)));
        this.body.querySelectorAll("[data-off]").forEach((b) => (b.onclick = () => this.deactivate(+b.dataset.off)));
        $("qeCancelEdit")?.addEventListener("click", () => { this.editing = null; this.render(); });
        $("qeChapter").onchange = (e) => ($("qeChapterNew").hidden = e.target.value !== "__new");
        if (!this.chapters.length) {
            $("qeChapter").value = "__new";
            $("qeChapterNew").hidden = false;
        }
        $("qeBankType").onchange = async (e) => { this.bankType = e.target.value; await this.loadBank().catch(() => {}); this.render(); };
        let timer;
        $("qeBankQ").oninput = (e) => {
            this.bankQ = e.target.value.trim();
            clearTimeout(timer);
            timer = setTimeout(async () => { await this.loadBank().catch(() => {}); this.render(); $("qeBankQ").focus(); }, 350);
        };
        $("qeForm").onsubmit = (e) => { e.preventDefault(); this.addQuestion(); };
        $("qePickAll")?.addEventListener("click", () => {
            for (const q of this.bank.filter((x) => !chosenIds.has(x.question_id)))
                this.chosen.push({ question_id: q.question_id, content: q.content, type: q.type, score: 10 });
            this.render();
        });
        $("qeImport").addEventListener("toggle", (e) => (this.importOpen = e.target.open));
        $("qeRandom").addEventListener("toggle", (e) => (this.randomOpen = e.target.open));
        $("qeRandomGo").onclick = () => this.randomDraw();
        $("qeTemplate").onclick = () => {
            const a = document.createElement("a");
            a.href = URL.createObjectURL(templateBlob());
            a.download = "題目匯入範本.csv";
            document.body.append(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        };
        $("qeFile").onchange = (e) => e.target.files[0] && this.previewImport(e.target.files[0]);
    }

    async previewImport(file) {
        const box = document.getElementById("qePreview");
        const show = (html) => (box.innerHTML = html);
        const list = (items) => `<ul class="qe-errs">${items.slice(0, 20).map((x) => `<li>第 ${x.row} 列${x.field ? "「" + esc(x.field) + "」" : ""}：${esc(x.reason)}</li>`).join("")}${items.length > 20 ? `<li>…還有 ${items.length - 20} 筆</li>` : ""}</ul>`;
        this.pending = null;
        show(`<p class="qe-muted">檢查中…</p>`);
        try {
            if (file.size > 2 * 1024 * 1024) return show(`<p class="qe-error">檔案太大了（上限 2 MB）</p>`);
            const { questions, problems } = toQuestions(parseCsv(await readCsvFile(file)));
            if (problems.length) return show(`<p class="qe-error">檔案有 ${problems.length} 個問題，請修正後重新選擇檔案：</p>${list(problems)}`);
            if (questions.length > 200) return show(`<p class="qe-error">一次最多匯入 200 題（這個檔案有 ${questions.length} 題），請分成多個檔案。</p>`);
            const body = { course_id: this.course.course_id, questions };
            const r = (await api.importQuestions(body, true)).data;
            if (r.errors.length) return show(`<p class="qe-error">${r.total} 題中有 ${r.total - r.valid} 題有問題，請修正後重新選擇檔案（目前都不會匯入）：</p>${list(r.errors)}`);
            this.pending = body;
            show(`<p class="qe-ok">✔ ${r.total} 題都沒問題${r.new_chapters.length ? `，會新增章節：${esc(r.new_chapters.join("、"))}` : ""}。</p>
                  <button type="button" class="exam-item-btn" id="qeDoImport">確認匯入 ${r.total} 題</button>`);
            document.getElementById("qeDoImport").onclick = () => this.doImport();
        } catch (err) {
            show(`<p class="qe-error">${esc(describeError(err))}</p>`);
        }
    }

    async doImport() {
        const btn = document.getElementById("qeDoImport");
        btn.disabled = true;
        try {
            const r = (await api.importQuestions(this.pending, false)).data;
            this.pending = null;
            this.importOpen = false;
            this.chapters = (await api.chapters(this.course.course_id)).data;
            this.bankType = "";
            this.bankQ = "";
            await this.loadBank();
            this.render();
            toast(`已匯入 ${r.imported} 題到題庫。要放進這份考卷，請按「③ 全部加入考卷」，再「儲存題目」`, "success", 6000);
        } catch (err) {
            btn.disabled = false;
            document.getElementById("qePreview").insertAdjacentHTML("beforeend", `<p class="qe-error">${esc(describeError(err))}</p>`);
        }
    }

    async addQuestion() {
        const $ = (id) => document.getElementById(id);
        const err = (m) => ($("qeFormErr").textContent = m);
        err("");
        const type = $("qeType").value;
        const content = $("qeContent").value.trim();
        if (!content) return err("請輸入題目內容");

        let options = [];
        if (this.editing?.in_use) {
            /* 題型、內容、選項不能改，只送難度、章節、解析、標籤 */
        } else if (type === "truefalse") {
            const ans = this.body.querySelector("input[name=qeTF]:checked").value;
            options = ["對", "錯"].map((c, i) => ({ content: c, is_correct: c === ans, sort_order: i + 1 }));
        } else if (type !== "short") {
            const rows = [...this.body.querySelectorAll(".qe-opt")].map((l, i) => ({
                content: l.querySelector(".qe-optText").value.trim(), is_correct: l.querySelector("input[name=qeCorrect]").checked,
            })).filter((o) => o.content);
            options = rows.map((o, i) => ({ ...o, sort_order: i + 1 }));
            if (options.length < (type === "multiple" ? 3 : 2)) return err(type === "multiple" ? "多選題至少要 3 個選項" : "單選題至少要 2 個選項");
            if (!options.some((o) => o.is_correct)) return err("請勾選至少一個正確答案（空白的選項不算）");
        }

        const btn = $("qeAdd");
        btn.disabled = true;
        try {
            let chapterId = $("qeChapter").value;
            if (chapterId === "__new") {
                const name = $("qeChapterNew").value.trim();
                if (!name) return err("請輸入新章節名稱");
                const ch = (await api.createChapter(this.course.course_id, name)).data;
                this.chapters.push(ch);
                chapterId = ch.chapter_id;
            }
            const tags = [...new Set($("qeTags").value.split(/[,，、;]/).map((t) => t.trim()).filter(Boolean))];
            const explain = $("qeExplain").value.trim();
            if (this.editing) {
                const id = this.editing.question_id;
                const meta = { chapter_id: Number(chapterId), difficulty: Number($("qeDiff").value), explanation: explain || null, tags };
                const saved = this.editing.in_use
                    ? (await api.patchQuestion(id, meta)).data
                    : (await api.replaceQuestion(id, { ...meta, type, content, options })).data;
                const c = this.chosen.find((x) => x.question_id === id);
                if (c) Object.assign(c, { content: saved.content ?? content, type: saved.type ?? type });
                this.editing = null;
                await this.loadBank().catch(() => {});
                this.render();
                toast("題目已更新", "success");
                return;
            }
            const body = { chapter_id: Number(chapterId), type, content, difficulty: Number($("qeDiff").value), options, tags };
            if (explain) body.explanation = explain;
            const q = (await api.createQuestion(body)).data;
            this.chosen.push({ question_id: q.question_id, content, type, score: 10 });
            await this.loadBank().catch(() => {});
            this.render();
            toast("題目已建立並加入這份考卷（記得按「儲存題目」）", "success", 4000);
        } catch (e) {
            err(describeError(e));
        } finally {
            btn.disabled = false;
        }
    }

    async save() {
        if (this.chosen.some((q) => !(Number(q.score) > 0))) return toast("每題的配分都要大於 0", "error");
        const btn = document.getElementById("qeSave");
        btn.disabled = true;
        try {
            await api.setExamQuestions(
                this.exam.id,
                this.chosen.map((q, i) => ({ question_id: q.question_id, score: Number(q.score), sort_order: i + 1 }))
            );
            this.hooks.onSaved?.(this.exam.id, this.chosen.length);
            this.close();
            toast(`已儲存：${this.chosen.length} 題，總分 ${this.total()}`, "success");
        } catch (e) {
            toast(describeError(e), "error", 5000);
        } finally {
            btn.disabled = false;
        }
    }
}
