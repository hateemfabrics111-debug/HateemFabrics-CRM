"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useDeferredValue, useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Badge, Button, DataTable, PageHeader, Stats, Toolbar, inputClass, mutedClass } from "@/components/ui";
import { formatPkr } from "@/lib/format";
import { STATUS_LABEL, STATUS_TONE } from "@/lib/stitching";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { OrderDetail } from "./OrderDetail";

type Filter = "open" | "overdue" | "due_today" | "booked" | "assigned" | "with_tailor" | "ready" | "delivered" | "cancelled" | "";

export function StitchingView() {
  const { args, canWrite, isAll } = useScope();
  const params = useSearchParams();
  const [status, setStatus] = useState<Filter>("open");
  const [sourceType, setSourceType] = useState<"" | "our_sale" | "own_fabric">("");
  const [tailorId, setTailorId] = useState(params.get("tailor") ?? "");
  const [search, setSearch] = useState("");
  const term = useDeferredValue(search);
  const tailors = useQuery(api.tailors.list, { ...args, includeInactive: true });
  const all = useQuery(api.stitching.list, args);
  const rows = useQuery(api.stitching.list, {
    ...args, status: status || undefined, sourceType: sourceType || undefined,
    tailorId: (tailorId || undefined) as Id<"tailors"> | undefined, search: term || undefined,
  });
  const [open, setOpen] = useState<Id<"stitchingOrders"> | null>(null);
  type Row = NonNullable<typeof rows>[number];

  const count = (f: (r: NonNullable<typeof all>[number]) => boolean) => all?.filter(f).length ?? "—";

  return (
    <>
      <PageHeader
        title="Stitching Orders"
        description="Orders for fabric bought here or brought by the customer. Track the tailor, delivery date, work status and money."
        actions={canWrite && <Link href="/stitching/new"><Button>New order</Button></Link>}
      />
      <Stats items={[
        { label: "Booked", value: count((r) => r.status === "booked") },
        { label: "In progress", value: count((r) => r.status === "assigned" || r.status === "with_tailor") },
        { label: "Ready", value: count((r) => r.status === "ready") },
        { label: "Due today", value: count((r) => r.dueToday) },
        { label: "Overdue", value: <span style={{ color: "var(--hf-madder)" }}>{count((r) => r.overdue)}</span> },
        { label: "Customer receivable", value: formatPkr(all?.filter((r) => r.status !== "cancelled").reduce((s, r) => s + Math.max(0, r.customerBalance), 0) ?? 0) },
        { label: "Tailor payable", value: formatPkr(all?.reduce((s, r) => s + Math.max(0, r.tailorPayable), 0) ?? 0) },
      ]} />
      <Toolbar>
        <input className={inputClass()} placeholder="Search order, customer, phone…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <select className={inputClass()} style={{ width: 170 }} value={status} onChange={(e) => setStatus(e.target.value as Filter)} aria-label="Status">
          <option value="open">All open</option>
          <option value="overdue">Overdue</option>
          <option value="due_today">Due today</option>
          {Object.entries(STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          <option value="">Everything</option>
        </select>
        <select className={inputClass()} style={{ width: 170 }} value={sourceType} onChange={(e) => setSourceType(e.target.value as typeof sourceType)} aria-label="Fabric source">
          <option value="">Any fabric</option>
          <option value="our_sale">Bought here</option>
          <option value="own_fabric">Customer&apos;s own</option>
        </select>
        <select className={inputClass()} style={{ width: 190 }} value={tailorId} onChange={(e) => setTailorId(e.target.value)} aria-label="Tailor">
          <option value="">Any tailor</option>
          {tailors?.map((t) => <option key={t._id} value={t._id}>{t.name}</option>)}
        </select>
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        onRowClick={(r) => setOpen(r._id)}
        empty="No orders match."
        columns={[
          { key: "code", header: "Order", render: (r) => <span className="num">{r.code}</span> },
          ...(isAll ? [{ key: "outlet", header: "Outlet", render: (r: Row) => r.outletCode }] : []),
          { key: "cust", header: "Customer", render: (r) => <>{r.customerName}<div className={mutedClass}>{r.customerPhone}</div></> },
          { key: "src", header: "Fabric", render: (r) => (r.sourceType === "our_sale" ? "Bought here" : "Own") },
          { key: "tailor", header: "Tailor", render: (r) => r.tailorName ?? <span className={mutedClass}>Unassigned</span> },
          { key: "due", header: "Promised", render: (r) => <>{r.promisedDate} {r.overdue ? <Badge tone="bad">Overdue</Badge> : r.dueToday ? <Badge tone="warn">Today</Badge> : null}</> },
          { key: "status", header: "Status", render: (r) => <Badge tone={STATUS_TONE[r.status]}>{STATUS_LABEL[r.status]}</Badge> },
          { key: "charge", header: "Charge", align: "right", render: (r) => formatPkr(r.customerCharge) },
          { key: "bal", header: "Customer owes", align: "right", render: (r) => (r.customerBalance > 0 ? <b>{formatPkr(r.customerBalance)}</b> : "—") },
        ]}
      />
      {open && <OrderDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}
