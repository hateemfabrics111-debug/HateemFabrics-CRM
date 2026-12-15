"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { SourceSelect } from "@/components/stock/SourceSelect";
import { Alert, Button, Card, Field, FormGrid, PageHeader, inputClass, linesClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, parseMeters } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";

type Line = { articleId: string; source: string; meters: string };
const emptyLine = (): Line => ({ articleId: "", source: "", meters: "" });

export function NewTransfer() {
  const { args, outlet } = useScope();
  const destinations = useQuery(api.transfers.destinations, { token: args.token });
  const articles = useQuery(api.stock.sellableArticles, args);
  const create = useMutation(api.transfers.create);
  const [key, renewKey] = useIdempotencyKey();
  const [dest, setDest] = useState("");
  const [date, setDate] = useState(businessDate());
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [available, setAvailable] = useState<Record<string, number>>({});
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const parsed = lines.map((l) => parseMeters(l.meters));
  const used: Record<string, number> = {};
  lines.forEach((l, i) => { if (l.source) used[l.source] = (used[l.source] ?? 0) + (parsed[i] ?? 0); });
  const over = (src: string) => src in available && used[src] > available[src];
  const valid = !!dest && lines.every((l, i) => l.source && parsed[i] && !over(l.source));
  const update = (i: number, patch: Partial<Line>) => { setLines((ls) => ls.map((l, j) => (j === i ? { ...l, ...patch } : l))); setDirty(true); };

  async function save(dispatchNow: boolean) {
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const res = await create({
        ...args, idempotencyKey: key, destOutletId: dest as Id<"outlets">, notes, dispatchDate: dispatchNow ? date : undefined,
        lines: lines.map((l, i) => {
          const [kind, id] = l.source.split(":");
          return kind === "lot" ? { sourceKind: "lot" as const, lotId: id as Id<"stockLots">, mm: parsed[i]! } : { sourceKind: "piece" as const, pieceId: id as Id<"cutPieces">, mm: parsed[i]! };
        }),
      });
      setSaved(`${res.code} ${dispatchNow ? "dispatched" : "saved as draft"}`);
      renewKey();
      setLines([emptyLine()]);
      setNotes("");
      setDirty(false);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New transfer" description={`Sending from ${outlet?.name}. Supplier, roll and cost travel with the fabric.`} actions={<Link href="/transfers"><Button variant="secondary">Back to transfers</Button></Link>} />
      {saved && <div style={{ marginBottom: 16 }}><Alert tone="info">Transfer <b>{saved}</b>.</Alert></div>}
      <Card>
        <div data-dirty={dirty}>
          <FormGrid>
            <Field label="Send to *">
              <select className={inputClass()} value={dest} onChange={(e) => { setDest(e.target.value); setDirty(true); }}>
                <option value="">Select outlet…</option>
                {destinations?.filter((d) => d._id !== outlet?._id).map((d) => <option key={d._id} value={d._id}>{d.name} ({d.code})</option>)}
              </select>
            </Field>
            <Field label="Dispatch date"><input type="date" className={inputClass()} value={date} max={businessDate()} onChange={(e) => setDate(e.target.value)} /></Field>
          </FormGrid>
          <table className={linesClass} style={{ marginTop: 20 }}>
            <thead><tr><th style={{ width: "30%" }}>Article *</th><th style={{ width: "40%" }}>Roll / cut piece *</th><th>Meters *</th><th /></tr></thead>
            <tbody>
              {lines.map((l, i) => (
                <tr key={i}>
                  <td>
                    <select className={inputClass()} value={l.articleId} onChange={(e) => update(i, { articleId: e.target.value, source: "" })}>
                      <option value="">Select article…</option>
                      {articles?.map((a) => <option key={a._id} value={a._id}>{a.code} · {a.name} ({formatMeters(a.regularMm + a.cutMm)} m)</option>)}
                    </select>
                  </td>
                  <td>
                    <SourceSelect articleId={l.articleId as Id<"articles">} value={l.source} onChange={(source, mm) => { update(i, { source }); setAvailable((a) => ({ ...a, [source]: mm })); }} />
                    {l.source && over(l.source) && <div style={{ color: "var(--hf-madder)", fontSize: 12, marginTop: 4 }}>Only {formatMeters(available[l.source])} m available</div>}
                  </td>
                  <td><input className={inputClass((!!l.meters && !parsed[i]) || over(l.source))} inputMode="decimal" value={l.meters} onChange={(e) => update(i, { meters: e.target.value })} /></td>
                  <td>{lines.length > 1 && <Button variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">✕</Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
            <Button variant="secondary" size="sm" onClick={() => setLines([...lines, emptyLine()])}>Add line</Button>
            <div className="num">{formatMeters(parsed.reduce<number>((a, b) => a + (b ?? 0), 0))} m</div>
          </div>
          <div style={{ marginTop: 14 }}><Field label="Notes"><input className={inputClass()} value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} /></Field></div>
          {error && <div style={{ marginTop: 14 }}><Alert tone="bad">{error}</Alert></div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <Button variant="secondary" onClick={() => save(false)} disabled={!valid || busy}>Save draft</Button>
            <Button onClick={() => save(true)} disabled={!valid || busy}>{busy ? "Saving…" : "Dispatch now"}</Button>
          </div>
        </div>
      </Card>
    </>
  );
}
