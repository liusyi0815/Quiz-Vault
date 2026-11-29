/** 管理後台共用的小元件：對話框、確認、分頁、狀態標籤。API 回來的文字一律先 esc()。 */
import { esc } from "../ui/dom.js";

export { esc };

/** 品牌：行星加環的小圖示 + 「題庫星空／管理員後台」 */
export function brandHtml() {
    return `<p class="a-brand">
        <svg width="34" height="34" viewBox="0 0 34 34" fill="none" aria-hidden="true"><circle cx="17" cy="17" r="12" stroke="#a99bff" stroke-width="1.5"/><ellipse cx="17" cy="17" rx="16" ry="5" stroke="#a99bff" stroke-width="1.5" transform="rotate(-24 17 17)"/><circle cx="17" cy="17" r="3" fill="#ffd27a"/></svg>
        <span class="a-brand-text"><span class="a-brand-name">題庫星空</span><span class="a-brand-sub">管理員後台</span></span>
    </p>`;
}

/** 每個畫面最上面的標題列 */
export function headHtml(title, sub, extra = "") {
    return `<header class="a-head"><div><h1 class="a-h1">${esc(title)}</h1><p class="a-sub">${esc(sub)}</p></div>${extra}</header>`;
}

/** 開一個原生 <dialog>（自帶焦點鎖定與 Esc 關閉）。回傳 dialog 元素，關閉時自動移除。 */
export function openDialog(html, { wide = false } = {}) {
    const dlg = document.createElement("dialog");
    dlg.className = "a-dialog" + (wide ? " wide" : "");
    dlg.innerHTML = html;
    dlg.addEventListener("close", () => dlg.remove());
    dlg.addEventListener("click", (e) => {
        if (e.target === dlg) dlg.close(); // 點背景關閉
    });
    document.body.appendChild(dlg);
    dlg.showModal();
    return dlg;
}

/** 確認對話框：回傳 Promise<boolean> */
export function confirmDialog({ title, body, confirmText = "確定", danger = false }) {
    return new Promise((resolve) => {
        const dlg = openDialog(`
            <h3>${esc(title)}</h3>
            <p class="a-dialog-body">${body}</p>
            <div class="a-actions">
                <button type="button" class="a-btn" data-act="no">取消</button>
                <button type="button" class="a-btn ${danger ? "danger" : "primary"}" data-act="yes">${esc(confirmText)}</button>
            </div>`);
        let answer = false;
        dlg.addEventListener("click", (e) => {
            const act = e.target.dataset?.act;
            if (act) {
                answer = act === "yes";
                dlg.close();
            }
        });
        dlg.addEventListener("close", () => resolve(answer));
        dlg.querySelector('[data-act="no"]').focus();
    });
}

/** 臨時密碼只出現這一次：顯示並提供複製 */
export function showTempPassword({ title, who, password }) {
    const dlg = openDialog(`
        <h3>${esc(title)}</h3>
        <p class="a-dialog-body">${who}</p>
        <div class="a-secret">
            <code id="aSecret">${esc(password)}</code>
            <button type="button" class="a-btn" id="aCopy">複製</button>
        </div>
        <p class="a-warn">這組密碼只會顯示這一次，關掉就看不到了。請交給本人，對方第一次登入時會被要求改密碼。</p>
        <div class="a-actions"><button type="button" class="a-btn primary" data-close>我已記下，關閉</button></div>`);
    dlg.querySelector("[data-close]").onclick = () => dlg.close();
    dlg.querySelector("#aCopy").onclick = async (e) => {
        try {
            await navigator.clipboard.writeText(password);
            e.target.textContent = "已複製";
        } catch {
            const range = document.createRange();
            range.selectNodeContents(dlg.querySelector("#aSecret"));
            getSelection().removeAllRanges();
            getSelection().addRange(range);
            e.target.textContent = "請按 Ctrl+C";
        }
    };
}

/** 分頁列：meta = { page, per_page, total } */
export function pagerHtml(meta) {
    const pages = Math.max(1, Math.ceil((meta?.total ?? 0) / (meta?.per_page ?? 20)));
    const page = meta?.page ?? 1;
    return `
        <nav class="a-pager" aria-label="分頁">
            <button type="button" class="a-btn" data-page="${page - 1}" ${page <= 1 ? "disabled" : ""}>上一頁</button>
            <span>第 ${page} / ${pages} 頁，共 ${meta?.total ?? 0} 筆</span>
            <button type="button" class="a-btn" data-page="${page + 1}" ${page >= pages ? "disabled" : ""}>下一頁</button>
        </nav>`;
}

/** 在容器上掛分頁點擊 */
export function bindPager(container, onPage) {
    container.querySelectorAll(".a-pager [data-page]").forEach((b) => {
        b.onclick = () => onPage(Number(b.dataset.page));
    });
}

/** 狀態標籤：文字一定要有，顏色只是輔助 */
export function chip(text, kind = "muted") {
    return `<span class="a-chip ${kind}">${esc(text)}</span>`;
}

export function showError(container, message, retry) {
    container.innerHTML = `<div class="a-empty"><p>${esc(message)}</p>${retry ? '<button type="button" class="a-btn" data-retry>重試</button>' : ""}</div>`;
    container.querySelector("[data-retry]")?.addEventListener("click", retry);
}

export const debounce = (fn, ms = 300) => {
    let t;
    return (...a) => {
        clearTimeout(t);
        t = setTimeout(() => fn(...a), ms);
    };
};
