"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useScope } from "@/components/auth/ScopeProvider";
import { Button, Card, PageHeader, Section, Stats } from "@/components/ui";
import { formatMeters, formatPkr } from "@/lib/format";
import { api } from "../../../../convex/_generated/api";

const pct = (part: number, whole: number) => (whole ? `${((part / whole) * 100).toFixed(1)}%` : "—");

export function DashboardView() {
  const { args, outlet, canWrite } = useScope();
  const d = useQuery(api.reports.dashboard, args);
  const transit = useQuery(api.transfers.transit, args);
  const dash = "—";
  const s = d?.sales;
  const st = d?.stitching;
  const max = Math.max(1, ...(d?.days.map((x) => x.paisa) ?? [0]));

  return (
    <>
      <PageHeader
        title="Dashboard"
        description={`${outlet?.name ?? "All outlets"} · ${d?.today ?? ""}`}
        actions={canWrite && (
          <div style={{ display: "flex", gap: 8 }}>
            <Link href="/purchases/new"><Button variant="secondary">New purchase</Button></Link>
            <Link href="/sales/new"><Button>New sale</Button></Link>
          </div>
        )}
      />
      <Stats items={[
        { label: "Sales today", value: s ? formatPkr(s.todayPaisa) : dash, hint: s && `${s.todayCount} sale(s) · ${formatMeters(s.todayMm)} m` },
        { label: "Sales this month", value: s ? formatPkr(s.mtdPaisa) : dash, hint: s && `${s.mtdCount} sale(s) · ${formatMeters(s.mtdMm)} m` },
        { label: "Gross margin this month", value: s ? formatPkr(s.mtdPaisa - s.mtdCogs) : dash, hint: s && `${pct(s.mtdPaisa - s.mtdCogs, s.mtdPaisa)} of sales` },
        { label: "Purchases this month", value: d ? formatPkr(d.purchases.mtdPaisa) : dash, hint: d && `${d.purchases.mtdCount} purchase(s) · ${formatMeters(d.purchases.mtdMm)} m` },
      ]} />
      <Stats items={[
        { label: "Stock on hand", value: d ? `${formatMeters(d.stock.regularMm + d.stock.cutMm)} m` : dash, hint: d && `${d.stock.rolls} rolls · ${formatMeters(d.stock.cutMm)} m in cut pieces` },
        { label: "Stock value (cost)", value: d ? formatPkr(d.stock.costPaisa) : dash },
        { label: outlet ? "Incoming in transit" : "In transit", value: transit ? `${formatMeters(outlet ? transit.incomingMm : transit.totalMm)} m` : dash, hint: transit && outlet ? `Outgoing ${formatMeters(transit.outgoingMm)} m` : undefined },
      ]} />

      <Section title="Sales, last 14 days" actions={<Link href="/reports"><Button variant="ghost" size="sm">Reports →</Button></Link>}>
        <Card>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 6, height: 160 }} role="img" aria-label="Daily sales for the last 14 days">
            {d?.days.map((x) => (
              <div key={x.date} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 6, height: "100%", justifyContent: "flex-end" }}
                title={`${x.date}: ${formatPkr(x.paisa)} · ${formatMeters(x.mm)} m`}>
                <div style={{ width: "100%", maxWidth: 36, height: `${Math.max(2, (x.paisa / max) * 100)}%`, background: x.paisa ? "var(--hf-primary)" : "var(--hf-border)", borderRadius: "4px 4px 0 0" }} />
                <span style={{ fontSize: 11, color: "var(--hf-text-muted)" }}>{x.date.slice(8)}</span>
              </div>
            ))}
          </div>
        </Card>
      </Section>

      <Section title="Stitching" actions={<Link href="/stitching"><Button variant="ghost" size="sm">Orders →</Button></Link>}>
        <Stats items={[
          { label: "Booked (no tailor yet)", value: st?.booked ?? dash },
          { label: "With tailors", value: st?.inProgress ?? dash },
          { label: "Ready for pickup", value: st?.ready ?? dash },
          { label: "Due today", value: st?.dueToday ?? dash },
          { label: "Overdue", value: st ? <span style={{ color: st.overdue ? "var(--hf-madder)" : undefined }}>{st.overdue}</span> : dash },
          { label: "Delivered this month", value: st?.deliveredMtd ?? dash },
        ]} />
        <Stats items={[
          { label: "Customer charges (booked this month)", value: st ? formatPkr(st.chargesMtd) : dash },
          { label: "Tailor fees (booked this month)", value: st ? formatPkr(st.feesMtd) : dash },
          { label: "Expected margin", value: st ? formatPkr(st.chargesMtd - st.feesMtd) : dash },
          { label: "Customers owe us", value: st ? formatPkr(st.receivable) : dash },
          { label: "We owe tailors", value: st ? formatPkr(st.payable) : dash },
        ]} />
      </Section>
    </>
  );
}
