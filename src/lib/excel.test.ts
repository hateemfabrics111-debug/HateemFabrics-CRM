import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { readImportFile } from "./excel";

function file(aoa: unknown[][], name = "p.xlsx", formula = false) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  if (formula) ws["E2"] = { t: "n", v: 2, f: "1+1" };
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Purchases");
  const buf = XLSX.write(wb, { type: "array", bookType: "xlsx" }) as ArrayBuffer;
  return new File([buf], name);
}
const head = ["Date", "Supplier Code", "Supplier Invoice", "Article Code", "Meters", "Amount (PKR)", "Supplier Roll Ref", "Notes"];

describe("readImportFile", () => {
  it("maps headers, normalizes dates and float noise, skips blank rows, hashes the file", async () => {
    const serial = 46005; // 2025-12-14 in Excel's date system
    const f = file([head, ["14/12/2026", "SUP-0001", "INV-1", "HF-001", 10.499999999999998, "20,000", "", ""], [], [serial, "SUP-0001", "", "HF-002", 3, 900, "R1", "x"]]);
    const { rows, fileHash } = await readImportFile(f, "purchases");
    expect(fileHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows).toEqual([
      { row: 2, date: "2026-12-14", supplier: "SUP-0001", ref: "INV-1", article: "HF-001", meters: "10.5", amount: "20,000", rollRef: "", notes: "" },
      { row: 4, date: "2025-12-14", supplier: "SUP-0001", ref: "", article: "HF-002", meters: "3", amount: "900", rollRef: "R1", notes: "x" },
    ]);
  });

  it("rejects formulas, missing columns, wrong file types", async () => {
    await expect(readImportFile(file([head, ["2026-01-01", "S", "", "A", 1, 1]], "p.xlsx", true), "purchases")).rejects.toThrow(/formulas/);
    await expect(readImportFile(file([["Date", "Meters"], ["2026-01-01", 1]]), "purchases")).rejects.toThrow(/Supplier Code/);
    await expect(readImportFile(file([head], "p.xlsm"), "purchases")).rejects.toThrow(/xlsx or \.csv/);
  });
});
