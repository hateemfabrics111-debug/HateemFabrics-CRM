"use client";

import { useMutation, useQuery } from "convex/react";
import { useCallback, useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { PrintOnce } from "@/components/shell/Print";
import { Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, Section, Stats, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { businessDate, formatMeters, formatPkr, parsePkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { EVENT_LABEL, PAYMENT_LABEL, STATUS_LABEL, STATUS_TONE } from "@/lib/stitching";
import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Order = NonNullable<ReturnType<typeof useOrder>>;
type Action = "assign" | "reassign" | "handover" | "ready" | "deliver" | "rework" | "cancel" | "payment" | "charges" | "dates";

function useOrder(id: Id<"stitchingOrders">) {
  const { args } = useScope();
  return useQuery(api.stitching.get, { ...args, id });
}

export function OrderDetail({ id, onClose }: { id: Id<"stitchingOrders">; onClose: () => void }) {
  const { canWrite } = useScope();
  const o = useOrder(id);
  const [action, setAction] = useState<Action | null>(null);
  const [printing, setPrinting] = useState<"customer" | "tailor" | null>(null);
  const donePrinting = useCallback(() => setPrinting(null), []);

  if (!o) return <Dialog open onClose={onClose} title="Order">Loading…</Dialog>;
  const s = o.status;
  const current = o.assignments.find((a) => a.status === "active");
  const isOpen = !["delivered", "cancelled"].includes(s);
  const btn = (a: Action, label: string, variant: "primary" | "secondary" | "danger" = "secondary") => (
    <Button key={a} size="sm" variant={variant} onClick={() => setAction(a)}>{label}</Button>
  );

  return (
    <>
      <Dialog
        open
        wide
        onClose={onClose}
        title={<>{o.code} <Badge tone={STATUS_TONE[s]}>{STATUS_LABEL[s]}</Badge> {o.overdue && <Badge tone="bad">Overdue</Badge>}</>}
        footer={
          <>
            <Button variant="ghost" onClick={() => setPrinting("customer")}>Customer slip</Button>
            {current && <Button variant="ghost" onClick={() => setPrinting("tailor")}>Tailor slip</Button>}
            <Button variant="secondary" onClick={onClose}>Close</Button>
          </>
        }
      >
        {canWrite && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 18 }}>
            {s === "booked" && btn("assign", "Assign tailor", "primary")}
            {s === "assigned" && btn("handover", "Hand fabric to tailor", "primary")}
            {s === "with_tailor" && btn("ready", "Received from tailor", "primary")}
            {s === "ready" && btn("deliver", "Deliver to customer", "primary")}
            {s !== "cancelled" && btn("payment", "Record payment")}
            {(s === "ready" || s === "delivered") && btn("rework", "Rework")}
            {["assigned", "with_tailor", "ready"].includes(s) && btn("reassign", "Change tailor")}
            {s !== "cancelled" && btn("charges", "Change charges")}
            {isOpen && btn("dates", "Change dates")}
            {isOpen && btn("cancel", "Cancel order", "danger")}
          </div>
        )}

        <Stats items={[
          { label: "Customer charge", value: formatPkr(o.totals.customerCharge), hint: `Paid ${formatPkr(o.totals.customerReceived)}` },
          { label: "Customer owes", value: <span style={{ color: o.totals.customerBalance > 0 ? "var(--hf-madder)" : undefined }}>{formatPkr(o.totals.customerBalance)}</span> },
          { label: "Tailor fee", value: formatPkr(o.totals.tailorFee), hint: `Paid ${formatPkr(o.totals.tailorPaid)}` },
          { label: "Tailor payable", value: formatPkr(o.totals.tailorPayable) },
          { label: "Expected margin", value: formatPkr(o.totals.expectedMargin), hint: "Charge − tailor fee" },
        ]} />

        <FormGrid>
          <div>
            <h3 style={{ fontSize: 14, marginBottom: 6 }}>Customer</h3>
            <div>{o.customerName} · {o.customerPhone}</div>
            <div className={mutedClass}>Booked {o.bookingDate} · Promised {o.promisedDate}{o.deliveredDate && ` · Delivered ${o.deliveredDate}`}{o.tailorReturnTarget && ` · Tailor target ${o.tailorReturnTarget}`}</div>
          </div>
          <div>
            <h3 style={{ fontSize: 14, marginBottom: 6 }}>Fabric</h3>
            {o.sourceType === "own_fabric" ? (
              <div>Customer&apos;s own: {o.ownFabric?.description}{o.ownFabric?.mm ? ` · ${formatMeters(o.ownFabric.mm)} m` : ""}{o.ownFabric?.pieces ? ` · ${o.ownFabric.pieces} pcs` : ""}{o.ownFabric?.condition ? ` · ${o.ownFabric.condition}` : ""}</div>
            ) : (
              o.allocations.map((a) => (
                <div key={a._id}>
                  Bought here: <span className="num">{a.saleCode}</span> · {a.articleCode} {a.articleName} · {formatMeters(a.mm)} m {a.released && <Badge>Released</Badge>}
                </div>
              ))
            )}
          </div>
        </FormGrid>

        <div style={{ marginTop: 20 }}>
          <Section title="Garments">
            <DataTable rows={o.items} rowKey={(i) => i._id} columns={[
              { key: "g", header: "Garment", render: (i) => `${i.garmentType} × ${i.qty}` },
              { key: "d", header: "Design", render: (i) => i.design || "—" },
              { key: "n", header: "Notes", render: (i) => <span style={{ whiteSpace: "pre-line" }}>{itemNotes(i) || "—"}</span> },
            ]} />
          </Section>
          <Section title="Tailors">
            <DataTable rows={o.assignments} rowKey={(a) => a._id} empty="Not assigned yet." columns={[
              { key: "t", header: "Tailor", render: (a) => `${a.tailor?.code} · ${a.tailor?.name}` },
              { key: "d", header: "Assigned", render: (a) => a.assignedDate },
              { key: "h", header: "Handover", render: (a) => (a.handover ? `${a.handover.date} · ${a.handover.qty} pcs${a.handover.condition ? ` · ${a.handover.condition}` : ""}` : "—") },
              { key: "r", header: "Returned", render: (a) => (a.returned ? `${a.returned.date} · ${a.returned.qty} pcs` : "—") },
              { key: "f", header: "Fee", align: "right", render: (a) => formatPkr(a.feePaisa) },
              { key: "p", header: "Paid", align: "right", render: (a) => formatPkr(a.paidPaisa) },
              { key: "s", header: "", render: (a) => (a.status === "active" ? <Badge tone="brand">Current</Badge> : <Badge>{a.closeReason ? "Closed" : "Closed"}</Badge>) },
            ]} />
          </Section>
          <Section title="Payments">
            <DataTable rows={o.payments} rowKey={(p) => p._id} empty="No payments yet." columns={[
              { key: "d", header: "Date", render: (p) => p.businessDate },
              { key: "t", header: "Type", render: (p) => PAYMENT_LABEL[p.direction] },
              { key: "m", header: "Method", render: (p) => p.method + (p.reference ? ` · ${p.reference}` : "") },
              { key: "a", header: "Amount", align: "right", render: (p) => formatPkr(p.amountPaisa) },
              { key: "b", header: "By", render: (p) => p.actor },
            ]} />
          </Section>
          <Section title="History">
            <DataTable rows={[...o.events].reverse()} rowKey={(e) => e._id} columns={[
              { key: "w", header: "When", render: (e) => new Date(e._creationTime).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "short", timeStyle: "short" }) },
              { key: "e", header: "Event", render: (e) => EVENT_LABEL[e.type] ?? e.type },
              { key: "n", header: "Details", render: (e) => e.note ?? "" },
              { key: "b", header: "By", render: (e) => e.actor },
            ]} />
          </Section>
        </div>
      </Dialog>
      {action && <ActionDialog order={o} action={action} onClose={() => setAction(null)} />}
      {printing && (
        <PrintOnce onDone={donePrinting}>
          {printing === "customer" ? <CustomerSlip o={o} /> : <TailorSlip o={o} />}
        </PrintOnce>
      )}
    </>
  );
}

// ---------- actions ----------

const TITLES: Record<Action, string> = {
  assign: "Assign tailor", reassign: "Change tailor", handover: "Hand fabric to tailor", ready: "Received from tailor", deliver: "Deliver to customer",
  rework: "Send for rework", cancel: "Cancel order", payment: "Record payment", charges: "Change charges", dates: "Change dates",
};

function ActionDialog({ order: o, action, onClose }: { order: Order; action: Action; onClose: () => void }) {
  const { args } = useScope();
  const base = { ...args, id: o._id };
  const tailors = useQuery(api.tailors.list, args);
  const [key] = useIdempotencyKey();
  const m = {
    assign: useMutation(api.stitching.assign), reassign: useMutation(api.stitching.reassign), handover: useMutation(api.stitching.handover),
    ready: useMutation(api.stitching.markReady), deliver: useMutation(api.stitching.deliver), rework: useMutation(api.stitching.rework),
    cancel: useMutation(api.stitching.cancel), payment: useMutation(api.stitching.addPayment), charges: useMutation(api.stitching.updateCharges),
    dates: useMutation(api.stitching.updateDates),
  };
  const current = o.assignments.find((a) => a.status === "active");
  const pieces = o.items.reduce((s, i) => s + i.qty, 0);
  const [f, setF] = useState<Record<string, string>>({
    date: businessDate(), tailorId: "", fee: "", qty: String(pieces), note: "", reason: "",
    prevFee: current ? String(current.paidPaisa / 100) : "0",
    direction: o.totals.customerBalance > 0 ? "customer_receipt" : "tailor_payout",
    amount: "", method: "cash", reference: "", refund: "0", tailorPay: "0",
    charge: String(o.totals.customerCharge / 100), tailorFee: current ? String(current.feePaisa / 100) : "",
    promised: o.promisedDate, target: o.tailorReturnTarget ?? "",
  });
  const [check, setCheck] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  const money = (k: string) => parsePkr(f[k] || "");

  const pickTailor = (e: { target: { value: string } }) => {
    const t = tailors?.find((x) => x._id === e.target.value);
    setF((x) => ({ ...x, tailorId: e.target.value, fee: x.fee || (t?.defaultRatePaisa !== undefined ? String(t.defaultRatePaisa / 100) : "") }));
  };

  async function run() {
    setBusy(true);
    setError("");
    try {
      const tailorId = f.tailorId as Id<"tailors">;
      switch (action) {
        case "assign": await m.assign({ ...base, tailorId, feePaisa: money("fee")!, date: f.date }); break;
        case "reassign": await m.reassign({ ...base, tailorId, feePaisa: money("fee")!, date: f.date, previousFinalFeePaisa: money("prevFee")!, fabricReturned: check, reason: f.reason }); break;
        case "handover": await m.handover({ ...base, date: f.date, qty: Number(f.qty), condition: f.note }); break;
        case "ready": await m.ready({ ...base, date: f.date, qty: Number(f.qty), quality: f.note }); break;
        case "deliver": await m.deliver({ ...base, date: f.date }); break;
        case "rework": await m.rework({ ...base, reason: f.reason }); break;
        case "cancel": await m.cancel({ ...base, reason: f.reason, fabricReturned: check, customerRefundPaisa: money("refund") ?? 0, tailorPayPaisa: money("tailorPay") ?? 0, method: f.method as "cash", date: f.date }); break;
        case "payment": await m.payment({ ...base, idempotencyKey: key, direction: f.direction as "customer_receipt", amountPaisa: money("amount")!, businessDate: f.date, method: f.method as "cash", reference: f.reference }); break;
        case "charges": await m.charges({ ...base, customerChargePaisa: money("charge")!, tailorFeePaisa: current ? money("tailorFee")! : undefined, reason: f.reason }); break;
        case "dates": await m.dates({ ...base, promisedDate: f.promised, tailorReturnTarget: f.target || undefined, reason: f.reason }); break;
      }
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  const dateField = (label: string) => <Field label={label}><input type="date" className={inputClass()} value={f.date} max={businessDate()} onChange={set("date")} /></Field>;
  const reasonField = <Full><Field label="Reason *"><input className={inputClass()} value={f.reason} onChange={set("reason")} /></Field></Full>;
  const moneyField = (k: string, label: string, hint?: string) => (
    <Field label={label} hint={hint} error={f[k] && money(k) === null ? "Enter an amount like 1200" : undefined}>
      <input className={inputClass(!!f[k] && money(k) === null)} inputMode="decimal" value={f[k]} onChange={set(k)} />
    </Field>
  );
  const tailorField = (
    <Field label="Tailor *">
      <select className={inputClass()} value={f.tailorId} onChange={pickTailor}>
        <option value="">Select tailor…</option>
        {tailors?.filter((t) => t._id !== current?.tailorId).map((t) => <option key={t._id} value={t._id}>{t.code} · {t.name}{t.specialty ? ` (${t.specialty})` : ""} · {t.activeOrders} active</option>)}
      </select>
    </Field>
  );

  const body: Record<Action, React.ReactNode> = {
    assign: <>{tailorField}{moneyField("fee", "Agreed tailor fee (PKR) *")}{dateField("Assignment date")}</>,
    reassign: (
      <>
        <Full><Alert>Current tailor {current?.tailor?.name}: fee {formatPkr(current?.feePaisa ?? 0)}, paid {formatPkr(current?.paidPaisa ?? 0)}. Their final fee must equal what they&apos;ve been paid: pay them first, or lower the final fee to the amount paid.</Alert></Full>
        {moneyField("prevFee", "Previous tailor's final fee (PKR) *")}
        {tailorField}
        {moneyField("fee", "New tailor fee (PKR) *")}
        {dateField("Date")}
        {reasonField}
        <Full><Checkbox checked={check} onChange={setCheck}>Fabric is back from the previous tailor</Checkbox></Full>
      </>
    ),
    handover: <>{dateField("Handover date")}<Field label="Pieces handed over *"><input className={inputClass()} inputMode="numeric" value={f.qty} onChange={set("qty")} /></Field><Full><Field label="Fabric condition"><input className={inputClass()} value={f.note} onChange={set("note")} placeholder="Good" /></Field></Full></>,
    ready: <>{dateField("Return date")}<Field label="Pieces received *"><input className={inputClass()} inputMode="numeric" value={f.qty} onChange={set("qty")} /></Field><Full><Field label="Quality check"><input className={inputClass()} value={f.note} onChange={set("note")} placeholder="OK" /></Field></Full></>,
    deliver: <>{dateField("Delivery date")}{o.totals.customerBalance > 0 && <Full><Alert>Customer still owes <b>{formatPkr(o.totals.customerBalance)}</b>. You can deliver anyway; the balance stays on the order. Record a payment first if they&apos;re paying now.</Alert></Full>}</>,
    rework: reasonField,
    cancel: (() => {
      const owed = current ? current.feePaisa - current.paidPaisa : 0;
      const refund = money("refund") ?? 0;
      const pay = money("tailorPay") ?? 0;
      return (
        <>
          <Full><Alert tone="info">Settle money as agreed with the customer and tailor. Enter 0 to refund nothing or pay nothing. Linked fabric sales are not changed.</Alert></Full>
          <Field label={`Refund to customer (paid ${formatPkr(o.totals.customerReceived)})`} hint={o.totals.customerReceived ? `We keep ${formatPkr(Math.max(0, o.totals.customerReceived - refund))}` : undefined}>
            <input className={inputClass(money("refund") === null || refund > o.totals.customerReceived)} inputMode="decimal" value={f.refund} onChange={set("refund")} disabled={!o.totals.customerReceived} />
          </Field>
          <Field label={current ? `Pay tailor now (owed up to ${formatPkr(owed)})` : "Pay tailor now"} hint={current ? `Rest of the tailor fee is dropped` : "No tailor on this order"}>
            <input className={inputClass(money("tailorPay") === null || pay > owed)} inputMode="decimal" value={f.tailorPay} onChange={set("tailorPay")} disabled={!current || owed <= 0} />
          </Field>
          {(refund > 0 || pay > 0) && (
            <>
              {dateField("Payment date")}
              <Field label="Method"><select className={inputClass()} value={f.method} onChange={set("method")}><option value="cash">Cash</option><option value="bank">Bank</option><option value="other">Other</option></select></Field>
            </>
          )}
          {reasonField}
          <Full><Checkbox checked={check} onChange={setCheck}>Fabric has been returned (to the shop or customer)</Checkbox></Full>
        </>
      );
    })(),
    payment: (
      <>
        <Field label="Type *">
          <select className={inputClass()} value={f.direction} onChange={set("direction")}>
            <option value="customer_receipt">Customer paid (owes {formatPkr(o.totals.customerBalance)})</option>
            <option value="customer_refund">Refund to customer</option>
            {current && <option value="tailor_payout">Pay tailor (owed {formatPkr(current.feePaisa - current.paidPaisa)})</option>}
            {current && <option value="tailor_payout_reversal">Reverse tailor payment</option>}
          </select>
        </Field>
        {moneyField("amount", "Amount (PKR) *")}
        {dateField("Payment date")}
        <Field label="Method"><select className={inputClass()} value={f.method} onChange={set("method")}><option value="cash">Cash</option><option value="bank">Bank / transfer</option><option value="other">Other</option></select></Field>
        <Full><Field label="Reference"><input className={inputClass()} value={f.reference} onChange={set("reference")} /></Field></Full>
      </>
    ),
    charges: <>{moneyField("charge", "Customer stitching charge (PKR) *")}{current && moneyField("tailorFee", "Current tailor fee (PKR) *")}{reasonField}</>,
    dates: (
      <>
        <Field label="Promised delivery *"><input type="date" className={inputClass()} value={f.promised} min={o.bookingDate} onChange={set("promised")} /></Field>
        <Field label="Tailor return target"><input type="date" className={inputClass()} value={f.target} onChange={set("target")} /></Field>
        {reasonField}
      </>
    ),
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${TITLES[action]} · ${o.code}`}
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button variant={action === "cancel" ? "danger" : "primary"} onClick={run} disabled={busy}>{busy ? "Saving…" : "Save"}</Button></>}
    >
      <FormGrid>
        {body[action]}
        {error && <Full><Alert tone="bad">{error}</Alert></Full>}
      </FormGrid>
    </Dialog>
  );
}

// ---------- printable slips ----------

function SlipHead({ o, title }: { o: Order; title: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", borderBottom: "2px solid #000", paddingBottom: 8, marginBottom: 12 }}>
      <div><div style={{ fontSize: 18, fontWeight: 700 }}>Hateem Fabrics</div><div>{o.outlet?.name}</div></div>
      <div style={{ textAlign: "right" }}><div style={{ fontSize: 16, fontWeight: 700 }}>{title}</div><div>{o.code}</div></div>
    </div>
  );
}

function Garments({ o, withInstructions }: { o: Order; withInstructions?: boolean }) {
  return (
    <table style={{ width: "100%", borderCollapse: "collapse", margin: "10px 0" }}>
      <thead><tr>{["Garment", "Qty", "Design", ...(withInstructions ? ["Notes"] : [])].map((h) => <th key={h} style={{ textAlign: "left", borderBottom: "1px solid #000", padding: 4 }}>{h}</th>)}</tr></thead>
      <tbody>
        {o.items.map((i) => (
          <tr key={i._id}>
            <td style={{ padding: 4, verticalAlign: "top" }}>{i.garmentType}</td>
            <td style={{ padding: 4, verticalAlign: "top" }}>{i.qty}</td>
            <td style={{ padding: 4, verticalAlign: "top" }}>{i.design}</td>
            {withInstructions && <td style={{ padding: 4, verticalAlign: "top", whiteSpace: "pre-line" }}>{itemNotes(i)}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** For the customer: no tailor fee. */
function CustomerSlip({ o }: { o: Order }) {
  return (
    <div>
      <SlipHead o={o} title="Stitching receipt" />
      <p><b>Customer:</b> {o.customerName} · {o.customerPhone}</p>
      <p><b>Booked:</b> {o.bookingDate} · <b>Delivery:</b> {o.promisedDate}</p>
      <Garments o={o} />
      <p><b>Stitching charge:</b> {formatPkr(o.totals.customerCharge)} · <b>Paid:</b> {formatPkr(o.totals.customerReceived)} · <b>Balance:</b> {formatPkr(o.totals.customerBalance)}</p>
      <p style={{ marginTop: 24, fontSize: 11 }}>Please bring this slip when collecting your order.</p>
    </div>
  );
}

/** For the tailor: no customer charge. */
function TailorSlip({ o }: { o: Order }) {
  const a = o.assignments.find((x) => x.status === "active");
  return (
    <div>
      <SlipHead o={o} title="Tailor work slip" />
      <p><b>Tailor:</b> {a?.tailor?.code} · {a?.tailor?.name} · {a?.tailor?.phone}</p>
      <p><b>Assigned:</b> {a?.assignedDate} · <b>Return by:</b> {o.tailorReturnTarget ?? o.promisedDate}</p>
      <p><b>Fabric:</b> {o.sourceType === "own_fabric" ? `${o.ownFabric?.description ?? ""}${o.ownFabric?.mm ? `, ${formatMeters(o.ownFabric.mm)} m` : ""}` : o.allocations.map((x) => `${x.articleCode} ${x.articleName} ${formatMeters(x.mm)} m`).join("; ")}</p>
      <Garments o={o} withInstructions />
      <p><b>Agreed fee:</b> {formatPkr(a?.feePaisa ?? 0)}</p>
    </div>
  );
}

/** Notes are free text; orders from before notes-only still show their old measurement pairs. */
function itemNotes(i: { instructions?: string; measurements: { name: string; value: string }[] }) {
  return [i.instructions, i.measurements.map((m) => `${m.name}: ${m.value}`).join(", ")].filter(Boolean).join("\n");
}
