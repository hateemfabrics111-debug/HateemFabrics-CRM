"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Button, Card, Checkbox, Field, FormGrid, Full, PageHeader, inputClass, linesClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr, parseMeters, parsePkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ArticleDialog } from "../../articles/ArticlesView";
import { SupplierDialog } from "../../suppliers/SuppliersView";

type Line = { articleId: string; meters: string; amount: string; rollRef: string };
const emptyLine = (): Line => ({ articleId: "", meters: "", amount: "", rollRef: "" });

export function NewPurchase() {
  const { args, isAdmin, outlet } = useScope();
  const suppliers = useQuery(api.suppliers.list, args);
  const articles = useQuery(api.articles.list, args);
  const create = useMutation(api.purchases.create);
  const [key, renewKey] = useIdempotencyKey();

  const [date, setDate] = useState(businessDate());
  const [supplierId, setSupplierId] = useState("");
  const [invoice, setInvoice] = useState("");
  const [notes, setNotes] = useState("");
  const [opening, setOpening] = useState(false);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [dirty, setDirty] = useState(false);
  const [newSupplier, setNewSupplier] = useState(false);
  const [newArticleFor, setNewArticleFor] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const parsed = lines.map((l) => ({ mm: parseMeters(l.meters), paisa: parsePkr(l.amount) }));
  const totalMm = parsed.reduce((a, p) => a + (p.mm ?? 0), 0);
  const totalPaisa = parsed.reduce((a, p) => a + (p.paisa ?? 0), 0);
  const valid = !!supplierId && lines.every((l, i) => l.articleId && parsed[i].mm && parsed[i].paisa !== null);

  const update = (i: number, patch: Partial<Line>) => {
    setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
    setDirty(true);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const res = await create({
        ...args,
        idempotencyKey: key,
        businessDate: date,
        supplierId: supplierId as Id<"suppliers">,
        supplierInvoiceRef: invoice,
        notes,
        opening: opening || undefined,
        lines: lines.map((l, i) => ({ articleId: l.articleId as Id<"articles">, mm: parsed[i].mm!, amountPaisa: parsed[i].paisa!, supplierRollRef: l.rollRef })),
      });
      setSaved(res.code);
      renewKey();
      setLines([emptyLine()]);
      setInvoice("");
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
      <PageHeader title="Add purchase" description={`Receiving into ${outlet?.name}. Each line becomes a roll with its own ID.`} actions={<Link href="/purchases"><Button variant="secondary">Back to purchases</Button></Link>} />
      {saved && <div style={{ marginBottom: 16 }}><Alert tone="info">Saved purchase <b>{saved}</b>. You can enter another below.</Alert></div>}
      <form onSubmit={submit} data-dirty={dirty}>
        <Card>
          <FormGrid>
            <Field label="Purchase date *"><input type="date" className={inputClass()} value={date} max={businessDate()} onChange={(e) => { setDate(e.target.value); setDirty(true); }} required /></Field>
            <Field label="Supplier *">
              <div style={{ display: "flex", gap: 8 }}>
                <select className={inputClass()} value={supplierId} onChange={(e) => { setSupplierId(e.target.value); setDirty(true); }} required>
                  <option value="">Select supplier…</option>
                  {suppliers?.map((s) => <option key={s._id} value={s._id}>{s.code} · {s.name}</option>)}
                </select>
                <Button variant="secondary" onClick={() => setNewSupplier(true)}>New</Button>
              </div>
            </Field>
            <Field label="Supplier invoice ref"><input className={inputClass()} value={invoice} onChange={(e) => { setInvoice(e.target.value); setDirty(true); }} /></Field>
            <Field label="Notes"><input className={inputClass()} value={notes} onChange={(e) => { setNotes(e.target.value); setDirty(true); }} /></Field>
            {isAdmin && <Full><Checkbox checked={opening} onChange={setOpening}>Opening stock (excluded from purchase reports)</Checkbox></Full>}
          </FormGrid>

          <table className={linesClass} style={{ marginTop: 20 }}>
            <thead>
              <tr><th style={{ width: "38%" }}>Article *</th><th>Meters *</th><th>Amount (PKR) *</th><th>Per m</th><th>Supplier roll ref</th><th /></tr>
            </thead>
            <tbody>
              {lines.map((l, i) => {
                const p = parsed[i];
                return (
                  <tr key={i}>
                    <td>
                      <div style={{ display: "flex", gap: 6 }}>
                        <select className={inputClass()} value={l.articleId} onChange={(e) => update(i, { articleId: e.target.value })} required>
                          <option value="">Select article…</option>
                          {articles?.map((a) => <option key={a._id} value={a._id}>{a.code} · {a.name}</option>)}
                        </select>
                        <Button variant="ghost" size="sm" onClick={() => setNewArticleFor(i)}>New</Button>
                      </div>
                    </td>
                    <td><input className={inputClass(!!l.meters && !p.mm)} inputMode="decimal" placeholder="50.000" value={l.meters} onChange={(e) => update(i, { meters: e.target.value })} /></td>
                    <td><input className={inputClass(!!l.amount && p.paisa === null)} inputMode="decimal" placeholder="20000" value={l.amount} onChange={(e) => update(i, { amount: e.target.value })} /></td>
                    <td className="num" style={{ paddingTop: 10, whiteSpace: "nowrap" }}>{p.mm && p.paisa !== null ? formatPkr(Math.round((p.paisa * 1000) / p.mm)) : "—"}</td>
                    <td><input className={inputClass()} value={l.rollRef} onChange={(e) => update(i, { rollRef: e.target.value })} /></td>
                    <td>{lines.length > 1 && <Button variant="ghost" size="sm" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label="Remove line">✕</Button>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8, flexWrap: "wrap", gap: 12 }}>
            <Button variant="secondary" size="sm" onClick={() => setLines([...lines, emptyLine()])}>Add line</Button>
            <div className="num">{lines.length} roll{lines.length > 1 ? "s" : ""} · {formatMeters(totalMm)} m · <b>{formatPkr(totalPaisa)}</b></div>
          </div>
          {error && <div style={{ marginTop: 14 }}><Alert tone="bad">{error}</Alert></div>}
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 18 }}>
            <span className={mutedClass} style={{ alignSelf: "center" }}>Meters up to 3 decimals, PKR up to 2.</span>
            <Button type="submit" disabled={!valid || busy}>{busy ? "Saving…" : "Save purchase"}</Button>
          </div>
        </Card>
      </form>
      {newSupplier && <SupplierDialog supplier={null} onClose={() => setNewSupplier(false)} onSaved={(id) => setSupplierId(id)} />}
      {newArticleFor !== null && (
        <ArticleDialog article={null} onClose={() => setNewArticleFor(null)} onSaved={(id) => update(newArticleFor, { articleId: id })} />
      )}
    </>
  );
}
