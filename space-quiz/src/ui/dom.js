/** 小工具：跳脫文字、提示訊息。API 回來的任何文字（題目、課程名稱、姓名…）一律先 esc() 再放進 innerHTML。 */

export function esc(value) {
    return String(value ?? "")
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

let toastTimer = null;

/** 畫面下方的短暫提示。type：info（預設）| error | success */
export function toast(message, type = "info", ms = 3500) {
    let el = document.getElementById("appToast");
    if (!el) {
        el = document.createElement("div");
        el.id = "appToast";
        el.className = "app-toast";
        el.setAttribute("role", "status");
        document.body.appendChild(el);
    }
    el.textContent = message;
    el.dataset.type = type;
    el.classList.add("visible");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove("visible"), ms);
}

/**
 * 取代瀏覽器內建的 confirm()：內建的標題固定是「localhost:5173 說」，改不了。
 * 用法：if (!(await confirmBox("確定要交卷嗎？"))) return;
 * 選項：image（訊息下方放一張圖，給網址）、danger（確定鈕用紅色）。
 * @returns {Promise<boolean>} 按「確定」為 true；按「取消」、Esc、點外面為 false
 */
export function confirmBox(message, { title = "系統提醒", okText = "確定", cancelText = "取消", image = null, danger = false } = {}) {
    return new Promise((resolve) => {
        const root = document.createElement("div");
        root.className = "modal-overlay active sys-confirm";
        root.setAttribute("role", "alertdialog");
        root.setAttribute("aria-modal", "true");
        root.innerHTML = `
            <div class="modal-box">
                <h3>${esc(title)}</h3>
                <p class="sys-confirm-msg">${esc(message)}</p>
                ${image ? `<img class="sys-confirm-img" src="${esc(image)}" alt="" />` : ""}
                <div class="modal-actions">
                    <button type="button" class="btn-cancel">${esc(cancelText)}</button>
                    <button type="button" class="btn-confirm${danger ? " btn-danger" : ""}">${esc(okText)}</button>
                </div>
            </div>`;
        const done = (value) => {
            document.removeEventListener("keydown", onKey, true);
            root.remove();
            resolve(value);
        };
        const onKey = (e) => {
            if (e.key === "Escape") { e.stopPropagation(); done(false); }
        };
        root.querySelector(".btn-cancel").onclick = () => done(false);
        root.querySelector(".btn-confirm").onclick = () => done(true);
        root.addEventListener("mousedown", (e) => { if (e.target === root) done(false); });
        document.addEventListener("keydown", onKey, true);
        document.body.appendChild(root);
        root.querySelector(".btn-confirm").focus();
    });
}

/** 讓按鈕在非同步工作進行中不能重複點擊 */
export async function withBusy(button, fn) {
    if (button.disabled) return;
    const label = button.textContent;
    button.disabled = true;
    try {
        return await fn();
    } finally {
        button.disabled = false;
        button.textContent = label;
    }
}

export function formatDateTime(iso) {
    if (!iso) return "—";
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}/${p(d.getMonth() + 1)}/${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function formatScore(n) {
    if (n === null || n === undefined) return "—";
    return Number.isInteger(Number(n)) ? String(Number(n)) : Number(n).toFixed(1);
}
