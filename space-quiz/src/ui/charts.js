/**
 * 統計圖表（純 SVG / HTML，不用外部套件）。
 * 圖會依容器的實際寬度重畫，所以手機上的字不會跟著縮小。
 * 滑鼠移上去、手指點一下或用 Tab 鍵移到資料上都會顯示數字；每張圖另外附「看數字」表格。
 */
import { esc } from "./dom.js";

const el = (html) => {
    const t = document.createElement("template");
    t.innerHTML = html.trim();
    return t.content.firstElementChild;
};

// ---------------------------------------------------------------- 提示框

let tipEl = null;

function showTip(value, label, x, y) {
    if (!tipEl) {
        tipEl = el(`<div class="ch-tip" role="status"><strong></strong><span></span></div>`);
        document.body.appendChild(tipEl);
    }
    tipEl.firstElementChild.textContent = value;
    tipEl.lastElementChild.textContent = label;
    tipEl.classList.add("visible");
    const r = tipEl.getBoundingClientRect();
    tipEl.style.left = `${Math.max(8, Math.min(x - r.width / 2, window.innerWidth - r.width - 8))}px`;
    tipEl.style.top = `${y - r.height - 12 < 8 ? y + 16 : y - r.height - 12}px`;
}

const hideTip = () => tipEl?.classList.remove("visible");
// 捲動、關閉視窗或點到圖以外的地方，提示就收起來
window.addEventListener("scroll", hideTip, true);
window.addEventListener("keydown", (e) => e.key === "Escape" && hideTip());
window.addEventListener("pointerdown", (e) => !e.target.closest?.("[data-tip]") && hideTip());

/** 每個 [data-tip] 元素自己就是感應範圍 */
function bindTips(root) {
    root.querySelectorAll("[data-tip]").forEach((m) => {
        const show = () => {
            const r = (m.querySelector("[data-mark]") ?? m).getBoundingClientRect();
            showTip(m.dataset.tip, m.dataset.tipLabel ?? "", r.left + r.width / 2, r.top);
        };
        m.addEventListener("pointerenter", show);
        m.addEventListener("click", show);
        m.addEventListener("focus", show);
        m.addEventListener("pointerleave", (e) => e.pointerType === "mouse" && hideTip());
        m.addEventListener("blur", hideTip);
    });
}

// ---------------------------------------------------------------- 共用外框

/** 圖＋可展開的數字表。draw(寬度) 回傳 SVG 字串，容器寬度改變（例如手機轉向）就重畫。 */
function mount(host, { draw, head, rows, tableName }) {
    host.innerHTML = `<div class="ch-plot"></div>
        <details class="ch-table"><summary>看數字</summary>
            <table><caption>${esc(tableName)}</caption>
            <thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead>
            <tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>
        </details>`;
    const plot = host.firstElementChild;
    let last = 0;
    const render = () => {
        const w = Math.floor(plot.clientWidth);
        if (!w || w === last) return;
        last = w;
        hideTip();
        plot.innerHTML = draw(w);
        bindTips(plot);
    };
    render();
    const ro = new ResizeObserver(() => (plot.isConnected ? render() : ro.disconnect()));
    ro.observe(plot);
}

/** 上方兩角圓、底部貼齊基線的直條 */
function column(x, y, w, h) {
    const r = Math.min(4, w / 2, h);
    return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

// ---------------------------------------------------------------- 成績分布

/**
 * @param {{from:number,to:number,count:number}[]} bins 每 10% 一格
 * @param {{passPct?:number|null}} opts 及格線（得分率），只看單份考卷時才有
 */
export function histogram(host, bins, { passPct = null } = {}) {
    const total = bins.reduce((n, b) => n + b.count, 0);
    const max = Math.max(1, ...bins.map((b) => b.count));
    const range = (b) => `${b.from}～${b.to}%`;
    mount(host, {
        tableName: "成績分布",
        head: ["得分率", "作答份數"],
        rows: bins.map((b) => [range(b), b.count]),
        draw(W) {
            const H = 210, L = 14, R = 14, T = 44, B = 44;
            const slot = (W - L - R) / bins.length;
            const bw = Math.min(24, slot - 4);
            const base = H - B;
            const y = (v) => base - (v / max) * (base - T);
            const bars = bins
                .map((b, i) => {
                    const cx = L + slot * i + slot / 2;
                    const pct = total ? Math.round((b.count / total) * 100) : 0;
                    return `<g class="ch-hit" ${b.count ? `tabindex="0" role="img" aria-label="得分率 ${range(b)}：${b.count} 份"` : ""} data-tip="${b.count} 份（${pct}%）" data-tip-label="得分率 ${range(b)}">
                        <rect x="${cx - slot / 2}" y="${T}" width="${slot}" height="${base - T}" fill="transparent"/>
                        ${b.count ? `<path data-mark class="ch-bar" d="${column(cx - bw / 2, y(b.count), bw, base - y(b.count))}"/>
                        <text x="${cx}" y="${y(b.count) - 6}" text-anchor="middle" class="ch-value">${b.count}</text>` : ""}</g>`;
                })
                .join("");
            const ticks = Array.from({ length: 11 }, (_, i) => `<text x="${L + slot * i}" y="${base + 17}" text-anchor="middle" class="ch-tick">${i * 10}</text>`).join("");
            let pass = "";
            if (passPct !== null) {
                const px = L + ((W - L - R) * Math.max(0, Math.min(100, passPct))) / 100;
                const anchor = px > W - 70 ? "end" : px < 70 ? "start" : "middle";
                pass = `<line x1="${px}" x2="${px}" y1="20" y2="${base}" class="ch-ref"/><text x="${px}" y="13" text-anchor="${anchor}" class="ch-ref-label">及格線 ${Math.round(passPct)}%</text>`;
            }
            return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="成績分布圖，共 ${total} 份作答">
                <line x1="${L}" x2="${W - R}" y1="${base}" y2="${base}" class="ch-axis"/>${bars}${pass}${ticks}
                <text x="${W / 2}" y="${H - 6}" text-anchor="middle" class="ch-tick">得分率（%），長條上的數字是作答份數</text></svg>`;
        },
    });
}

// ---------------------------------------------------------------- 成績趨勢

/** @param {{label:string,date:string,pct:number,note:string}[]} points 由舊到新 */
export function trendLine(host, points) {
    mount(host, {
        tableName: "成績趨勢",
        head: ["考卷", "交卷時間", "得分率", "分數"],
        rows: points.map((p) => [p.label, p.date, `${p.pct}%`, p.note]),
        draw(W) {
            const H = 200, L = 34, R = 30, T = 22, B = 30;
            const x = (i) => (points.length === 1 ? (L + W - R) / 2 : L + 8 + ((W - L - R - 8) * i) / (points.length - 1));
            const y = (v) => H - B - (v / 100) * (H - T - B);
            const grid = [0, 25, 50, 75, 100]
                .map((v) => `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="${v ? "ch-grid" : "ch-axis"}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="ch-tick">${v}</text>`)
                .join("");
            const line = points.length > 1 ? `<path class="ch-line" d="${points.map((p, i) => `${i ? "L" : "M"}${x(i)},${y(p.pct)}`).join("")}"/>` : "";
            // 每個點的感應範圍是左右各半個間距的整條直欄，手指也點得到
            const half = points.length > 1 ? (x(1) - x(0)) / 2 : 40;
            const dots = points
                .map((p, i) => `<g class="ch-hit" tabindex="0" role="img" aria-label="${esc(`${p.label}，${p.date}：${p.pct}%`)}" data-tip="${p.pct}%（${esc(p.note)}）" data-tip-label="${esc(`${p.label}・${p.date}`)}">
                    <rect x="${x(i) - half}" y="${T - 10}" width="${half * 2}" height="${H - T - B + 10}" fill="transparent"/>
                    <line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}" class="ch-cross"/>
                    <circle data-mark cx="${x(i)}" cy="${y(p.pct)}" r="5" class="ch-dot"/></g>`)
                .join("");
            const last = points.length - 1;
            const cap = `<text x="${x(last)}" y="${y(points[last].pct) - 11}" text-anchor="middle" class="ch-value">${points[last].pct}%</text>`;
            const dates = points.length > 1
                ? `<text x="${x(0)}" y="${H - 8}" text-anchor="start" class="ch-tick">${esc(points[0].date.slice(0, 10))}</text><text x="${W - 4}" y="${H - 8}" text-anchor="end" class="ch-tick">${esc(points[last].date.slice(0, 10))}</text>`
                : `<text x="${x(0)}" y="${H - 8}" text-anchor="middle" class="ch-tick">${esc(points[0].date.slice(0, 10))}</text>`;
            return `<svg width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" role="group" aria-label="成績趨勢圖，共 ${points.length} 次作答">${grid}${line}${dots}${cap}${dates}</svg>`;
        },
    });
}

// ---------------------------------------------------------------- 橫條（名稱較長的項目）

/**
 * 每列：名稱、橫條、百分比。數字直接寫在旁邊，所以不另外附表格。
 * @param {{name:string,pct:number,detail:string,key?:string|number,current?:boolean}[]} items
 * @param {{weakBelow?:number,pickable?:boolean}} opts weakBelow：低於這個百分比用紅色；pickable：整列可以點
 */
export function barRows(items, { weakBelow = 0, pickable = false } = {}) {
    return `<div class="ch-rows">${items
        .map((it) => {
            const tag = pickable ? "button" : "div";
            const attrs = pickable ? `type="button" data-key="${esc(it.key)}" aria-pressed="${it.current ? "true" : "false"}"` : "";
            return `<${tag} class="ch-row${it.current ? " current" : ""}" ${attrs}>
                <span class="ch-row-name">${esc(it.name)}</span>
                <span class="ch-track" aria-hidden="true"><i class="${it.pct < weakBelow ? "weak" : ""}" style="width:${Math.max(0, Math.min(100, it.pct))}%"></i></span>
                <span class="ch-row-pct">${Math.round(it.pct)}%</span>
                <small class="ch-row-detail">${esc(it.detail)}</small>
            </${tag}>`;
        })
        .join("")}</div>`;
}
