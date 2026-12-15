import { api, describeError } from "../api.js";
import { formatDateTime, toast, withBusy } from "../ui/dom.js";
import { REJECT_REASONS } from "./labels.js";
import { esc, headHtml, pagerHtml, bindPager, chip, showError } from "./ui.js";

/** 老師審核：待審核清單（核准／退回並選原因）＋審核歷史 */
export async function mount(container, ctx) {
    let historyPage = 1;
    let decision = "";

    container.innerHTML = `
        ${headHtml("老師審核", "核准之後，老師才能登入、出題、看班級。被退回的人下次登入會看到原因，改好可以再申請。")}
        <section class="a-panel" aria-labelledby="aPendingTitle">
            <div class="a-panel-head">
                <h2 class="a-h2 gold" id="aPendingTitle">等你審核的老師</h2>
                <span class="a-muted small" id="aPendCount"></span>
            </div>
            <div id="aPending" class="a-loading">載入中…</div>
        </section>
        <section class="a-panel" aria-labelledby="aHistTitle">
            <div class="a-panel-head">
                <h2 class="a-h2" id="aHistTitle">審核過的人</h2>
                <select id="aHistFilter" class="a-select" aria-label="篩選結果">
                    <option value="">全部結果</option><option value="approved">只看核准</option><option value="rejected">只看退回</option>
                </select>
            </div>
            <div id="aHistory" class="a-loading">載入中…</div>
        </section>`;
    container.style.display = "flex";
    container.style.flexDirection = "column";
    container.style.gap = "28px";
    const pendingBox = container.querySelector("#aPending");
    const histBox = container.querySelector("#aHistory");
    container.querySelector("#aHistFilter").onchange = (e) => {
        decision = e.target.value;
        historyPage = 1;
        loadHistory();
    };

    // ---------------- 待審核
    function pendingCard(u) {
        return `
        <article class="a-pend" data-id="${u.user_id}">
            <div class="a-initial" aria-hidden="true">${esc([...u.username][0] ?? "?")}</div>
            <div class="a-pend-main">
                <span class="a-pend-name">${esc(u.username)}</span>
                <span class="a-pend-meta">${esc(u.email)}・申請於 ${formatDateTime(u.applied_at)}</span>
                <span class="a-pend-note">${u.application_note ? esc(u.application_note) : "（沒有填寫申請說明）"}</span>
            </div>
            <div class="a-pend-actions" data-slot="actions">
                <button type="button" class="a-btn gold" data-act="approve">核准</button>
                <button type="button" class="a-btn" data-act="reject">退回</button>
            </div>
        </article>`;
    }

    async function loadPending() {
        try {
            const r = await api.admin.pendingTeachers({ per_page: 50 });
            ctx.setBadge(r.meta.total);
            container.querySelector("#aPendCount").textContent = r.meta.total ? `${r.meta.total} 位等待審核` : "";
            pendingBox.classList.remove("a-loading");
            if (r.data.length === 0) {
                pendingBox.innerHTML = `<div class="a-empty">沒有人在排隊，現在很清閒。</div>`;
                return;
            }
            pendingBox.innerHTML = r.data.map(pendingCard).join("") + (r.meta.total > r.data.length ? `<p class="a-muted small">只顯示最早的 ${r.data.length} 筆，共 ${r.meta.total} 筆。</p>` : "");
            pendingBox.querySelectorAll(".a-pend").forEach(bindCard);
        } catch (err) {
            showError(pendingBox, describeError(err), loadPending);
        }
    }

    function bindCard(card) {
        const id = Number(card.dataset.id);
        const slot = card.querySelector('[data-slot="actions"]');
        const idle = slot.innerHTML;

        const reset = () => {
            slot.innerHTML = idle;
            bindIdle();
        };

        async function done(promise, okText) {
            try {
                await promise;
                toast(okText, "success");
                await Promise.all([loadPending(), loadHistory()]);
            } catch (err) {
                toast(describeError(err), "error");
                // 例如另一位管理員剛處理過（NOT_PENDING）：重新整理清單
                if (err.code === "NOT_PENDING") await Promise.all([loadPending(), loadHistory()]);
                else reset();
            }
        }

        function bindIdle() {
            slot.querySelector('[data-act="approve"]').onclick = () => {
                // 核准後無法在這裡撤銷，所以多一個確認步驟
                slot.innerHTML = `<span class="a-muted small">確定核准？</span>
                    <button type="button" class="a-btn gold" data-act="yes">確定核准</button>
                    <button type="button" class="a-btn" data-act="cancel">取消</button>`;
                slot.querySelector('[data-act="cancel"]').onclick = reset;
                const yes = slot.querySelector('[data-act="yes"]');
                yes.focus();
                yes.onclick = () => withBusy(yes, () => done(api.admin.approveTeacher(id), "已核准，對方現在可以登入"));
            };
            slot.querySelector('[data-act="reject"]').onclick = openRejectForm;
        }

        function openRejectForm() {
            card.querySelector(".a-reject")?.remove();
            let reason = "";
            const form = document.createElement("form");
            form.className = "a-reject";
            form.innerHTML = `
                <span class="a-reject-title" id="aRTitle${id}">退回原因（會顯示給該老師，必選）</span>
                <div class="a-pills" role="group" aria-labelledby="aRTitle${id}">
                    ${Object.entries(REJECT_REASONS)
                        .map(([code, label]) => `<button type="button" class="a-pill" data-code="${code}" aria-pressed="false">${esc(label)}</button>`)
                        .join("")}
                </div>
                <label class="a-field"><span>補充說明（選填，最多 255 字；選「其他」必填）</span>
                    <textarea name="note" rows="2" maxlength="255"></textarea></label>
                <div class="a-actions" style="margin:0;justify-content:flex-start">
                    <button type="submit" class="a-btn danger" disabled>確認退回</button>
                    <button type="button" class="a-btn" data-act="cancel">取消</button>
                </div>`;
            card.appendChild(form);
            slot.querySelector('[data-act="reject"]').disabled = true;

            const submit = form.querySelector('[type="submit"]');
            const sync = () => {
                form.querySelectorAll(".a-pill").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.code === reason)));
                const needNote = reason === "other" && form.note.value.trim() === "";
                submit.disabled = !reason || needNote; // 選了原因（其他還要寫說明）才能按
            };
            form.querySelectorAll(".a-pill").forEach((b) => {
                b.onclick = () => {
                    reason = b.dataset.code;
                    sync();
                };
            });
            form.addEventListener("input", sync);
            form.querySelector('[data-act="cancel"]').onclick = () => {
                form.remove();
                slot.querySelector('[data-act="reject"]').disabled = false;
            };
            form.onsubmit = (e) => {
                e.preventDefault();
                const body = { reason_code: reason };
                if (form.note.value.trim()) body.reason_note = form.note.value.trim();
                withBusy(submit, () => done(api.admin.rejectTeacher(id, body), "已退回"));
            };
        }
        bindIdle();
    }

    // ---------------- 歷史
    let histSeq = 0;
    async function loadHistory() {
        const mine = ++histSeq;
        try {
            const r = await api.admin.reviews({ page: historyPage, per_page: 10, decision });
            if (mine !== histSeq) return;
            histBox.classList.remove("a-loading");
            if (r.data.length === 0) {
                histBox.innerHTML = `<div class="a-empty">還沒有審核過任何人。</div>`;
                return;
            }
            histBox.innerHTML = `
                <div class="a-rows">${r.data
                    .map(
                        (h) => `<div class="a-row" data-decision="${h.decision}">
                            <span class="t">${formatDateTime(h.created_at)}</span>
                            <span class="name"><strong>${esc(h.teacher.username)}</strong> <span class="a-muted">${esc(h.teacher.email)}</span></span>
                            ${h.decision === "approved" ? chip("核准", "ok") : chip("退回", "bad")}
                            <span class="why">${h.reason_code ? esc(REJECT_REASONS[h.reason_code] ?? h.reason_code) + (h.reason_note ? `：${esc(h.reason_note)}` : "") : "—"}　<span class="a-muted">由 ${esc(h.admin.username)} 處理</span></span>
                        </div>`
                    )
                    .join("")}</div>${pagerHtml(r.meta)}`;
            bindPager(histBox, (p) => {
                historyPage = p;
                loadHistory();
            });
        } catch (err) {
            if (mine === histSeq) showError(histBox, describeError(err), loadHistory);
        }
    }

    await Promise.all([loadPending(), loadHistory()]);
}
