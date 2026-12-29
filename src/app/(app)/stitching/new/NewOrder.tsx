"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useDeferredValue, useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Button, Card, Field, FormGrid, PageHeader, Section, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, parsePkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { GarmentDialog } from "../../garments/GarmentsView";
import { TailorDialog } from "../../tailors/TailorsView";

export function NewOrder() {
  const { args, outlet } = useScope();
  const create = useMutation(api.stitching.create);
  const tailors = useQuery(api.tailors.list, args);
  const garments = useQuery(api.garments.list, args);
  const [key, renewKey] = useIdempotencyKey();

  const [phone, setPhone] = useState("");
  const [name, setName] = useState("");
  const [booking, setBooking] = useState(businessDate());
  const [picked, setPicked] = useState<Record<string, string>>({}); // garmentId -> quantity text
  const [charge, setCharge] = useState("");
  const [promised, setPromised] = useState("");
  const [tailorId, setTailorId] = useState("");
  const [fee, setFee] = useState("");
  const [dirty, setDirty] = useState(false);
  const [newTailor, setNewTailor] = useState(false);
  const [newGarment, setNewGarment] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);

  const phoneQ = useDeferredValue(phone);
  const known = useQuery(api.stitching.customerByPhone, phoneQ.replace(/\D/g, "").length >= 7 ? { ...args, phone: phoneQ } : "skip");

  const touch = () => setDirty(true);
  const toggle = (id: string) => {
    setPicked(({ [id]: had, ...rest }) => (had === undefined ? { ...rest, [id]: "1" } : rest));
    touch();
  };
  const items = Object.entries(picked).map(([garmentId, q]) => ({ garmentId: garmentId as Id<"garments">, qty: Number(q) }));
  const qtyBad = (q: string) => !/^\d+$/.test(q) || Number(q) < 1 || Number(q) > 100;
  const chargeP = parsePkr(charge || "");
  const feeP = fee.trim() ? parsePkr(fee) : undefined;
  const valid =
    name.trim() && phone.trim() && chargeP !== null && promised && promised >= booking &&
    items.length > 0 && !Object.values(picked).some(qtyBad) &&
    (!tailorId || (feeP !== undefined && feeP !== null));

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError("");
    try {
      const res = await create({
        ...args, idempotencyKey: key, bookingDate: booking, customerName: name, customerPhone: phone,
        items, customerChargePaisa: chargeP!, promisedDate: promised,
        tailor: tailorId ? { tailorId: tailorId as Id<"tailors">, feePaisa: feeP! } : undefined,
      });
      setSaved(res.code);
      renewKey();
      setPhone(""); setName(""); setPicked({}); setCharge(""); setPromised(""); setTailorId(""); setFee(""); setDirty(false);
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

          <Section title="Garments" actions={<Button size="sm" variant="secondary" onClick={() => setNewGarment(true)}>New garment</Button>}>
            {garments?.length === 0 && <p className={mutedClass}>No garments registered yet. Add them on the Garments page or with “New garment”.</p>}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              {garments?.map((g) => (
                <Button key={g._id} size="sm" variant={picked[g._id] !== undefined ? "primary" : "secondary"} onClick={() => toggle(g._id)} aria-pressed={picked[g._id] !== undefined}>
                  {g.name}
                </Button>
              ))}
            </div>
            {items.length > 0 && (
              <div style={{ display: "grid", gap: 8, marginTop: 14, maxWidth: 420 }}>
                {garments?.filter((g) => picked[g._id] !== undefined).map((g) => (
                  <div key={g._id} style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ flex: 1 }}>{g.name}</span>
                    <input className={inputClass(qtyBad(picked[g._id]))} style={{ width: 80 }} inputMode="numeric" aria-label={`${g.name} quantity`}
                      value={picked[g._id]} onChange={(e) => { setPicked({ ...picked, [g._id]: e.target.value.replace(/\D/g, "") }); touch(); }} />
                    <Button variant="ghost" size="sm" onClick={() => toggle(g._id)}>Remove</Button>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Charges, dates and tailor">
            <FormGrid>
              <Field label="Customer stitching charge (PKR) *" error={charge && chargeP === null ? "Enter an amount like 2000" : undefined}>
                <input className={inputClass(!!charge && chargeP === null)} inputMode="decimal" value={charge} onChange={(e) => { setCharge(e.target.value); touch(); }} />
              </Field>
              <Field label="Promised delivery *" error={promised && promised < booking ? "Can't be before booking" : undefined}>
                <input type="date" className={inputClass()} value={promised} min={booking} onChange={(e) => { setPromised(e.target.value); touch(); }} />
              </Field>
              <Field label="Tailor" hint="Optional now; required before handing over to the tailor.">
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
            </FormGrid>
          </Section>

          {error && <div style={{ marginBottom: 14 }}><Alert tone="bad">{error}</Alert></div>}
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <Button type="submit" disabled={!valid || busy}>{busy ? "Saving…" : "Book order"}</Button>
          </div>
        </Card>
      </form>
      {newGarment && <GarmentDialog garment={null} onClose={() => setNewGarment(false)} onSaved={(id) => { setPicked((p) => ({ ...p, [id]: "1" })); touch(); }} />}
      {newTailor && <TailorDialog tailor={null} onClose={() => setNewTailor(false)} onSaved={(id) => setTailorId(id)} />}
    </>
  );
}
