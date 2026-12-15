import { api, describeError } from "../api.js";
import { formatDateTime } from "../ui/dom.js";
import { ACTIONS, describeAudit } from "./labels.js";
import { esc, headHtml, orb, showError } from "./ui.js";

const nf = new Intl.NumberFormat("zh-TW");

function stat(label, value, { href, note, noteKind = "", small = false, planet = 1 } = {}) {
    const tag = href ? "a" : "div";
    return `<${tag} class="a-stat${small ? " small-card" : ""}" ${href ? `href="${href}"` : ""}>
        ${orb(planet)}
        <span class="a-stat-label">${esc(label)}</span>
        <strong class="a-stat-value">${nf.format(value)}</strong>
        ${note ? `<span class="a-stat-note ${noteKind}">${esc(note)}</span>` : ""}
    </${tag}>`;
}

/** 取一個好看的 y 軸上限（1、2、5 × 10^n） */
function niceMax(v) {
    if (v <= 5) return 5;
    const p = 10 ** Math.floor(Math.log10(v));
    for (const m of [1, 2, 5, 10]) if (v <= m * p) return m * p;
    return v;
}

/** 每日作答量：每天兩根柱子（開始作答、交卷），純 SVG */
export function barChart(series) {
    const W = 720, H = 240, L = 40, R = 8, T = 12, B = 34;
    const max = niceMax(Math.max(1, ...series.flatMap((s) => [s.started, s.submitted])));
    const plotW = W - L - R, plotH = H - T - B;
    const slot = plotW / series.length;
    const bw = Math.max(3, Math.min(18, slot * 0.34));
    const y = (v) => T + plotH - (v / max) * plotH;
    const every = Math.ceil(series.length / 10);

    const grid = [0, 0.25, 0.5, 0.75, 1]
        .map((f) => {
            const v = Math.round(max * f);
            return `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" class="grid"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" class="tick">${v}</text>`;
        })
        .join("");
    const bars = series
        .map((s, i) => {
            const cx = L + slot * i + slot / 2;
            const day = s.date.slice(5).replace("-", "/");
            const rect = (x, v, cls) => (v > 0 ? `<rect x="${x}" y="${y(v)}" width="${bw}" height="${T + plotH - y(v)}" rx="2" class="${cls}"/>` : "");
            return `<g><title>${esc(`${day}：開始 ${s.started} 次、交卷 ${s.submitted} 次`)}</title>
                ${rect(cx - bw - 1, s.started, "bar-a")}${rect(cx + 1, s.submitted, "bar-b")}
                <rect x="${cx - slot / 2}" y="${T}" width="${slot}" height="${plotH}" fill="transparent"/>
                ${i % every === 0 || i === series.length - 1 ? `<text x="${cx}" y="${H - 12}" text-anchor="middle" class="tick">${esc(day)}</text>` : ""}
            </g>`;
        })
        .join("");
    const rows = series.map((s) => `<tr><td>${esc(s.date)}</td><td>${s.started}</td><td>${s.submitted}</td></tr>`).join("");

    return `
        <div class="a-legend"><span><i class="sw a"></i>開始作答</span><span><i class="sw b"></i>交卷</span></div>
        <svg viewBox="0 0 ${W} ${H}" class="a-chart" role="img" aria-label="最近 ${series.length} 天每日開始作答與交卷次數">${grid}${bars}</svg>
        <table class="sr-only"><caption>每日作答量</caption><thead><tr><th>日期</th><th>開始作答</th><th>交卷</th></tr></thead><tbody>${rows}</tbody></table>`;
}

/** 今天與昨天比較：昨天沒有作答就不顯示百分比（不能除以 0） */
function compareNote(series) {
    const today = series.at(-1)?.started ?? 0;
    const yesterday = series.at(-2)?.started ?? 0;
    if (yesterday === 0) return { note: today === 0 ? "今天還沒有人作答" : "昨天沒人作答，沒得比", noteKind: "" };
    const pct = Math.round(((today - yesterday) / yesterday) * 100);
    return { note: `比昨天 ${pct >= 0 ? "+" : ""}${pct}%`, noteKind: pct >= 0 ? "up" : "" };
}

function greeting() {
    const h = new Date().getHours();
    return h < 5 ? "夜深了" : h < 12 ? "早安" : h < 18 ? "午安" : "晚上好";
}

/** 總覽：數據卡、近期作答量、待審核老師、最近操作紀錄 */
export async function mount(container, ctx) {
    let days = 7;
    container.innerHTML = `
        ${headHtml(`${greeting()}，${ctx.user.username}`, "這是今天全站的狀況。", `<label class="a-search">找帳號
            <input type="search" id="aSearch" placeholder="輸入姓名或 Email，按 Enter" /></label>`)}
        <div id="aDash" class="a-loading">載入中…</div>`;
    const box = container.querySelector("#aDash");
    container.querySelector("#aSearch").onkeydown = (e) => {
        if (e.key === "Enter" && e.target.value.trim()) location.hash = `#/users?q=${encodeURIComponent(e.target.value.trim())}`;
    };

    async function load() {
        try {
            const [ov, daily, pend, logs] = await Promise.all([
                api.admin.overview(),
                api.admin.dailyAttempts(Math.max(days, 7)),
                api.admin.pendingTeachers({ per_page: 3 }),
                api.admin.auditLogs({ per_page: 5 }),
            ]);
            const o = ov.data;
            const series = daily.data.series;
            const shown = series.slice(-days);
            const todayCard = compareNote(series);
            ctx.setBadge(pend.meta.total);
            box.classList.remove("a-loading");
            box.style.display = "flex";
            box.style.flexDirection = "column";
            box.style.gap = "28px";
            box.innerHTML = `
                <section aria-label="全站數據" class="a-stats">
                    ${stat("學生", o.users.students, { planet: 2, note: o.users.disabled ? `其中 ${o.users.disabled} 個帳號已停用` : "全部都正常使用" })}
                    ${stat("老師", o.users.teachers, { planet: 4, note: o.users.pending_teachers ? `${o.users.pending_teachers} 位在等你審核` : "沒有人在排隊審核", noteKind: o.users.pending_teachers ? "warn" : "" })}
                    ${stat("題庫題目", o.content.questions, { planet: 6, note: `目前有 ${o.content.exams.published} 份考卷開放中` })}
                    ${stat("今天開始作答", series.at(-1)?.started ?? 0, { planet: 8, ...todayCard })}
                </section>
                <section aria-label="更多數據" class="a-stats">
                    ${stat("管理員", o.users.admins, { small: true, planet: 1 })}
                    ${stat("課程", o.content.courses, { small: true, planet: 3 })}
                    ${stat("累計作答", o.attempts.total, { small: true, planet: 5 })}
                    ${stat("等老師批改", o.attempts.submitted, { small: true, planet: 7 })}
                </section>
                <div class="a-cols">
                    <section class="a-panel wide" aria-labelledby="aChartT">
                        <div class="a-card-head">
                            <h2 class="a-h2" id="aChartT">最近 ${days} 天，大家作答了多少</h2>
                            <div class="a-seg" role="group" aria-label="天數">
                                ${[7, 14, 30].map((n) => `<button type="button" data-days="${n}" class="${n === days ? "on" : ""}" aria-pressed="${n === days}">${n} 天</button>`).join("")}
                            </div>
                        </div>
                        ${shown.every((s) => s.started === 0 && s.submitted === 0) ? `<p class="a-muted small" style="margin:0">這 ${days} 天都還沒有人作答，圖表是空的。</p>` : ""}
                        ${barChart(shown)}
                    </section>
                    <section class="a-panel narrow" aria-labelledby="aPendT">
                        <h2 class="a-h2 gold" id="aPendT">等你審核的老師</h2>
                        ${
                            pend.data.length === 0
                                ? '<div class="a-empty">沒有人在排隊，現在很清閒。</div>'
                                : pend.data
                                      .map(
                                          (u) => `<div class="a-pend" style="padding:10px 0">
                                            <div class="a-initial" aria-hidden="true">${esc([...u.username][0] ?? "?")}</div>
                                            <div class="a-pend-main"><span class="a-pend-name">${esc(u.username)}</span>
                                            <span class="a-pend-meta">${esc(u.email)}・${formatDateTime(u.applied_at)}</span></div></div>`
                                      )
                                      .join("")
                        }
                        <a class="a-btn gold" href="#/reviews">${pend.meta.total ? `去審核（共 ${pend.meta.total} 位）` : "看過去的審核紀錄"}</a>
                    </section>
                </div>
                <section class="a-panel" aria-labelledby="aLogT">
                    <div class="a-panel-head"><h2 class="a-h2" id="aLogT">最近發生的事</h2><a href="#/audit" class="small">看全部</a></div>
                    ${
                        logs.data.length === 0
                            ? '<div class="a-empty">還沒有任何紀錄。</div>'
                            : `<div class="a-rows">${logs.data
                                  .map((l) => `<div class="a-row"><span class="t">${formatDateTime(l.created_at)}</span><span class="who">${esc(l.actor.username)}</span><span class="what">${esc(ACTIONS[l.action] ?? l.action)}：${esc(describeAudit(l))}</span></div>`)
                                  .join("")}</div>`
                    }
                </section>`;
            box.querySelectorAll("[data-days]").forEach((b) => {
                b.onclick = () => {
                    days = Number(b.dataset.days);
                    load();
                };
            });
        } catch (err) {
            showError(box, describeError(err), load);
        }
    }
    await load();
}
