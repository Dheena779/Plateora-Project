export const money = (value) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format((Number(value) || 0) / 100);
export const today = () =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
export const dateAgo = (days) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(Date.now() - days * 86400000));
export const amount = (value) => Math.round(Number(value) * 100);
export const command = () => crypto.randomUUID();
export function downloadCsv(name, headers, rows) {
  const cell = (value) => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^[=+@\-\t\r]/.test(text))
      text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  };
  const blob = new Blob(
    [
      "\uFEFF" +
        [headers, ...rows].map((row) => row.map(cell).join(",")).join("\r\n"),
    ],
    { type: "text/csv;charset=utf-8;" },
  );
  downloadFile(name, blob);
}
export function downloadFile(name, blob) {
  const url = URL.createObjectURL(blob),
    link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function printTable(title, headers, rows, subtitle = "") {
  const escape = (value) =>
    String(value ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  const frame = document.createElement("iframe");
  frame.title = "Print report";
  frame.style.cssText =
    "position:fixed;left:-10000px;top:0;width:900px;height:600px;border:0;";
  document.body.appendChild(frame);
  const doc = frame.contentDocument;
  doc.open();
  doc.write(
    `<!doctype html><html><head><title>${escape(title)}</title><style>body{font:12px system-ui;color:#222;margin:28px}h1{font-size:22px;margin-bottom:6px}p{color:#666}table{width:100%;border-collapse:collapse;margin-top:24px}th,td{text-align:left;padding:10px;border-bottom:1px solid #ddd}th{background:#f3f4f1}footer{margin-top:24px;color:#777;font-size:10px}@page{margin:15mm}</style></head><body><h1>Plateora · ${escape(title)}</h1><p>${escape(subtitle)}</p><table><thead><tr>${headers.map((value) => `<th>${escape(value)}</th>`).join("")}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((value) => `<td>${escape(value)}</td>`).join("")}</tr>`).join("")}</tbody></table><footer>Generated from recorded Plateora data. Tax summaries are working reports for review.</footer></body></html>`,
  );
  doc.close();
  frame.contentWindow.addEventListener("afterprint", () => frame.remove(), {
    once: true,
  });
  setTimeout(() => {
    frame.contentWindow.focus();
    frame.contentWindow.print();
  }, 150);
  setTimeout(() => frame.remove(), 60000);
}
