"use client";

import { useMutation, useQuery } from "convex/react";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Stats, Toolbar, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr, parseMeters } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const MOVE_LABEL: Record<string, string> = {
  purchase: "Purchase", purchase_reversal: "Purchase reversed", sale: "Sale", sale_reversal: "Sale reversed",
  cut_out: "To cut piece", cut_in: "Cut piece created",
  transfer_out: "Transferred out", transfer_in: "Transferred in", transfer_return: "Transfer returned", transfer_writeoff: "Lost in transit",
};

export function StockView() {
  const { args, canWrite, isAll } = useScope();
  const [includeEmpty, setIncludeEmpty] = useState(false);
  const [search, setSearch] = useState("");
  const rows = useQuery(api.stock.lots, { ...args, includeEmpty });
  const transit = useQuery(api.transfers.transit, args);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [cutting, setCutting] = useState<NonNullable<typeof rows>[number] | null>(null);

  const term = search.trim().toLowerCase();
  const shown = rows?.filter((r) => !term || [r.code, r.articleCode, r.articleName, r.supplierCode, r.supplierName, r.fabricType].some((x) => x?.toLowerCase().includes(term)));
  const t = (shown ?? []).reduce((a, r) => ({ reg: a.reg + r.regularMm, cut: a.cut + r.cutMm, cost: a.cost + r.regularCostPaisa + r.cutCostPaisa }), { reg: 0, cut: 0, cost: 0 });
  type Row = NonNullable<typeof rows>[number];

  return (
    <>
      <PageHeader title="Stock" description="Every roll on hand with its supplier and cost. Click a row to see its movement history." />
      <Stats items={[
        { label: "Regular stock", value: `${formatMeters(t.reg)} m` },
        { label: "Cut pieces", value: `${formatMeters(t.cut)} m` },
        { label: "Stock value (cost)", value: formatPkr(t.cost) },
        { label: "Rolls", value: shown?.length ?? "—" },
        isAll
          ? { label: "In transit (company)", value: `${formatMeters(transit?.totalMm ?? 0)} m`, hint: formatPkr(transit?.totalCostPaisa ?? 0) }
          : { label: "Incoming in transit", value: `${formatMeters(transit?.incomingMm ?? 0)} m`, hint: `Outgoing: ${formatMeters(transit?.outgoingMm ?? 0)} m` },
      ]} />
      <Toolbar>
        <input className={inputClass()} placeholder="Search article, supplier, roll…" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Checkbox checked={includeEmpty} onChange={setIncludeEmpty}>Include sold-out rolls</Checkbox>
      </Toolbar>
      <DataTable
        rows={shown}
        rowKey={(r) => r._id}
        onRowClick={(r) => setExpanded(expanded === r._id ? null : r._id)}
        renderExpanded={(r) => (expanded === r._id ? <Movements lotId={r._id} /> : null)}
        empty={term ? "No rolls match your search." : "No stock yet. Add a purchase to receive fabric."}
        columns={[
          { key: "article", header: "Article", render: (r) => <><span className="num">{r.articleCode}</span> · {r.articleName}</> },
          { key: "supplier", header: "Supplier", render: (r) => r.supplierName },
          { key: "roll", header: "Roll", render: (r) => <span className="num">{r.code}</span> },
          ...(isAll ? [{ key: "outlet", header: "Outlet", render: (r: Row) => r.outletCode }] : []),
          { key: "date", header: "Received", render: (r) => r.receivedDate },
          { key: "reg", header: "Regular m", align: "right", render: (r) => formatMeters(r.regularMm) },
          { key: "cut", header: "Cut m", align: "right", render: (r) => (r.cutMm ? `${formatMeters(r.cutMm)} (${r.cutCount})` : "—") },
          { key: "cost", header: "Cost value", align: "right", render: (r) => formatPkr(r.regularCostPaisa + r.cutCostPaisa) },
          {
            key: "act", header: "", align: "right", render: (r) =>
              canWrite && r.regularMm > 0 ? (
                <Button variant="ghost" size="sm" onClick={(e) => { e.stopPropagation(); setCutting(r); }}>Cut piece</Button>
              ) : r.status === "depleted" && !r.cutMm ? <Badge>Sold out</Badge> : null,
          },
        ]}
      />
      {cutting && <CutDialog lot={cutting} onClose={() => setCutting(null)} />}
    </>
  );
}

function Movements({ lotId }: { lotId: Id<"stockLots"> }) {
  const { args } = useScope();
  const rows = useQuery(api.stock.movements, { ...args, lotId });
  return (
    <DataTable
      rows={rows}
      rowKey={(m) => m._id}
      columns={[
        { key: "date", header: "Date", render: (m) => m.businessDate },
        { key: "type", header: "Movement", render: (m) => MOVE_LABEL[m.type] ?? m.type },
        { key: "ref", header: "Reference", render: (m) => <span className="num">{[m.sourceCode, m.pieceCode].filter(Boolean).join(" → ")}</span> },
        { key: "mm", header: "Meters", align: "right", render: (m) => (m.mm > 0 ? "+" : "") + formatMeters(m.mm) },
        { key: "cost", header: "Cost", align: "right", render: (m) => formatPkr(m.costPaisa) },
        { key: "by", header: "By", render: (m) => m.actor },
      ]}
    />
  );
}

function CutDialog({ lot, onClose }: { lot: { _id: Id<"stockLots">; code: string; articleCode: string; articleName: string; regularMm: number }; onClose: () => void }) {
  const { args } = useScope();
  const convert = useMutation(api.stock.convertToCutPieces);
  const [key] = useIdempotencyKey();
  const [date, setDate] = useState(businessDate());
  const [lengths, setLengths] = useState(formatMeters(lot.regularMm).replace(/,/g, ""));
  const [partialOk, setPartialOk] = useState(false);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const pieces = lengths.split(/[,+\s]+/).filter(Boolean).map(parseMeters);
  const total = pieces.reduce<number>((a, b) => a + (b ?? 0), 0);
  const invalid = pieces.length === 0 || pieces.some((p) => !p) || total > lot.regularMm;
  const partial = !invalid && total < lot.regularMm;

  async function save() {
    setBusy(true);
    setError("");
    try {
      await convert({ ...args, idempotencyKey: key, lotId: lot._id, businessDate: date, pieces: pieces as number[], reason });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`Cut piece from ${lot.code}`}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button onClick={save} disabled={busy || invalid || (partial && !partialOk)}>{busy ? "Saving…" : "Convert"}</Button>
        </>
      }
    >
      <FormGrid>
        <Full><p className={mutedClass}>{lot.articleCode} · {lot.articleName}. Regular stock left: <b className="num">{formatMeters(lot.regularMm)} m</b>. Supplier and cost stay with the piece; this is not a sale.</p></Full>
        <Field label="Conversion date *"><input type="date" className={inputClass()} value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Piece lengths (m) *" hint="One length per physical piece, e.g. 1.5, 1.5" error={total > lot.regularMm ? "More than the roll has left." : undefined}>
          <input className={inputClass(invalid && !!lengths)} value={lengths} onChange={(e) => setLengths(e.target.value)} autoFocus />
        </Field>
        <Full><Field label="Reason"><input className={inputClass()} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Short remainder" /></Field></Full>
        {partial && (
          <Full>
            <Alert>
              Converting {formatMeters(total)} m of {formatMeters(lot.regularMm)} m. The rest stays as regular stock.
              <Checkbox checked={partialOk} onChange={setPartialOk}>Yes, convert only part of the roll</Checkbox>
            </Alert>
          </Full>
        )}
        {error && <Full><Alert tone="bad">{error}</Alert></Full>}
      </FormGrid>
    </Dialog>
  );
}
