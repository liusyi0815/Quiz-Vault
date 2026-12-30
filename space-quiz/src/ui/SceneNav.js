import { esc } from "./dom.js";

/**
 * 手機、平板用的操作按鈕：這些裝置沒有方向鍵，也看不到滑鼠移上去才出現的提示。
 *  - 宇宙總覽：左上加入／創建課程、右上個人檔案、左右切換星球
 *  - 課程星球：下方兩顆按鈕，等同點書本和鉛筆
 * 電腦（寬螢幕＋滑鼠）由 CSS 隱藏，維持原本直接點 3D 物件的操作。
 */
export class SceneNav {
    /**
     * @param {{ joinLabel:string, tools:{label:string,onClick:()=>void}[],
     *           onJoin:()=>void, onProfile:()=>void, onPrev:()=>void, onNext:()=>void }} o
     */
    constructor(o) {
        document.body.insertAdjacentHTML(
            "beforeend",
            `<div class="scene-nav" data-mode="galaxy">
                <button type="button" class="top-left-join-btn" data-nav="join"><i class="mini-planet-icon" aria-hidden="true"></i>${esc(o.joinLabel)}</button>
                <button type="button" class="top-left-join-btn nav-profile" data-nav="profile">個人檔案</button>
                <button type="button" class="nav-arrow prev" data-nav="prev" aria-label="上一門課程">‹</button>
                <button type="button" class="nav-arrow next" data-nav="next" aria-label="下一門課程">›</button>
                <div class="nav-tools">${o.tools.map((t, i) => `<button type="button" data-tool="${i}">${esc(t.label)}</button>`).join("")}</div>
            </div>`
        );
        this.root = document.body.lastElementChild;
        const on = (name, fn) => this.root.querySelector(`[data-nav="${name}"]`).addEventListener("click", fn);
        on("join", o.onJoin);
        on("profile", o.onProfile);
        on("prev", o.onPrev);
        on("next", o.onNext);
        this.root.querySelectorAll("[data-tool]").forEach((b) => b.addEventListener("click", () => o.tools[Number(b.dataset.tool)].onClick()));
    }

    /** @param {"galaxy"|"course"} mode */
    setMode(mode) {
        this.root.dataset.mode = mode;
    }

    /** 只有一門課時不用顯示左右切換 */
    setCount(n) {
        this.root.classList.toggle("single", n < 2);
    }
}
