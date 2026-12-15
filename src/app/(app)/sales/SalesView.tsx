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

export function SalesView() {
  const { args, canWrite, isAll } = useScope();
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const rows = useQuery(api.sales.list, { ...args, from: from || undefined, to: to || undefined });
  const [open, setOpen] = useState<Id<"sales"> | null>(null);
  const posted = rows?.filter((r) => r.status === "posted") ?? [];
  type Row = NonNullable<typeof rows>[number];

  return (
    <>
      <PageHeader
        title="Sales"
        description="Regular and cut-piece sales. Each line draws from a specific roll or piece, keeping supplier traceability."
        actions={canWrite && <Link href="/sales/new"><Button>Add sale</Button></Link>}
      />
      <Toolbar>
        <Field label="From"><input type="date" className={inputClass()} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
        <Field label="To"><input type="date" className={inputClass()} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        onRowClick={(r) => setOpen(r._id)}
        empty="No sales in this period."
        columns={[
          { key: "date", header: "Date", render: (r) => r.businessDate },
          { key: "code", header: "Sale", render: (r) => <span className="num">{r.code}</span> },
          ...(isAll ? [{ key: "outlet", header: "Outlet", render: (r: Row) => r.outlet }] : []),
          { key: "ref", header: "Reference", render: (r) => r.externalRef ?? "—" },
          { key: "lines", header: "Lines", align: "right", render: (r) => r.lineCount },
          { key: "mm", header: "Meters", align: "right", render: (r) => formatMeters(r.totalMm) },
          { key: "amount", header: "Amount", align: "right", render: (r) => formatPkr(r.totalPaisa) },
          { key: "gp", header: "Gross profit", align: "right", render: (r) => formatPkr(r.totalPaisa - r.totalCogsPaisa) },
          { key: "status", header: "", render: (r) => r.status === "reversed" && <Badge tone="bad">Reversed</Badge> },
        ]}
        footer={{
          ref: <span className={mutedClass}>Total (posted)</span>,
          mm: formatMeters(posted.reduce((a, r) => a + r.totalMm, 0)),
          amount: formatPkr(posted.reduce((a, r) => a + r.totalPaisa, 0)),
          gp: formatPkr(posted.reduce((a, r) => a + r.totalPaisa - r.totalCogsPaisa, 0)),
        }}
      />
      {open && <SaleDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function SaleDetail({ id, onClose }: { id: Id<"sales">; onClose: () => void }) {
  const { args, isAdmin, canWrite } = useScope();
  const s = useQuery(api.sales.get, { ...args, id });
  const reverse = useMutation(api.sales.reverse);
  const [reversing, setReversing] = useState(false);

  if (reversing && s) {
    return (
      <ReverseDialog
        title={`Reverse ${s.code}`}
        warning="The meters and their cost go back onto the original rolls / cut pieces. The sale stays on record as reversed."
        onReverse={(reason) => reverse({ ...args, id, reason })}
        onClose={onClose}
      />
    );
  }
  return (
    <Dialog
      open
      onClose={onClose}
      title={s ? `${s.code} · ${s.businessDate}` : "Sale"}
      footer={
        <>
          {s && isAdmin && canWrite && s.status === "posted" && <Button variant="danger" onClick={() => setReversing(true)}>Reverse…</Button>}
          <Button variant="secondary" onClick={onClose}>Close</Button>
        </>
      }
    >
      {!s ? "Loading…" : (
        <div style={{ display: "grid", gap: 12 }}>
          <div className={mutedClass}>
            {s.outlet?.name} · by {s.createdByName}{s.externalRef && <> · Ref {s.externalRef}</>}
            {s.status === "reversed" && <> · <Badge tone="bad">Reversed</Badge> {s.reversal?.reason}</>}
          </div>
          <DataTable
            rows={s.lines}
            rowKey={(l) => l._id}
            columns={[
              { key: "src", header: "Source", render: (l) => <span className="num">{l.pieceCode ?? l.lotCode}</span> },
              { key: "type", header: "Type", render: (l) => <Badge tone={l.sourceKind === "piece" ? "gold" : "neutral"}>{l.sourceKind === "piece" ? "Cut piece" : "Regular"}</Badge> },
              { key: "article", header: "Article", render: (l) => `${l.articleCode} · ${l.articleName}` },
              { key: "supplier", header: "Supplier", render: (l) => l.supplierName },
              { key: "mm", header: "Meters", align: "right", render: (l) => formatMeters(l.mm) },
              { key: "amt", header: "Amount", align: "right", render: (l) => formatPkr(l.amountPaisa) },
            ]}
          />
          {s.notes && <p className={mutedClass}>{s.notes}</p>}
        </div>
      )}
    </Dialog>
  );
}
