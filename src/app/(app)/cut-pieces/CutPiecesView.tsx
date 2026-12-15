"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Badge, Button, Checkbox, DataTable, PageHeader, Stats, Toolbar, inputClass } from "@/components/ui";
import { formatMeters, formatPkr } from "@/lib/format";
import { api } from "../../../../convex/_generated/api";

export function CutPiecesView() {
  const { args, canWrite, isAll } = useScope();
  const [includeDepleted, setIncludeDepleted] = useState(false);
  const [search, setSearch] = useState("");
  const rows = useQuery(api.stock.cutPieces, { ...args, includeDepleted });
  const term = search.trim().toLowerCase();
  const shown = rows?.filter((r) => !term || [r.code, r.lotCode, r.articleCode, r.articleName, r.supplierName].some((x) => x.toLowerCase().includes(term)));
  const active = shown?.filter((r) => r.status === "active") ?? [];
  type Row = NonNullable<typeof rows>[number];

  return (
    <>
      <PageHeader
        title="Cut Pieces"
        description="Short remainders converted from rolls. Create them from the Stock page; sell them from the sale form."
        actions={canWrite && <Link href="/sales/new"><Button>Sell a piece</Button></Link>}
      />
      <Stats items={[
        { label: "Pieces on hand", value: active.length },
        { label: "Meters", value: `${formatMeters(active.reduce((a, r) => a + r.remainingMm, 0))} m` },
        { label: "Cost value", value: formatPkr(active.reduce((a, r) => a + r.remainingCostPaisa, 0)) },
      ]} />
      <Toolbar>
        <input className={inputClass()} placeholder="Search piece, roll, article, supplier…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Checkbox checked={includeDepleted} onChange={setIncludeDepleted}>Include sold pieces</Checkbox>
      </Toolbar>
      <DataTable
        rows={shown}
        rowKey={(r) => r._id}
        empty="No cut pieces."
        columns={[
          { key: "code", header: "Piece", render: (r) => <span className="num">{r.code}</span> },
          { key: "roll", header: "From roll", render: (r) => <span className="num">{r.lotCode}</span> },
          { key: "article", header: "Article", render: (r) => <><span className="num">{r.articleCode}</span> · {r.articleName}</> },
          { key: "supplier", header: "Supplier", render: (r) => r.supplierName },
          ...(isAll ? [{ key: "outlet", header: "Outlet", render: (r: Row) => r.outletCode }] : []),
          { key: "date", header: "Converted", render: (r) => r.conversionDate },
          { key: "orig", header: "Original m", align: "right", render: (r) => formatMeters(r.originalMm) },
          { key: "left", header: "Remaining m", align: "right", render: (r) => formatMeters(r.remainingMm) },
          { key: "cost", header: "Cost", align: "right", render: (r) => formatPkr(r.remainingCostPaisa) },
          { key: "status", header: "", render: (r) => <Badge tone={r.status === "active" ? "gold" : "neutral"}>{r.status === "active" ? "In stock" : "Sold"}</Badge> },
        ]}
      />
    </>
  );
}
