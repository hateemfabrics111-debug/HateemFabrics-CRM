"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Section, Stats, Toolbar, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr, parseMeters } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export const TRF_LABEL: Record<string, string> = { draft: "Draft", in_transit: "In transit", discrepancy: "Discrepancy", completed: "Completed", cancelled: "Cancelled" };
const TRF_TONE: Record<string, "neutral" | "info" | "bad" | "success" | "warn"> = { draft: "neutral", in_transit: "info", discrepancy: "warn", completed: "success", cancelled: "neutral" };
const EVENT_LABEL: Record<string, string> = {
  created: "Created", dispatched: "Dispatched", received: "Received", discrepancy: "Discrepancy reported", returned: "Returned to source", written_off: "Written off", cancelled: "Cancelled",
};

export function TransfersView() {
  const { args, canWrite, isAll } = useScope();
  const [direction, setDirection] = useState<"" | "in" | "out">("");
  const [status, setStatus] = useState("");
  const rows = useQuery(api.transfers.list, { ...args, direction: direction || undefined, status: (status || undefined) as "draft" | undefined });
  const transit = useQuery(api.transfers.transit, args);
  const [open, setOpen] = useState<Id<"transfers"> | null>(null);
  const toReceive = rows?.filter((r) => r.direction === "in" && (r.status === "in_transit" || r.status === "discrepancy")).length ?? 0;

  return (
    <>
      <PageHeader
        title="Transfers"
        description="Move stock between outlets. Meters leave the sender on dispatch and arrive only when the receiver accepts them."
        actions={canWrite && <Link href="/transfers/new"><Button>New transfer</Button></Link>}
      />
      <Stats items={isAll ? [
        { label: "Company stock in transit", value: `${formatMeters(transit?.totalMm ?? 0)} m`, hint: formatPkr(transit?.totalCostPaisa ?? 0) },
      ] : [
        { label: "Outgoing in transit", value: `${formatMeters(transit?.outgoingMm ?? 0)} m`, hint: formatPkr(transit?.outgoingCostPaisa ?? 0) },
        { label: "Incoming in transit", value: `${formatMeters(transit?.incomingMm ?? 0)} m`, hint: formatPkr(transit?.incomingCostPaisa ?? 0) },
        { label: "Waiting for you to receive", value: toReceive },
      ]} />
      <Toolbar>
        {!isAll && (
          <select className={inputClass()} style={{ width: 170 }} value={direction} onChange={(e) => setDirection(e.target.value as typeof direction)} aria-label="Direction">
            <option value="">In and out</option><option value="out">Outgoing</option><option value="in">Incoming</option>
          </select>
        )}
        <select className={inputClass()} style={{ width: 170 }} value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          <option value="">Any status</option>
          {Object.entries(TRF_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        onRowClick={(r) => setOpen(r._id)}
        empty="No transfers."
        columns={[
          { key: "code", header: "Transfer", render: (r) => <span className="num">{r.code}</span> },
          { key: "dir", header: "", render: (r) => (r.direction === "in" ? <Badge tone="info">In</Badge> : r.direction === "out" ? <Badge>Out</Badge> : null) },
          { key: "route", header: "From → To", render: (r) => `${r.source} → ${r.dest}` },
          { key: "date", header: "Dispatched", render: (r) => r.dispatchDate ?? "—" },
          { key: "mm", header: "Meters", align: "right", render: (r) => formatMeters(r.totalMm) },
          { key: "out", header: "Outstanding", align: "right", render: (r) => (r.outstandingMm ? <b>{formatMeters(r.outstandingMm)}</b> : "—") },
          { key: "status", header: "Status", render: (r) => <Badge tone={TRF_TONE[r.status]}>{TRF_LABEL[r.status]}</Badge> },
        ]}
      />
      {open && <TransferDetail id={open} onClose={() => setOpen(null)} />}
    </>
  );
}

function TransferDetail({ id, onClose }: { id: Id<"transfers">; onClose: () => void }) {
  const { args, outlet, canWrite } = useScope();
  const t = useQuery(api.transfers.get, { ...args, id });
  const dispatch = useMutation(api.transfers.dispatch);
  const cancelDraft = useMutation(api.transfers.cancelDraft);
  const [mode, setMode] = useState<"receive" | "resolve" | null>(null);
  const [error, setError] = useState("");

  if (!t) return <Dialog open onClose={onClose} title="Transfer">Loading…</Dialog>;
  const isSource = outlet?._id === t.sourceOutletId;
  const isDest = outlet?._id === t.destOutletId;
  const open = t.status === "in_transit" || t.status === "discrepancy";
  const act = async (fn: () => Promise<unknown>) => { setError(""); try { await fn(); } catch (e) { setError(errorMessage(e)); } };

  return (
    <>
      <Dialog
        open
        wide
        onClose={onClose}
        title={<>{t.code} <Badge tone={TRF_TONE[t.status]}>{TRF_LABEL[t.status]}</Badge></>}
        footer={<Button variant="secondary" onClick={onClose}>Close</Button>}
      >
        {canWrite && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>
            {isSource && t.status === "draft" && <Button size="sm" onClick={() => act(() => dispatch({ ...args, id, date: businessDate() }))}>Dispatch today</Button>}
            {isSource && t.status === "draft" && <Button size="sm" variant="danger" onClick={() => act(() => cancelDraft({ ...args, id }))}>Cancel draft</Button>}
            {isDest && open && <Button size="sm" onClick={() => setMode("receive")}>Receive</Button>}
            {(isSource || isDest) && open && <Button size="sm" variant="secondary" onClick={() => setMode("resolve")}>Resolve outstanding…</Button>}
          </div>
        )}
        {error && <div style={{ marginBottom: 12 }}><Alert tone="bad">{error}</Alert></div>}
        <p className={mutedClass} style={{ marginBottom: 14 }}>
          {t.source?.name} → {t.dest?.name}{t.dispatchDate && ` · dispatched ${t.dispatchDate}`}{t.lastReceiptDate && ` · last receipt ${t.lastReceiptDate}`}{t.notes && ` · ${t.notes}`}
        </p>
        <Section title="Lines">
          <DataTable rows={t.lines} rowKey={(l) => l._id} columns={[
            { key: "a", header: "Article", render: (l) => `${l.articleCode} · ${l.articleName}` },
            { key: "s", header: "Supplier", render: (l) => l.supplierName },
            { key: "src", header: "From", render: (l) => <><span className="num">{l.sourceCode}</span> {l.sourceKind === "piece" && <Badge tone="gold">Cut</Badge>}</> },
            { key: "dst", header: "Arrived as", render: (l) => <span className="num">{l.destCode ?? "—"}</span> },
            { key: "mm", header: "Sent", align: "right", render: (l) => formatMeters(l.mm) },
            { key: "r", header: "Received", align: "right", render: (l) => formatMeters(l.receivedMm) },
            { key: "ret", header: "Returned / lost", align: "right", render: (l) => (l.returnedMm || l.writtenOffMm ? `${formatMeters(l.returnedMm)} / ${formatMeters(l.writtenOffMm)}` : "—") },
            { key: "o", header: "Outstanding", align: "right", render: (l) => (l.outstandingMm ? <b>{formatMeters(l.outstandingMm)}</b> : "—") },
          ]} />
        </Section>
        <Section title="History">
          <DataTable rows={t.events} rowKey={(e) => e._id} columns={[
            { key: "d", header: "Date", render: (e) => e.businessDate ?? new Date(e._creationTime).toLocaleDateString("en-CA", { timeZone: "Asia/Karachi" }) },
            { key: "e", header: "Event", render: (e) => EVENT_LABEL[e.type] ?? e.type },
            { key: "m", header: "Meters", align: "right", render: (e) => (e.mm !== undefined ? formatMeters(e.mm) : "") },
            { key: "n", header: "Note", render: (e) => e.note ?? "" },
            { key: "b", header: "By", render: (e) => e.actor },
          ]} />
        </Section>
      </Dialog>
      {mode === "receive" && <ReceiveDialog t={t} onClose={() => setMode(null)} />}
      {mode === "resolve" && <ResolveDialog t={t} onClose={() => setMode(null)} />}
    </>
  );
}

type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.transfers.get>>>;

function ReceiveDialog({ t, onClose }: { t: Detail; onClose: () => void }) {
  const { args } = useScope();
  const receive = useMutation(api.transfers.receive);
  const [key] = useIdempotencyKey();
  const lines = t.lines.filter((l) => l.outstandingMm > 0);
  const [qty, setQty] = useState<Record<string, string>>(Object.fromEntries(lines.map((l) => [l._id, formatMeters(l.outstandingMm).replace(/,/g, "")])));
  const [date, setDate] = useState(businessDate());
  const [report, setReport] = useState(false);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = lines.map((l) => ({ l, mm: qty[l._id]?.trim() === "" || qty[l._id] === "0" ? 0 : parseMeters(qty[l._id] ?? "") }));
  const bad = parsed.some((p) => p.mm === null || (p.mm ?? 0) > p.l.outstandingMm);
  const short = parsed.some((p) => (p.mm ?? 0) < p.l.outstandingMm);

  async function save() {
    setBusy(true);
    setError("");
    try {
      await receive({ ...args, id: t._id, idempotencyKey: key, date, lines: parsed.map((p) => ({ lineId: p.l._id, mm: p.mm ?? 0 })), discrepancyNote: report ? note : undefined });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open wide onClose={onClose} title={`Receive ${t.code}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button onClick={save} disabled={busy || bad || (report && !note.trim())}>{busy ? "Saving…" : "Confirm receipt"}</Button></>}>
      <FormGrid>
        <Field label="Receipt date"><input type="date" className={inputClass()} value={date} min={t.dispatchDate} max={businessDate()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Full>
          <DataTable rows={lines} rowKey={(l) => l._id} columns={[
            { key: "a", header: "Article", render: (l) => `${l.articleCode} · ${l.articleName}` },
            { key: "src", header: "From", render: (l) => <span className="num">{l.sourceCode}</span> },
            { key: "o", header: "Outstanding", align: "right", render: (l) => formatMeters(l.outstandingMm) },
            { key: "q", header: "Received now (m)", render: (l) => (
              <input className={inputClass(parsed.find((p) => p.l._id === l._id)?.mm === null)} style={{ maxWidth: 140 }} inputMode="decimal" value={qty[l._id]} onChange={(e) => setQty({ ...qty, [l._id]: e.target.value })} />
            ) },
          ]} />
        </Full>
        {short && <Full><Alert tone="info">Meters not received now stay in transit. You can receive them later, or report a discrepancy for the admin to resolve.</Alert></Full>}
        <Full><Checkbox checked={report} onChange={setReport}>Report missing or damaged meters</Checkbox></Full>
        {report && <Full><Field label="What's wrong? *"><input className={inputClass()} value={note} onChange={(e) => setNote(e.target.value)} placeholder="2 m damaged by water" /></Field></Full>}
        {error && <Full><Alert tone="bad">{error}</Alert></Full>}
      </FormGrid>
    </Dialog>
  );
}

function ResolveDialog({ t, onClose }: { t: Detail; onClose: () => void }) {
  const { args } = useScope();
  const resolve = useMutation(api.transfers.resolve);
  const lines = t.lines.filter((l) => l.outstandingMm > 0);
  const [lineId, setLineId] = useState<string>(lines[0]?._id ?? "");
  const line = lines.find((l) => l._id === lineId);
  const [action, setAction] = useState<"return" | "write_off">("return");
  const [meters, setMeters] = useState(line ? formatMeters(line.outstandingMm).replace(/,/g, "") : "");
  const [date, setDate] = useState(businessDate());
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mm = parseMeters(meters);

  async function save() {
    if (!line || !mm) return;
    setBusy(true);
    setError("");
    try {
      await resolve({ ...args, id: t._id, lineId: line._id, action, mm, date, reason });
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Resolve ${t.code}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={action === "write_off" ? "danger" : "primary"} onClick={save} disabled={busy || !mm || !reason.trim() || !line || mm > line.outstandingMm}>{busy ? "Saving…" : action === "return" ? "Return to source" : "Write off"}</Button></>}>
      <FormGrid>
        <Full>
          <Field label="Line">
            <select className={inputClass()} value={lineId} onChange={(e) => { setLineId(e.target.value); const l = lines.find((x) => x._id === e.target.value); if (l) setMeters(formatMeters(l.outstandingMm).replace(/,/g, "")); }}>
              {lines.map((l) => <option key={l._id} value={l._id}>{l.articleCode} · {l.sourceCode} · {formatMeters(l.outstandingMm)} m outstanding</option>)}
            </select>
          </Field>
        </Full>
        <Field label="Action">
          <select className={inputClass()} value={action} onChange={(e) => setAction(e.target.value as typeof action)}>
            <option value="return">Return to {t.source?.name}</option>
            <option value="write_off">Write off (lost / damaged)</option>
          </select>
        </Field>
        <Field label="Meters *"><input className={inputClass(!!meters && !mm)} inputMode="decimal" value={meters} onChange={(e) => setMeters(e.target.value)} /></Field>
        <Field label="Date"><input type="date" className={inputClass()} value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Reason *"><input className={inputClass()} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        <Full><p className={mutedClass}>Return puts the meters and their cost back on the original roll/piece. Write-off removes them from stock; the cost is lost.</p></Full>
        {error && <Full><Alert tone="bad">{error}</Alert></Full>}
      </FormGrid>
    </Dialog>
  );
}
