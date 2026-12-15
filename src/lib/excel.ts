// Loaded on demand (SheetJS is large): `const x = await import("@/lib/excel")`.
import * as XLSX from "xlsx";

export type ImportKind = "purchases" | "opening" | "sales";
export type ImportRow = { row: number; date: string; ref: string; supplier: string; article: string; meters: string; amount: string; rollRef: string; notes: string };

export const MAX_FILE_BYTES = 5 * 1024 * 1024;
export const MAX_ROWS = 1500;

type Col = { header: string; field: keyof Omit<ImportRow, "row">; required?: boolean; example: string | number; aliases?: string[] };
export const COLUMNS: Record<ImportKind, Col[]> = {
  purchases: [
    { header: "Date", field: "date", required: true, example: "2026-12-14" },
    { header: "Supplier Code", field: "supplier", required: true, example: "SUP-0001", aliases: ["supplier"] },
    { header: "Supplier Invoice", field: "ref", example: "INV-552", aliases: ["invoice", "invoiceno"] },
    { header: "Article Code", field: "article", required: true, example: "HF-001", aliases: ["article"] },
    { header: "Meters", field: "meters", required: true, example: 50 },
    { header: "Amount (PKR)", field: "amount", required: true, example: 20000, aliases: ["amount", "cost"] },
    { header: "Supplier Roll Ref", field: "rollRef", example: "R-77", aliases: ["rollref", "roll"] },
    { header: "Notes", field: "notes", example: "" },
  ],
  opening: [] as Col[], // = purchases, filled below
  sales: [
    { header: "Date", field: "date", required: true, example: "2026-12-14" },
    { header: "Reference", field: "ref", example: "BILL-1001", aliases: ["ref", "billno", "invoice"] },
    { header: "Article Code", field: "article", required: true, example: "HF-001", aliases: ["article"] },
    { header: "Meters", field: "meters", required: true, example: 3.5 },
    { header: "Amount (PKR)", field: "amount", required: true, example: 2800, aliases: ["amount", "price"] },
    { header: "Supplier Code (optional)", field: "supplier", example: "", aliases: ["suppliercode", "supplier"] },
    { header: "Notes", field: "notes", example: "" },
  ],
};

COLUMNS.opening = COLUMNS.purchases.map((c) => (c.field === "date" ? { ...c, header: "Opening Date" , aliases: ["date"] } : c));

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
const pad = (n: number) => String(n).padStart(2, "0");

function cellText(v: unknown, field: Col["field"]): string {
  if (v === null || v === undefined) return "";
  if (field === "date") {
    if (typeof v === "number") {
      const d = XLSX.SSF.parse_date_code(v);
      return d ? `${d.y}-${pad(d.m)}-${pad(d.d)}` : String(v);
    }
    const s = String(v).trim();
    const dmy = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(s); // Pakistan: day first
    return dmy ? `${dmy[3]}-${pad(+dmy[2])}-${pad(+dmy[1])}` : s;
  }
  // Strip binary float noise (10.499999999) but keep real extra decimals so the server can reject them.
  if (typeof v === "number") return String(Number(v.toPrecision(12)));
  return String(v).trim();
}

async function sha256(buf: ArrayBuffer) {
  const h = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(h), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Reads the first sheet. Throws a user-facing Error for anything the import must not accept. */
export async function readImportFile(file: File, kind: ImportKind) {
  if (!/\.(xlsx|csv)$/i.test(file.name)) throw new Error("Use an .xlsx or .csv file (macro-enabled files are not accepted).");
  if (file.size > MAX_FILE_BYTES) throw new Error("File is larger than 5 MB.");
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { cellFormula: true, bookVBA: true, dense: true });
  if ((wb as { vbaraw?: unknown }).vbaraw) throw new Error("The file contains macros. Save it as a plain .xlsx and try again.");
  const ws = wb.Sheets[wb.SheetNames.find((n) => norm(n) === kind || norm(n) === "purchases") ?? wb.SheetNames[0]];
  if (!ws) throw new Error("The file has no sheets.");
  for (const r of (ws["!data"] ?? []) as (XLSX.CellObject[] | undefined)[]) {
    if (r?.some((c) => c?.f)) throw new Error("The sheet contains formulas. Copy the sheet and paste values only, then try again.");
  }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: "", blankrows: true });
  const head = (grid[0] ?? []).map(norm);
  const cols = COLUMNS[kind];
  const index = new Map<Col["field"], number>();
  for (const c of cols) {
    const at = head.findIndex((h) => h === norm(c.header) || c.aliases?.includes(h));
    if (at >= 0) index.set(c.field, at);
    else if (c.required) throw new Error(`Column "${c.header}" is missing. Start from the template.`);
  }
  const rows: ImportRow[] = [];
  grid.slice(1).forEach((cells, i) => {
    if (!cells.some((c) => String(c ?? "").trim() !== "")) return;
    const r: ImportRow = { row: i + 2, date: "", ref: "", supplier: "", article: "", meters: "", amount: "", rollRef: "", notes: "" };
    for (const [field, at] of index) r[field] = cellText(cells[at], field).slice(0, 200);
    rows.push(r);
  });
  if (!rows.length) throw new Error("No data rows found under the header row.");
  if (rows.length > MAX_ROWS) throw new Error(`The file has ${rows.length} rows; at most ${MAX_ROWS} per import. Split it into smaller files.`);
  return { rows, fileHash: await sha256(buf) };
}

/** Template with an example row, the codes in use, and short instructions. */
export function downloadTemplate(kind: ImportKind, codes: { suppliers: { code: string; name: string }[]; articles: { code: string; name: string }[] }) {
  const cols = COLUMNS[kind];
  const wb = XLSX.utils.book_new();
  const main = XLSX.utils.aoa_to_sheet([cols.map((c) => c.header), cols.map((c) => c.example)]);
  main["!cols"] = cols.map((c) => ({ wch: Math.max(14, c.header.length + 2) }));
  XLSX.utils.book_append_sheet(wb, main, { purchases: "Purchases", opening: "Opening", sales: "Sales" }[kind]);
  const n = Math.max(codes.suppliers.length, codes.articles.length);
  const codeRows: string[][] = [["Supplier Code", "Supplier", "", "Article Code", "Article"]];
  for (let i = 0; i < n; i++) {
    const s = codes.suppliers[i];
    const a = codes.articles[i];
    codeRows.push([s?.code ?? "", s?.name ?? "", "", a?.code ?? "", a?.name ?? ""]);
  }
  const cs = XLSX.utils.aoa_to_sheet(codeRows);
  cs["!cols"] = [{ wch: 14 }, { wch: 28 }, { wch: 3 }, { wch: 14 }, { wch: 28 }];
  XLSX.utils.book_append_sheet(wb, cs, "Codes");
  const help = kind === "opening"
    ? ["Stock already on the shelf on go-live day: one row per roll, with its supplier and its cost (what you paid).", "Use the day before go-live as the Opening Date. Admin only; import once per outlet.", "Supplier and article must already exist (see the Codes sheet)."]
    : kind === "purchases"
    ? ["One row per roll. Rows with the same Date + Supplier Code + Supplier Invoice become one purchase.", "Supplier and article must already exist (see the Codes sheet)."]
    : ["One row per item sold. Rows with the same Date + Reference become one sale; rows without a reference are separate sales.", "Meters are taken from regular rolls, oldest first. Cut pieces are sold from the Sales screen.", "Fill Supplier Code only to sell from that supplier's rolls."];
  const info = XLSX.utils.aoa_to_sheet([
    ["How to fill this file"], ...help.map((h) => [h]),
    ["Date: YYYY-MM-DD or DD/MM/YYYY. Backdating is allowed; future dates are not."],
    ["Meters: up to 3 decimals. Amount: PKR, up to 2 decimals. Type values, not formulas."],
    [`Max ${MAX_ROWS} rows and 5 MB per file. If any row has a problem, nothing is imported.`],
    ["Delete the example row before importing."],
  ]);
  info["!cols"] = [{ wch: 110 }];
  XLSX.utils.book_append_sheet(wb, info, "Instructions");
  XLSX.writeFile(wb, `hateem-${kind}-template.xlsx`);
}
