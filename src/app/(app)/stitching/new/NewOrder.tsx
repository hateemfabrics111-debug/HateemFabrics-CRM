"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useDeferredValue, useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Button, Card, Field, FormGrid, Full, PageHeader, Section, inputClass, linesClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, parseMeters, parsePkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { parseMeasurements } from "@/lib/stitching";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { TailorDialog } from "../../tailors/TailorsView";

type Item = { garmentType: string; qty: string; measurements: string; design: string; instructions: string };
const emptyItem = (): Item => ({ garmentType: "", qty: "1", measurements: "", design: "", instructions: "" });
const GARMENTS = ["Shalwar kameez", "Kurta", "Shirt", "Trouser", "Waistcoat", "Sherwani", "Frock", "Lehenga", "Other"];

export function NewOrder() {
  const { args, outlet } = useScope();
  const create = useMutation(api.stitching.create);
  const tailors = useQuery(api.tailors.list, args);
  const [key, renewKey] = useIdempotencyKey();

  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [booking, setBooking] = useState(businessDate());
  const [source, setSource] = useState<"our_sale" | "own_fabric">("our_sale");
  const [saleCode, setSaleCode] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({}); // saleLineId -> meters text
  const [fabric, setFabric] = useState({ description: "", meters: "", pieces: "", condition: "" });
  const [items, setItems] = useState<Item[]>([emptyItem()]);
  const [charge, setCharge] = useState("");
  const [promised, setPromised] = useState("");
  const [target, setTarget] = useState("");
  const [tailorId, setTailorId] = useState("");
  const [fee, setFee] = useState("");
  const [notes, setNotes] = useState("");
  const [dirty, setDirty] = useState(false);
  const [newTailor, setNewTailor] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const phoneQ = useDeferredValue(phone);
  const known = useQuery(api.stitching.customerByPhone, phoneQ.replace(/\D/g, "").length >= 7 ? { ...args, phone: phoneQ } : "skip");
  const codeQ = useDeferredValue(saleCode.trim());
  const sale = useQuery(api.stitching.saleLinesForStitching, source === "our_sale" && codeQ.length >= 3 ? { ...args, saleCode: codeQ } : "skip");

  const touch = () => setDirty(true);
  const allocations = Object.entries(alloc).map(([saleLineId, txt]) => ({ saleLineId, mm: parseMeters(txt) })).filter((a) => a.mm);
  const allocBad = Object.entries(alloc).some(([id, txt]) => {
    if (!txt.trim()) return false;
    const mm = parseMeters(txt);
    const line = sale?.lines.find((l) => l._id === id);
    return !mm || (line && mm > line.freeMm);
  });
  const chargeP = parsePkr(charge || "");
  const feeP = fee.trim() ? parsePkr(fee) : undefined;
  const fabricMm = fabric.meters.trim() ? parseMeters(fabric.meters) : undefined;
  const valid =
    name.trim() && phone.trim() && chargeP !== null && promised && promised >= booking &&
    items.every((i) => i.garmentType.trim() && Number(i.qty) >= 1) &&
    (source === "our_sale" ? allocations.length > 0 && !allocBad && sale?.sale.status === "posted" : fabric.description.trim() && fabricMm !== null) &&
    (!tailorId || (feeP !== undefined && feeP !== null));

  const setItem = (i: number, patch: Partial<Item>) => { setItems((xs) => xs.map((x, j) => (j === i ? { ...x, ...patch } : x))); touch(); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const res = await create({
        ...args, idempotencyKey: key, bookingDate: booking, customerName: name, customerPhone: phone, sourceType: source,
        allocations: source === "our_sale" ? allocations.map((a) => ({ saleLineId: a.saleLineId as Id<"saleLines">, mm: a.mm! })) : undefined,
        ownFabric: source === "own_fabric" ? { description: fabric.description, mm: fabricMm ?? undefined, pieces: fabric.pieces ? Number(fabric.pieces) : undefined, condition: fabric.condition } : undefined,
        items: items.map((i) => ({ garmentType: i.garmentType, qty: Number(i.qty), measurements: parseMeasurements(i.measurements), design: i.design, instructions: i.instructions })),
        customerChargePaisa: chargeP!, promisedDate: promised, tailorReturnTarget: target || undefined, notes,
        tailor: tailorId ? { tailorId: tailorId as Id<"tailors">, feePaisa: feeP! } : undefined,
      });
      setSaved(res.code);
      renewKey();
      setPhone(""); setName(""); setSaleCode(""); setAlloc({}); setFabric({ description: "", meters: "", pieces: "", condition: "" });
      setItems([emptyItem()]); setCharge(""); setPromised(""); setTarget(""); setTailorId(""); setFee(""); setNotes(""); setDirty(false);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <PageHeader title="New stitching order" description={`Booking at ${outlet?.name}.`} actions={<Link href="/stitching"><Button variant="secondary">Back to orders</Button></Link>} />
      {saved && <div style={{ marginBottom: 16 }}><Alert tone="info">Saved order <b>{saved}</b>. Open it from Stitching Orders to print the customer slip.</Alert></div>}
      <form onSubmit={submit} data-dirty={dirty}>
        <Card>
          <Section title="Customer">
            <FormGrid>
              <Field label="Phone *" hint={known ? `Returning customer: ${known.name}` : undefined}>
                <input className={inputClass()} value={phone} inputMode="tel" onChange={(e) => { setPhone(e.target.value); touch(); }} onBlur={() => { if (known && !name) setName(known.name); }} />
              </Field>
              <Field label="Name *"><input className={inputClass()} value={name} onChange={(e) => { setName(e.target.value); touch(); }} /></Field>
              <Field label="Booking date *"><input type="date" className={inputClass()} value={booking} max={businessDate()} onChange={(e) => { setBooking(e.target.value); touch(); }} /></Field>
            </FormGrid>
          </Section>

          <Section title="Fabric">
            <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
              <Button variant={source === "our_sale" ? "primary" : "secondary"} size="sm" onClick={() => setSource("our_sale")}>Bought from us</Button>
              <Button variant={source === "own_fabric" ? "primary" : "secondary"} size="sm" onClick={() => setSource("own_fabric")}>Customer&apos;s own fabric</Button>
            </div>
            {source === "our_sale" ? (
              <>
                <Field label="Sale number or reference *" hint="Record the fabric sale first on the Sales page; stock is reduced there, not here.">
                  <input className={inputClass()} style={{ maxWidth: 320 }} value={saleCode} placeholder="SAL-000123" onChange={(e) => { setSaleCode(e.target.value); setAlloc({}); touch(); }} />
                </Field>
                {codeQ.length >= 3 && sale === null && <p className={mutedClass} style={{ marginTop: 8 }}>No sale with that number in this outlet.</p>}
                {sale && sale.sale.status !== "posted" && <div style={{ marginTop: 8 }}><Alert tone="bad">{sale.sale.code} is reversed.</Alert></div>}
                {sale && sale.sale.status === "posted" && (
                  <table className={linesClass} style={{ marginTop: 8 }}>
                    <thead><tr><th>Article</th><th>Sold</th><th>Free for stitching</th><th>Meters for this order</th></tr></thead>
                    <tbody>
                      {sale.lines.map((l) => (
                        <tr key={l._id}>
                          <td style={{ paddingTop: 8 }}>{l.articleCode} · {l.articleName}</td>
                          <td className="num" style={{ paddingTop: 8 }}>{formatMeters(l.mm)}</td>
                          <td className="num" style={{ paddingTop: 8 }}>{formatMeters(l.freeMm)}</td>
                          <td>
                            <div style={{ display: "flex", gap: 6 }}>
                              <input className={inputClass(!!alloc[l._id] && (!parseMeters(alloc[l._id]) || parseMeters(alloc[l._id])! > l.freeMm))} inputMode="decimal" value={alloc[l._id] ?? ""} onChange={(e) => { setAlloc({ ...alloc, [l._id]: e.target.value }); touch(); }} disabled={l.freeMm === 0} />
                              {l.freeMm > 0 && <Button variant="ghost" size="sm" onClick={() => setAlloc({ ...alloc, [l._id]: formatMeters(l.freeMm).replace(/,/g, "") })}>All</Button>}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            ) : (
              <FormGrid>
                <Full><Field label="Fabric description *"><input className={inputClass()} value={fabric.description} placeholder="Blue chiffon with embroidery" onChange={(e) => { setFabric({ ...fabric, description: e.target.value }); touch(); }} /></Field></Full>
                <Field label="Meters received"><input className={inputClass(fabricMm === null)} inputMode="decimal" value={fabric.meters} onChange={(e) => { setFabric({ ...fabric, meters: e.target.value }); touch(); }} /></Field>
                <Field label="Pieces received"><input className={inputClass()} inputMode="numeric" value={fabric.pieces} onChange={(e) => { setFabric({ ...fabric, pieces: e.target.value.replace(/\D/g, "") }); touch(); }} /></Field>
                <Full><Field label="Condition"><input className={inputClass()} value={fabric.condition} placeholder="Good, no stains" onChange={(e) => { setFabric({ ...fabric, condition: e.target.value }); touch(); }} /></Field></Full>
              </FormGrid>
            )}
          </Section>

          <Section title="Garments" actions={<Button size="sm" variant="secondary" onClick={() => setItems([...items, emptyItem()])}>Add garment</Button>}>
            {items.map((it, i) => (
              <div key={i} style={{ border: "1px solid var(--hf-border)", borderRadius: 10, padding: 14, marginBottom: 10 }}>
                <FormGrid>
                  <Field label="Garment *">
                    <input className={inputClass()} list="garments" value={it.garmentType} onChange={(e) => setItem(i, { garmentType: e.target.value })} />
                  </Field>
                  <Field label="Quantity *"><input className={inputClass()} inputMode="numeric" value={it.qty} onChange={(e) => setItem(i, { qty: e.target.value.replace(/\D/g, "") })} /></Field>
                  <Field label="Measurements" hint="One per line, e.g. Chest: 40">
                    <textarea className={inputClass()} value={it.measurements} onChange={(e) => setItem(i, { measurements: e.target.value })} placeholder={"Length: 42\nChest: 40\nSleeve: 23"} />
                  </Field>
                  <div style={{ display: "grid", gap: 14 }}>
                    <Field label="Design"><input className={inputClass()} value={it.design} onChange={(e) => setItem(i, { design: e.target.value })} /></Field>
                    <Field label="Instructions"><input className={inputClass()} value={it.instructions} onChange={(e) => setItem(i, { instructions: e.target.value })} /></Field>
                  </div>
                  {items.length > 1 && <Full><Button variant="ghost" size="sm" onClick={() => setItems(items.filter((_, j) => j !== i))}>Remove garment</Button></Full>}
                </FormGrid>
              </div>
            ))}
            <datalist id="garments">{GARMENTS.map((g) => <option key={g} value={g} />)}</datalist>
          </Section>

          <Section title="Charges, dates and tailor">
            <FormGrid>
              <Field label="Customer stitching charge (PKR) *" hint="Stitching only. The fabric price stays on the sale." error={charge && chargeP === null ? "Enter an amount like 2000" : undefined}>
                <input className={inputClass(!!charge && chargeP === null)} inputMode="decimal" value={charge} onChange={(e) => { setCharge(e.target.value); touch(); }} />
              </Field>
              <Field label="Promised delivery *" error={promised && promised < booking ? "Can't be before booking" : undefined}>
                <input type="date" className={inputClass()} value={promised} min={booking} onChange={(e) => { setPromised(e.target.value); touch(); }} />
              </Field>
              <Field label="Tailor" hint="Optional now; required before handing over the fabric.">
                <div style={{ display: "flex", gap: 8 }}>
                  <select className={inputClass()} value={tailorId} onChange={(e) => {
                    const t = tailors?.find((x) => x._id === e.target.value);
                    setTailorId(e.target.value);
                    if (t?.defaultRatePaisa !== undefined && !fee) setFee(String(t.defaultRatePaisa / 100));
                    touch();
                  }}>
                    <option value="">Assign later</option>
                    {tailors?.map((t) => <option key={t._id} value={t._id}>{t.name}{t.specialty ? ` (${t.specialty})` : ""} · {t.activeOrders} active</option>)}
                  </select>
                  <Button variant="secondary" onClick={() => setNewTailor(true)}>New</Button>
                </div>
              </Field>
              <Field label={`Tailor fee (PKR)${tailorId ? " *" : ""}`} error={fee && feeP === null ? "Enter an amount like 1200" : undefined}>
                <input className={inputClass(!!fee && feeP === null)} inputMode="decimal" value={fee} onChange={(e) => { setFee(e.target.value); touch(); }} disabled={!tailorId} />
              </Field>
              <Field label="Tailor return target"><input type="date" className={inputClass()} value={target} min={booking} onChange={(e) => { setTarget(e.target.value); touch(); }} /></Field>
              <Field label="Notes"><input className={inputClass()} value={notes} onChange={(e) => { setNotes(e.target.value); touch(); }} /></Field>
            </FormGrid>
          </Section>

          {error && <div style={{ marginBottom: 14 }}><Alert tone="bad">{error}</Alert></div>}
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button type="submit" disabled={!valid || busy}>{busy ? "Saving…" : "Book order"}</Button>
          </div>
        </Card>
      </form>
      {newTailor && <TailorDialog tailor={null} onClose={() => setNewTailor(false)} onSaved={(id) => setTailorId(id)} />}
    </>
  );
}
