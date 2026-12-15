import { api, describeError } from "../api.js";
import { confirmDialog, esc, headHtml, pagerHtml, bindPager, showError, debounce } from "./ui.js";

/** 標籤管理（F-07）：全站共用的標籤清單，看每個標籤用在幾題、新增、刪除（刪除只拿掉與題目的關聯，題目不受影響）。 */
export async function mount(container) {
    const f = { q: "", page: 1 };
    container.innerHTML = `
        ${headHtml("標籤", "老師出題時打的標籤都在這裡。刪掉標籤只會把它從題目上拿掉，題目本身不會被刪。")}
        <section class="a-panel">
            <form id="aTagNew" class="a-filters" novalidate>
                <label class="a-field inline"><span>新增標籤</span><input id="aTagName" type="text" maxlength="50" placeholder="例如：SQL" /></label>
                <button type="submit" class="a-btn primary" style="margin-bottom:10px">新增</button>
                <label class="a-field inline" style="margin-left:auto"><span>搜尋</span><input id="aTagQ" type="search" placeholder="標籤名稱" /></label>
            </form>
            <p class="a-error" role="alert" id="aTagErr"></p>
            <div id="aTags" class="a-loading">載入中…</div>
        </section>`;
    const box = container.querySelector("#aTags");
    const err = container.querySelector("#aTagErr");

    let seq = 0;
    async function load() {
        const mine = ++seq;
        try {
            const r = await api.tags({ ...f, per_page: 30 });
            if (mine !== seq) return;
            box.classList.remove("a-loading");
            if (r.data.length === 0) {
                box.innerHTML = `<div class="a-empty"><p>${f.q ? "找不到符合的標籤。" : "還沒有任何標籤。老師出題時填的標籤會出現在這裡。"}</p></div>`;
                return;
            }
            box.innerHTML = `
                <div class="a-table-wrap"><table class="a-table">
                    <thead><tr><th>標籤</th><th class="right">用在幾題</th><th class="right">操作</th></tr></thead>
                    <tbody>${r.data
                        .map(
                            (t) => `<tr><td>${esc(t.name)}</td><td class="right">${t.question_count}</td>
                            <td class="right"><button type="button" class="a-btn small danger-ghost" data-del="${t.tag_id}" data-name="${esc(t.name)}" data-n="${t.question_count}">刪除</button></td></tr>`
                        )
                        .join("")}</tbody>
                </table></div>${pagerHtml(r.meta)}`;
            bindPager(box, (p) => {
                f.page = p;
                load();
            });
            box.querySelectorAll("[data-del]").forEach((b) => (b.onclick = () => remove(+b.dataset.del, b.dataset.name, +b.dataset.n)));
        } catch (e) {
            if (mine === seq) showError(box, describeError(e), load);
        }
    }

    async function remove(id, name, n) {
        const yes = await confirmDialog({
            title: `刪除標籤「${name}」？`,
            body: n ? `這個標籤用在 ${n} 題，刪除後這些題目就不再有這個標籤（題目本身不會被刪）。` : "目前沒有題目用這個標籤。",
            confirmText: "刪除",
            danger: true,
        });
        if (!yes) return;
        try {
            await api.deleteTag(id);
            load();
        } catch (e) {
            err.textContent = describeError(e);
        }
    }

    container.querySelector("#aTagNew").onsubmit = async (e) => {
        e.preventDefault();
        err.textContent = "";
        const input = container.querySelector("#aTagName");
        const name = input.value.trim();
        if (!name) return input.focus();
        try {
            await api.createTag(name);
            input.value = "";
            f.page = 1;
            load();
        } catch (ex) {
            err.textContent = ex.code === "TAG_EXISTS" ? `「${name}」已經有了（大小寫不同也算同一個）。` : describeError(ex);
        }
    };
    container.querySelector("#aTagQ").oninput = debounce((e) => {
        f.q = e.target.value.trim();
        f.page = 1;
        load();
    });
    await load();
}
