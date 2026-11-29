/** 題目 CSV 匯入：解析檔案、轉成後端的匯入格式，並產生範本。 */

export const TEMPLATE_HEADERS = ["章節", "題型", "題目", "難度", "選項A", "選項B", "選項C", "選項D", "選項E", "選項F", "正確答案", "解析", "標籤"];

export const TEMPLATE_ROWS = [
    ["第一章", "單選", "SQL 中用來查詢資料的指令是？", "簡單", "SELECT", "INSERT", "DELETE", "UPDATE", "", "", "A", "SELECT 用來查詢資料", "SQL;基礎"],
    ["第一章", "多選", "下列哪些屬於 DML 指令？", "中等", "SELECT", "INSERT", "CREATE", "GRANT", "", "", "A,B", "CREATE 屬於 DDL", "SQL"],
    ["第二章", "是非", "主鍵（PRIMARY KEY）的值可以重複。", "簡單", "", "", "", "", "", "", "錯", "主鍵必須唯一", ""],
    ["第二章", "簡答", "請說明正規化的目的。", "困難", "", "", "", "", "", "", "", "減少資料重複與更新異常", ""],
];

const csvCell = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** 範本 Blob（UTF-8 + BOM，Excel 直接開得起來） */
export function templateBlob() {
    const lines = [TEMPLATE_HEADERS, ...TEMPLATE_ROWS].map((r) => r.map(csvCell).join(","));
    return new Blob(["﻿" + lines.join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
}

/** 讀檔：先當 UTF-8，不行就當 Big5（台灣 Excel 另存的 CSV 常是 Big5） */
export async function readCsvFile(file) {
    const buf = await file.arrayBuffer();
    try {
        return new TextDecoder("utf-8", { fatal: true }).decode(buf).replace(/^﻿/, "");
    } catch {
        return new TextDecoder("big5").decode(buf);
    }
}

/** RFC 4180：支援引號、欄位內的逗號與換行、CRLF */
export function parseCsv(text) {
    const rows = [];
    let row = [];
    let cell = "";
    let quoted = false;
    for (let i = 0; i < text.length; i++) {
        const c = text[i];
        if (quoted) {
            if (c === '"') {
                if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
            } else cell += c;
        } else if (c === '"') quoted = true;
        else if (c === ",") { row.push(cell); cell = ""; }
        else if (c === "\n" || c === "\r") {
            if (c === "\r" && text[i + 1] === "\n") i++;
            row.push(cell); cell = "";
            rows.push(row); row = [];
        } else cell += c;
    }
    if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

const TYPE = { 單選: "single", 單選題: "single", single: "single", 多選: "multiple", 多選題: "multiple", multiple: "multiple", 是非: "truefalse", 是非題: "truefalse", truefalse: "truefalse", tf: "truefalse", 簡答: "short", 簡答題: "short", short: "short" };
const DIFF = { 簡單: 1, 易: 1, 容易: 1, 1: 1, 中等: 2, 中: 2, 普通: 2, 2: 2, 困難: 3, 難: 3, 3: 3 };
const TRUE_SET = new Set(["對", "是", "o", "true", "t", "1", "正確"]);
const FALSE_SET = new Set(["錯", "否", "x", "false", "f", "0", "錯誤"]);
const LETTERS = "ABCDEFGH";

/**
 * @returns {{ questions: object[], problems: {row:number, field:string, reason:string}[] }}
 * 列號與試算表一致（標題列是第 1 列）。
 */
export function toQuestions(rows) {
    const problems = [];
    if (!rows.length) return { questions: [], problems: [{ row: 1, field: "", reason: "檔案是空的" }] };
    const head = rows[0].map((h) => h.trim());
    const col = (name) => head.indexOf(name);
    const need = ["章節", "題型", "題目"].filter((n) => col(n) < 0);
    if (need.length) return { questions: [], problems: [{ row: 1, field: "標題列", reason: `缺少欄位：${need.join("、")}（請用範本）` }] };
    const optCols = [...LETTERS].map((L) => col("選項" + L));

    const questions = [];
    rows.slice(1).forEach((r, idx) => {
        const row = idx + 2;
        const get = (name) => (col(name) >= 0 ? (r[col(name)] ?? "").trim() : "");
        const bad = (field, reason) => problems.push({ row, field, reason });

        const typeRaw = get("題型");
        const type = TYPE[typeRaw.toLowerCase()] ?? TYPE[typeRaw];
        if (!type) { bad("題型", `看不懂「${typeRaw}」，請填 單選／多選／是非／簡答`); return; }
        const diffRaw = get("難度");
        const difficulty = diffRaw === "" ? 1 : DIFF[diffRaw];
        if (!difficulty) { bad("難度", `看不懂「${diffRaw}」，請填 簡單／中等／困難`); return; }

        const q = {
            row, chapter: get("章節"), type, content: get("題目"), difficulty,
            tags: get("標籤").split(/[;；、,，]/).map((t) => t.trim()).filter(Boolean),
        };
        const explanation = get("解析");
        if (explanation) q.explanation = explanation;

        const answer = get("正確答案");
        if (type === "truefalse") {
            const a = answer.toLowerCase();
            if (!TRUE_SET.has(a) && !FALSE_SET.has(a)) { bad("正確答案", "是非題請填 對 或 錯"); return; }
            const yes = TRUE_SET.has(a);
            q.options = [{ content: "對", is_correct: yes }, { content: "錯", is_correct: !yes }];
        } else if (type === "single" || type === "multiple") {
            const picked = new Set(answer.toUpperCase().replace(/[^A-H]/g, "").split(""));
            const options = [];
            let ok = true;
            optCols.forEach((c, i) => {
                const text = c >= 0 ? (r[c] ?? "").trim() : "";
                if (text) options.push({ content: text, is_correct: picked.has(LETTERS[i]) });
                else if (picked.has(LETTERS[i])) { bad("正確答案", `答案 ${LETTERS[i]} 沒有對應的選項`); ok = false; }
            });
            if (!ok) return;
            if (!picked.size || picked.has("")) { bad("正確答案", "請填正確答案的字母，例如 A 或 A,C"); return; }
            q.options = options;
        }
        questions.push(q);
    });
    if (!questions.length && !problems.length) problems.push({ row: 2, field: "", reason: "沒有任何題目" });
    return { questions, problems };
}
