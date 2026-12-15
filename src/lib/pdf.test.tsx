import { describe, expect, it } from "vitest";
import { renderPdf } from "./pdf";

describe("renderPdf", () => {
  it("renders a multi-page report to a PDF", async () => {
    const rows = Array.from({ length: 120 }, (_, i) => [`2026-12-${String((i % 28) + 1).padStart(2, "0")}`, `SAL-${i}`, "A", "", "1.000", "100.00", "60.00", "40.00"]);
    const blob = await renderPdf({
      title: "Sales report", subtitle: "Outlet A · 2026-12-01 to 2026-12-15", fileName: "x", summary: [["Sales", "120"]],
      tables: [{ title: "Sales", columns: ["Date", "Sale", "Outlet", "Ref", "Meters", "Amount", "Cost", "Margin"].map((header) => ({ header })), rows, total: ["Total", "", "", "", "", "", "", ""] }],
    });
    const head = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(head).toBe("%PDF-");
    expect(blob.size).toBeGreaterThan(5000);
  }, 30_000);
});
