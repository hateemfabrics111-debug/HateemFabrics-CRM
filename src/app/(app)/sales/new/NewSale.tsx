"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Button, Card, Field, FormGrid, PageHeader, inputClass, linesClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr, parseMeters, parsePkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

/** source = "lot:<id>" or "piece:<id>" */
type Line = { articleId: string; source: string; meters: string; amount: string };
const emptyLine = (): Line => ({ articleId: "", source: "", meters: "", amount: "" });

export function NewSale() {
  const { args, outlet } = useScope();
  const articles = useQuery(api.stock.sellableArticles, args);
  const create = useMutation(api.sales.create);
  const [key, renewKey] = useIdempotencyKey();
  const [date, setDate] = useState(businessDate());
  const [ref, setRef] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [available, setAvailable] = useState<Record<string, number>>({}); // source -> mm on hand
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const parsed = lines.map((l) => ({ mm: parseMeters(l.meters), paisa: parsePkr(l.amount) }));
  // Meters requested per source across all lines.
  const used: Record<string, number> = {};
  lines.forEach((l, i) => { if (l.source) used[l.source] = (used[l.source] ?? 0) + (parsed[i].mm ?? 0); });
  const over = (src: string) => src in available && used[src] > available[src];
  const valid = lines.every((l, i) => l.source && parsed[i].mm && parsed[i].paisa !== null && !over(l.source));
  const totalMm = parsed.reduce((a, p) => a + (p.mm ?? 0), 0);
  const totalPaisa = parsed.reduce((a, p) => a + (p.paisa ?? 0), 0);

  const update = (i: number, patch: Partial<Line>) => {
    setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    setDirty(true);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const res = await create({
        ...args, idempotencyKey: key, businessDate: date, externalRef: ref, notes,
        lines: lines.map((l, i) => {
          const [kind, id] = l.source.split(":");
          return kind === "lot"
            ? { sourceKind: "lot" as const, lotId: id as Id<"stockLots">, mm: parsed[i].mm!, amountPaisa: parsed[i].paisa! }
            : { sourceKind: "piece" as const, pieceId: id as Id<"cutPieces">, mm: parsed[i].mm!, amountPaisa: parsed[i].paisa! };
        }),
      });
      setSaved(res.code);
      renewKey();
      setLines([emptyLine()]);
      setRef("");
      setNotes("");
      setDirty(false);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="Add sale" description={`Selling from ${outlet?.name}. Pick the exact roll or cut piece for each line.`} actions={<Link href="/sales"><Button variant="secondary">Back to sales</Button></Link>} />
      {saved && <div style={{ marginBottom: 16 }}><Alert tone="info">Saved sale <b>{saved}</b>. You can enter another below.</Alert></div>}
      <form onSubmit={submit} data-dirty={dirty}>
        <Card>
          <FormGrid>
            <Field label="Sale date *"><input type="date" className={inputClass()} value={date} max={businessDate()} onChange={(e) => { setDate(e.target.value); setDirty(true); }} required /></Field>
            <Field label="Reference" hint="Optional, e.g. receipt number. Must be unique in this outlet."><input className={inputClass()} value={ref} onChange={(e) => { setRef(e.target.value); setDirty(true); }} /></Field>
          </FormGrid>
          {articles?.length === 0 && <div style={{ marginTop: 16 }}><Alert>No stock in this outlet yet. Add a purchase first.</Alert></div>}
          <table className={linesClass} style={{ marginTop: 20 }}>
            <thead><tr><th style={{ width: "26%" }}>Article *</th><th style={{ width: "32%" }}>Roll / cut piece *</th><th>Meters *</th><th>Amount (PKR) *</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <select className={inputClass()} value={l.articleId} onChange={(e) => update(i, { articleId: e.target.value, source: "" })} required>
                      <option value="">Select article…</option>
                      {articles?.map((a) => <option key={a._id} value={a._id}>{a.code} · {a.name} ({formatMeters(a.regularMm + a.cutMm)} m)</option>)}
                    </select>
                  </td>
                  <td>
                    <SourceSelect
                      articleId={l.articleId as Id<"articles">}
                      value={l.source}
                      onChange={(source, mm) => { update(i, { source }); setAvailable((a) => ({ ...a, [source]: mm })); }}
                    />
                    {l.source && over(l.source) && <div style={{ color: "var(--hf-madder)", fontSize: 12, marginTop: 4 }}>Only {formatMeters(available[l.source])} m available</div>}
                  </td>
                  <td><input className={inputClass((!!l.meters && !parsed[i].mm) || over(l.source))} inputMode="decimal" placeholder="2.500" value={l.meters} onChange={(e) => update(i, { meters: e.target.value })} /></td>
                  <td><input className={inputClass(!!l.amount && parsed[i].paisa === null)} inputMode="decimal" placeholder="1500" value={l.amount} onChange={(e) => update(i, { amount: e.target.value })} /></td>
                  <td>{lines.length > 1 && <Button variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">✕</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, flexWrap: "wrap", gap: 12 }}>
            <Button variant="secondary" size="sm" onClick={() => setLines([...lines, emptyLine()])}>Add line</Button>
            <div className="num">{formatMeters(totalMm)} m · <b>{formatPkr(totalPaisa)}</b></div>
          </div>
          <div style={{ marginTop: 14 }}><Field label="Notes"><input className={inputClass()} value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} /></Field></div>
          {error && <div style={{ marginTop: 14 }}><Alert tone="bad">{error}</Alert></div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <span className={mutedClass} style={{ alignSelf: "center" }}>Amount is the line total, not the rate per meter.</span>
            <Button type="submit" disabled={!valid || busy}>{busy ? "Saving…" : "Save sale"}</Button>
          </div>
        </Card>
      </form>
    </>
  );
}

function SourceSelect({ articleId, value, onChange }: { articleId: Id<"articles">; value: string; onChange: (source: string, mm: number) => void }) {
  const { args } = useScope();
  const src = useQuery(api.stock.sources, articleId ? { ...args, articleId } : "skip");
  const options = [
    ...(src?.lots ?? []).map((l) => ({ v: `lot:${l._id}`, mm: l.remainingMm, label: `${l.code} · ${l.supplierName} · ${formatMeters(l.remainingMm)} m` })),
    ...(src?.pieces ?? []).map((p) => ({ v: `piece:${p._id}`, mm: p.remainingMm, label: `Cut ${p.code} (from ${p.lotCode}) · ${p.supplierName} · ${formatMeters(p.remainingMm)} m` })),
  ];
  return (
    <select
      className={inputClass()}
      value={value}
      disabled={!articleId}
      onChange={(e) => { const o = options.find((x) => x.v === e.target.value); if (o) onChange(o.v, o.mm); }}
      required
    >
      <option value="">{articleId ? "Select source…" : "Pick article first"}</option>
      {options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select>
  );
}
