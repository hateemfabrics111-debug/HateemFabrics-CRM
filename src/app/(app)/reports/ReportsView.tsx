"use client";

import { useQuery } from "convex/react";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Button, Card, DataTable, Field, PageHeader, Section, Stats, Toolbar, inputClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr } from "@/lib/format";
import type { ReportSpec, ReportTable } from "@/lib/reportSpec";
import { STATUS_LABEL } from "@/lib/stitching";
import { api } from "../../../../convex/_generated/api";

const REPORTS = {
  sales: { label: "Sales", ranged: true },
  purchases: { label: "Purchases", ranged: true },
  stock: { label: "Stock on hand", ranged: false },
  orders: { label: "Stitching orders", ranged: true },
  delivery: { label: "Delivery schedule", ranged: false },
  tailors: { label: "Tailor settlement", ranged: true },
} as const;
type ReportKey = keyof typeof REPORTS;

const m = (mm: number) => formatMeters(mm);
const pkr = (p: number) => formatPkr(p).replace("PKR ", "");
const R = "right" as const;

export function ReportsView() {
  const { args, outlet } = useScope();
  const today = businessDate();
  const [report, setReport] = useState<ReportKey>("sales");
  const [from, setFrom] = useState(`${today.slice(0, 8)}01`);
  const [to, setTo] = useState(today);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const range = { from, to };
  const on = (k: ReportKey) => report === k;
  const badRange = REPORTS[report].ranged && (!from || !to || from > to);

  const sales = useQuery(api.reports.sales, on("sales") && !badRange ? { ...args, ...range } : "skip");
  const purchases = useQuery(api.reports.purchases, on("purchases") && !badRange ? { ...args, ...range } : "skip");
  const stock = useQuery(api.reports.stock, on("stock") ? args : "skip");
  const orders = useQuery(api.stitching.list, on("orders") || on("delivery") ? { ...args, status: on("delivery") ? "open" : undefined } : "skip");
  const tailors = useQuery(api.reports.tailorSettlement, on("tailors") && !badRange ? { ...args, ...range } : "skip");

  const where = outlet?.name ?? "All outlets";
  const period = REPORTS[report].ranged ? `${from} to ${to}` : `as of ${today}`;
  const base = { subtitle: `${where} · ${period}`, fileName: `${report}-${(outlet?.code ?? "all").toLowerCase()}-${REPORTS[report].ranged ? `${from}_${to}` : today}` };

  let spec: ReportSpec | undefined;
  if (on("sales") && sales) {
    const t = sales.totals;
    spec = {
      ...base, title: "Sales report",
      summary: [["Sales", String(t.count)], ["Meters", `${m(t.mm)} m`], ["Sales amount", formatPkr(t.paisa)], ["Cost of goods", formatPkr(t.cogs)], ["Gross margin", formatPkr(t.paisa - t.cogs)], ...(t.reversed ? [["Reversed (excluded)", String(t.reversed)] as [string, string]] : [])],
      tables: [
        { title: "By article", columns: [{ header: "Article", width: 2.4 }, { header: "Meters", align: R }, { header: "Amount", align: R }, { header: "Cost", align: R }, { header: "Margin", align: R }],
          rows: sales.byArticle.map((a) => [`${a.code} · ${a.name}`, m(a.mm), pkr(a.paisa), pkr(a.cogs), pkr(a.paisa - a.cogs)]) },
        { title: "Sales", columns: [{ header: "Date" }, { header: "Sale" }, { header: "Outlet", width: 0.6 }, { header: "Reference" }, { header: "Meters", align: R }, { header: "Amount", align: R }, { header: "Cost", align: R }, { header: "Margin", align: R }],
          rows: sales.rows.map((r) => [r.date, r.status === "posted" ? r.code : `${r.code} (reversed)`, r.outlet, r.ref, m(r.mm), pkr(r.paisa), pkr(r.cogs), pkr(r.paisa - r.cogs)]),
          total: ["Total", `${t.count}`, "", "", m(t.mm), pkr(t.paisa), pkr(t.cogs), pkr(t.paisa - t.cogs)] },
      ],
    };
  }
  if (on("purchases") && purchases) {
    const t = purchases.totals;
    spec = {
      ...base, title: "Purchase report",
      summary: [["Purchases", String(t.count)], ["Meters", `${m(t.mm)} m`], ["Amount", formatPkr(t.paisa)], ...(t.reversed ? [["Reversed (excluded)", String(t.reversed)] as [string, string]] : [])],
      tables: [
        { title: "By supplier", columns: [{ header: "Supplier", width: 2.4 }, { header: "Purchases", align: R }, { header: "Meters", align: R }, { header: "Amount", align: R }],
          rows: purchases.bySupplier.map((s) => [`${s.code} · ${s.name}`, String(s.count), m(s.mm), pkr(s.paisa)]) },
        { title: "Purchases", columns: [{ header: "Date" }, { header: "Purchase" }, { header: "Outlet", width: 0.6 }, { header: "Supplier", width: 1.6 }, { header: "Invoice" }, { header: "Meters", align: R }, { header: "Amount", align: R }],
          rows: purchases.rows.map((r) => [r.date, `${r.code}${r.kind === "opening" ? " (opening)" : ""}${r.status === "posted" ? "" : " (reversed)"}`, r.outlet, r.supplier, r.invoice, m(r.mm), pkr(r.paisa)]),
          total: ["Total", String(t.count), "", "", "", m(t.mm), pkr(t.paisa)] },
      ],
    };
  }
  if (on("stock") && stock) {
    const t = stock.totals;
    spec = {
      ...base, title: "Stock on hand",
      summary: [["Rolls", String(t.rolls)], ["Regular", `${m(t.regularMm)} m`], ["Cut pieces", `${m(t.cutMm)} m`], ["Value at cost", formatPkr(t.costPaisa)]],
      tables: [{ columns: [{ header: "Article", width: 2.4 }, { header: "Fabric" }, { header: "Rolls", align: R, width: 0.6 }, { header: "Regular m", align: R }, { header: "Cut m", align: R }, { header: "Value (cost)", align: R }],
        rows: stock.rows.map((a) => [`${a.code} · ${a.name}`, a.fabricType, String(a.rolls), m(a.regularMm), m(a.cutMm), pkr(a.costPaisa)]),
        total: ["Total", "", String(t.rolls), m(t.regularMm), m(t.cutMm), pkr(t.costPaisa)] }],
    };
  }
  if (on("orders") && orders) {
    const rows = orders.filter((o) => o.bookingDate >= from && o.bookingDate <= to && o.status !== "cancelled");
    const s = (k: "customerCharge" | "customerBalance" | "tailorFee" | "expectedMargin") => rows.reduce((x, o) => x + o[k], 0);
    spec = {
      ...base, title: "Stitching orders",
      summary: [["Orders", String(rows.length)], ["Customer charges", formatPkr(s("customerCharge"))], ["Tailor fees", formatPkr(s("tailorFee"))], ["Expected margin", formatPkr(s("expectedMargin"))], ["Customer balance due", formatPkr(s("customerBalance"))]],
      tables: [{ columns: [{ header: "Order" }, { header: "Booked" }, { header: "Promised" }, { header: "Customer", width: 1.6 }, { header: "Tailor", width: 1.2 }, { header: "Status" }, { header: "Charge", align: R }, { header: "Tailor fee", align: R }, { header: "Balance", align: R }],
        rows: rows.map((o) => [o.code, o.bookingDate, o.promisedDate, `${o.customerName} ${o.customerPhone}`, o.tailorName ?? "—", STATUS_LABEL[o.status], pkr(o.customerCharge), pkr(o.tailorFee), pkr(o.customerBalance)]),
        total: ["Total", "", "", "", "", "", pkr(s("customerCharge")), pkr(s("tailorFee")), pkr(s("customerBalance"))] }],
    };
  }
  if (on("delivery") && orders) {
    const rows = [...orders].sort((a, b) => a.promisedDate.localeCompare(b.promisedDate));
    spec = {
      ...base, title: "Delivery schedule",
      summary: [["Open orders", String(rows.length)], ["Overdue", String(rows.filter((o) => o.overdue).length)], ["Due today", String(rows.filter((o) => o.dueToday).length)], ["Ready", String(rows.filter((o) => o.status === "ready").length)]],
      tables: [{ columns: [{ header: "Promised" }, { header: "Order" }, { header: "Customer", width: 1.6 }, { header: "Phone" }, { header: "Tailor", width: 1.2 }, { header: "Status" }, { header: "Balance due", align: R }],
        rows: rows.map((o) => [`${o.promisedDate}${o.overdue ? " (late)" : o.dueToday ? " (today)" : ""}`, o.code, o.customerName, o.customerPhone, o.tailorName ?? "—", STATUS_LABEL[o.status], pkr(o.customerBalance)]),
        empty: "No open orders." }],
    };
  }
  if (on("tailors") && tailors) {
    const t = tailors.totals;
    spec = {
      ...base, title: "Tailor settlement",
      summary: [["Jobs assigned", String(t.periodJobs)], ["Fees for the period", formatPkr(t.periodFees)], ["Paid in the period", formatPkr(t.periodPaid)], ["Payable now", formatPkr(t.payable)]],
      tables: [{ columns: [{ header: "Tailor", width: 1.8 }, { header: "Phone" }, { header: "Open jobs", align: R, width: 0.7 }, { header: "Jobs (period)", align: R, width: 0.8 }, { header: "Fees (period)", align: R }, { header: "Paid (period)", align: R }, { header: "Payable now", align: R }],
        rows: tailors.rows.map((r) => [`${r.code} · ${r.name}`, r.phone, String(r.openJobs), String(r.periodJobs), pkr(r.periodFees), pkr(r.periodPaid), pkr(r.payable)]),
        total: ["Total", "", "", String(t.periodJobs), pkr(t.periodFees), pkr(t.periodPaid), pkr(t.payable)], empty: "No tailor work in this outlet." }],
    };
  }

  async function download() {
    if (!spec) return;
    setBusy(true); setError("");
    try {
      const { downloadPdf } = await import("@/lib/pdf");
      await downloadPdf(spec);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Reports" description="Pick a report and period, check it on screen, then download the PDF. Amounts in PKR; reversed records are excluded from totals." />
      <Card>
        <Toolbar>
          <Field label="Report">
            <select className={inputClass()} value={report} onChange={(e) => setReport(e.target.value as ReportKey)}>
              {Object.entries(REPORTS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
            </select>
          </Field>
          {REPORTS[report].ranged && (
            <>
              <Field label="From"><input type="date" className={inputClass(badRange)} value={from} max={to} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><input type="date" className={inputClass(badRange)} value={to} max={today} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
          <div style={{ alignSelf: "flex-end", marginLeft: "auto" }}>
            <Button onClick={download} disabled={!spec || busy}>{busy ? "Preparing PDF…" : "Download PDF"}</Button>
          </div>
        </Toolbar>
        {error && <Alert tone="bad">{error}</Alert>}
      </Card>
      {spec ? <SpecView spec={spec} /> : !badRange && <Section title="Loading…"><DataTable rows={undefined} rowKey={() => ""} columns={[]} /></Section>}
    </>
  );
}

function SpecView({ spec }: { spec: ReportSpec }) {
  return (
    <>
      <div style={{ marginTop: 20 }}><Stats items={spec.summary.map(([label, value]) => ({ label, value }))} /></div>
      {spec.tables.map((t, i) => <SpecTable key={i} t={t} title={t.title ?? spec.title} />)}
    </>
  );
}

function SpecTable({ t, title }: { t: ReportTable; title: string }) {
  const rows = t.rows.map((cells, i) => ({ i, cells }));
  return (
    <Section title={title}>
      <DataTable
        rows={rows}
        rowKey={(r) => String(r.i)}
        empty={t.empty ?? "No records in this period."}
        columns={t.columns.map((c, ci) => ({ key: String(ci), header: c.header, align: c.align, render: (r: (typeof rows)[number]) => (c.align ? <span className="num">{r.cells[ci]}</span> : r.cells[ci]) }))}
        footer={t.total && rows.length ? Object.fromEntries(t.total.map((v, ci) => [String(ci), <b key={ci} className={t.columns[ci].align ? "num" : undefined}>{v}</b>])) : undefined}
      />
    </Section>
  );
}
