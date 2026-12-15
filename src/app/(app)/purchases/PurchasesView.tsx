"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { ReverseDialog } from "@/components/shell/ReverseDialog";
import { Badge, Button, DataTable, Dialog, Field, PageHeader, Toolbar, inputClass, mutedClass } from "@/components/ui";
import { formatMeters, formatPkr } from "@/lib/format";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export function PurchasesView() {
  const { args, canWrite, isAll } = useScope();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const rows = useQuery(api.purchases.list, { ...args, from: from || undefined, to: to || undefined });
  const [open, setOpen] = useState<Id<"purchases"> | null>(null);
  const posted = rows?.filter((r) => r.status === "posted") ?? [];

  return (
    <>
      <PageHeader
        title="Purchases"
        description="Fabric received into the outlet. Each line creates a roll with its own ID, supplier and cost."
        actions={canWrite && <Link href="/purchases/new"><Button>Add purchase</Button></Link>}
      />
      <Toolbar>
        <Field label="From"><input type="date" className={inputClass()} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputClass()} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        onRowClick={(r) => setOpen(r._id)}
        empty="No purchases in this period."
        columns={[
          { key: "date", header: "Date", render: (r) => r.businessDate },
          { key: "code", header: "Purchase", render: (r) => <span className="num">{r.code}</span> },
          ...(isAll ? [{ key: "outlet", header: "Outlet", render: (r: NonNullable<typeof rows>[number]) => r.outlet }] : []),
          { key: "supplier", header: "Supplier", render: (r) => r.supplier },
          { key: "lines", header: "Rolls", align: "right", render: (r) => r.lineCount },
          { key: "mm", header: "Meters", align: "right", render: (r) => formatMeters(r.totalMm) },
          { key: "amount", header: "Amount", align: "right", render: (r) => formatPkr(r.totalPaisa) },
          { key: "status", header: "", render: (r) => (r.status === "reversed" ? <Badge tone="bad">Reversed</Badge> : r.kind === "opening" ? <Badge tone="info">Opening</Badge> : null) },
        ]}
        footer={{
          supplier: <span className={mutedClass}>Total (posted)</span>,
          mm: formatMeters(posted.reduce((a, r) => a + r.totalMm, 0)),
          amount: formatPkr(posted.reduce((a, r) => a + r.totalPaisa, 0)),
        }}
      />
      {open && <PurchaseDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function PurchaseDetail({ id, onClose }: { id: Id<"purchases">; onClose: () => void }) {
  const { args, isAdmin, canWrite } = useScope();
  const p = useQuery(api.purchases.get, { ...args, id });
  const reverse = useMutation(api.purchases.reverse);
  const [reversing, setReversing] = useState(false);

  if (reversing && p) {
    return (
      <ReverseDialog
        title={`Reverse ${p.code}`}
        warning="This removes all rolls of this purchase from stock. It's only allowed if none of them has been sold, cut or moved."
        onReverse={(reason) => reverse({ ...args, id, reason })}
        onClose={onClose}
      />
    );
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={p ? `${p.code} · ${p.businessDate}` : "Purchase"}
      footer={
        <>
          {p && isAdmin && canWrite && p.status === "posted" && <Button variant="danger" onClick={() => setReversing(true)}>Reverse…</Button>}
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </>
      }
    >
      {!p ? "Loading…" : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className={mutedClass}>
            {p.outlet?.name} · Supplier <b>{p.supplier?.code} {p.supplier?.name}</b>
            {p.supplierInvoiceRef && <> · Invoice {p.supplierInvoiceRef}</>} · by {p.createdByName}
            {p.status === "reversed" && <> · <Badge tone="bad">Reversed</Badge> {p.reversal?.reason}</>}
          </div>
          <DataTable
            rows={p.lines}
            rowKey={(l) => l._id}
            columns={[
              { key: "roll", header: "Roll", render: (l) => <span className="num">{l.lotCode}</span> },
              { key: "article", header: "Article", render: (l) => `${l.articleCode} · ${l.articleName}` },
              { key: "mm", header: "Meters", align: "right", render: (l) => formatMeters(l.mm) },
              { key: "amt", header: "Amount", align: "right", render: (l) => formatPkr(l.amountPaisa) },
              { key: "left", header: "Left", align: "right", render: (l) => formatMeters(l.lotRemainingMm ?? 0) },
            ]}
          />
          {p.notes && <p className={mutedClass}>{p.notes}</p>}
        </div>
      )}
    </Dialog>
  );
}
