/** CSV 輸出：組成 Excel 直接開得起來的檔案（UTF-8 + BOM、CRLF），並觸發下載。 */

function csvCell(value) {
    let v = String(value ?? "");
    // 開頭是 = + - @ 的「文字」會被 Excel 當成公式執行（姓名是使用者自己填的），前面補一個單引號
    if (typeof value === "string" && /^[=+\-@\t\r]/.test(v)) v = `'${v}`;
    return /[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v;
}

/** @param {Array<Array<string|number|null>>} rows 第一列是標題 */
export function csvBlob(rows) {
    return new Blob(["\uFEFF" + rows.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n"], { type: "text/csv;charset=utf-8" });
}

export function downloadBlob(blob, filename) {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = filename.replace(/[\\/:*?"<>|\r\n\t]/g, "_");       // Windows 檔名不允許的字元
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
