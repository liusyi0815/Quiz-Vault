import { api, describeError } from "../api.js";
import { esc, toast, withBusy } from "./dom.js";

/** ISO 時間（含時區）→ <input type="datetime-local"> 的值（本地時間到分鐘） */
function toLocalInput(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const pad = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const FLAGS = ["shuffle_questions", "shuffle_options"];

/**
 * 考卷設定（F-08、F-10、F-31）：標題、限時、及格分、可作答次數、開放時段、題目與選項亂序。
 * 草稿全部可改；已發佈只能改標題與延長結束時間；已關閉只能改標題。只送出有改動的欄位。
 */
export class ExamSettings {
    /** @param {{ onSaved?: () => void }} hooks */
    constructor(hooks = {}) {
        this.hooks = hooks;
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div id="esModal" class="quiz-modal-overlay qe-overlay">
                <div class="result-box es-box">
                    <h3 id="esTitle">考卷設定</h3>
                    <p id="esNote" class="es-note"></p>
                    <form id="esForm" class="es-form" novalidate>
                        <label>標題<input name="title" type="text" maxlength="100" required /></label>
                        <div class="es-row">
                            <label>限時（分鐘）<input name="duration_min" type="number" min="1" max="1440" required /></label>
                            <label>及格分數<input name="pass_score" type="number" min="0" step="0.5" required /></label>
                            <label>可作答次數<input name="max_attempts" type="number" min="1" max="100" required /></label>
                        </div>
                        <div class="es-row">
                            <label>開始時間（不填＝立即開放）<input name="start_time" type="datetime-local" /></label>
                            <label>結束時間（不填＝不限）<input name="end_time" type="datetime-local" /></label>
                        </div>
                        <fieldset class="es-checks">
                            <legend>防止互相抄答案（每位學生看到的順序不同）</legend>
                            <label><input name="shuffle_questions" type="checkbox" /> 題目順序隨機</label>
                            <label><input name="shuffle_options" type="checkbox" /> 選項順序隨機（是非題除外）</label>
                        </fieldset>
                        <p id="esErr" class="qe-error" role="alert"></p>
                        <div class="modal-actions">
                            <button type="button" class="btn-cancel" id="esCancel">取消</button>
                            <button type="submit" class="btn-confirm" id="esSave">儲存設定</button>
                        </div>
                    </form>
                </div>
            </div>`
        );
        this.root = document.getElementById("esModal");
        this.form = document.getElementById("esForm");
        document.getElementById("esCancel").onclick = () => this.close();
        this.form.onsubmit = (e) => {
            e.preventDefault();
            this.save();
        };
    }

    close() {
        this.root.classList.remove("active");
    }

    async open(examId) {
        this.examId = examId;
        this.form.reset();
        document.getElementById("esErr").textContent = "";
        document.getElementById("esNote").textContent = "載入中…";
        this.root.classList.add("active");
        try {
            const e = (await api.examDetail(examId)).data;
            this.orig = {
                title: e.title ?? "",
                duration_min: String(e.duration_min ?? ""),
                pass_score: String(Number(e.pass_score ?? 60)),
                max_attempts: String(e.max_attempts ?? 1),
                start_time: toLocalInput(e.start_time),
                end_time: toLocalInput(e.end_time),
                shuffle_questions: Boolean(e.shuffle_questions),
                shuffle_options: Boolean(e.shuffle_options),
            };
            for (const [k, v] of Object.entries(this.orig)) {
                if (FLAGS.includes(k)) this.form.elements[k].checked = v;
                else this.form.elements[k].value = v;
            }
            document.getElementById("esTitle").textContent = `【${e.title}】考卷設定`;
            const locked = e.status === "draft" ? [] : e.status === "published" ? ["duration_min", "pass_score", "max_attempts", "start_time", ...FLAGS] : ["duration_min", "pass_score", "max_attempts", "start_time", "end_time", ...FLAGS];
            for (const k of Object.keys(this.orig)) this.form.elements[k].disabled = locked.includes(k);
            document.getElementById("esNote").textContent =
                e.status === "draft" ? "草稿可以改所有設定。"
                : e.status === "published" ? "已發佈：只能改標題，或把結束時間往後延（清空＝不限）。要改其他設定請先「撤回」成草稿。"
                : "已關閉：只能改標題。";
        } catch (err) {
            document.getElementById("esNote").innerHTML = `<span style="color:#b00020">${esc(describeError(err))}</span>`;
        }
    }

    async save() {
        const err = document.getElementById("esErr");
        err.textContent = "";
        const f = this.form.elements;
        const body = {};
        for (const k of Object.keys(this.orig)) {
            if (f[k].disabled) continue;
            if (FLAGS.includes(k)) {
                if (f[k].checked !== this.orig[k]) body[k] = f[k].checked;
                continue;
            }
            const v = f[k].value.trim();
            if (v === this.orig[k]) continue;
            if (k === "title") body.title = v;
            else if (k === "start_time" || k === "end_time") body[k] = v ? `${v}:00` : null;
            else body[k] = Number(v);
        }
        if (!f.title.value.trim()) return void (err.textContent = "標題不能空白");
        if (Object.keys(body).length === 0) return this.close();
        await withBusy(document.getElementById("esSave"), async () => {
            try {
                await api.updateExam(this.examId, body);
                toast("考卷設定已儲存", "success");
                this.close();
                this.hooks.onSaved?.();
            } catch (e) {
                const fields = (e.details ?? []).map((d) => d.field ?? d).filter((x) => typeof x === "string");
                err.textContent = describeError(e) + (fields.length ? `（${fields.join("、")}）` : "");
            }
        });
    }
}
