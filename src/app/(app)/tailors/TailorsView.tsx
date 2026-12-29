"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useDeferredValue, useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import {
  Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Toolbar, inputClass, mutedClass,
} from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { formatPkr, parsePkr } from "@/lib/format";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";

type Tailor = Doc<"tailors">;

export function TailorsView() {
  const { args, isAdmin, isAll } = useScope();
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const term = useDeferredValue(search);
  const rows = useQuery(api.tailors.list, { ...args, search: term || undefined, includeInactive: showInactive });
  const [editing, setEditing] = useState<Tailor | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Tailors"
        description={`Shared by all outlets. Register a tailor before assigning stitching work.${isAll ? "" : " Workload and payable show this outlet's orders."}`}
        actions={<Button onClick={() => setEditing("new")}>Add tailor</Button>}
      />
      <Toolbar>
        <input className={inputClass()} placeholder="Search name, code, specialty…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {isAdmin && <Checkbox checked={showInactive} onChange={setShowInactive}>Show inactive</Checkbox>}
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        empty={term ? "No tailors match your search." : "No tailors yet. Add the first one."}
        columns={[
          { key: "code", header: "Code", render: (r) => <span className="num">{r.code}</span> },
          { key: "name", header: "Name", render: (r) => r.name },
          { key: "phone", header: "Phone", render: (r) => r.phone },
          { key: "spec", header: "Specialty", render: (r) => r.specialty ?? "—" },
          { key: "rate", header: "Default rate", align: "right", render: (r) => (r.defaultRatePaisa !== undefined ? formatPkr(r.defaultRatePaisa) : "—") },
          { key: "work", header: "Active orders", align: "right", render: (r) => (r.activeOrders ? <Link href={`/stitching?tailor=${r._id}`} onClick={(e) => e.stopPropagation()}>{r.activeOrders}</Link> : 0) },
          { key: "pay", header: "Payable", align: "right", render: (r) => (r.payablePaisa ? <b>{formatPkr(r.payablePaisa)}</b> : formatPkr(0)) },
          { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge> },
          ...(isAdmin ? [{ key: "edit", header: "", align: "right" as const, render: (r: Tailor) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Edit</Button> }] : []),
        ]}
      />
      {editing && <TailorDialog tailor={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function TailorDialog({ tailor, onClose, onSaved }: { tailor: Tailor | null; onClose: () => void; onSaved?: (id: Tailor["_id"]) => void }) {
  const { args } = useScope();
  const create = useMutation(api.tailors.create);
  const update = useMutation(api.tailors.update);
  const [form, setForm] = useState({
    name: tailor?.name ?? "", phone: tailor?.phone ?? "", address: tailor?.address ?? "", specialty: tailor?.specialty ?? "",
    rate: tailor?.defaultRatePaisa !== undefined ? String(tailor.defaultRatePaisa / 100) : "", notes: tailor?.notes ?? "",
    status: tailor?.status ?? ("active" as const), reason: "",
  });
  const [dirty, setDirty] = useState(false);
  const [confirmDup, setConfirmDup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const name = useDeferredValue(form.name.trim());
  const phone = useDeferredValue(form.phone);
  const dups = useQuery(api.tailors.findDuplicates, name.length >= 3 ? { ...args, name, phone: phone || undefined, excludeId: tailor?._id } : "skip");
  const hasDups = !!dups?.length;
  const rate = form.rate.trim() ? parsePkr(form.rate) : undefined;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => { setForm({ ...form, [k]: e.target.value }); setDirty(true); };

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (rate === null) return;
    setBusy(true);
    setError("");
    const fields = { name: form.name, phone: form.phone, address: form.address, specialty: form.specialty, defaultRatePaisa: rate, notes: form.notes };
    try {
      if (tailor) await update({ ...args, id: tailor._id, ...fields, status: form.status, reason: form.reason });
      else {
        // Not onSaved?.(await create(…)): optional call skips its arguments, so create would never run.
        const { id } = await create({ ...args, ...fields, confirmDuplicate: confirmDup });
        onSaved?.(id);
      }
      onClose();
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg === "POSSIBLE_DUPLICATE" ? "Possible duplicate: confirm below that this is a different tailor." : msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={tailor ? `Edit ${tailor.code}` : "Add tailor"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="tailor-form" disabled={busy || !form.name.trim() || !form.phone.trim() || rate === null || (!tailor && hasDups && !confirmDup)}>{busy ? "Saving…" : "Save"}</Button>
        </>
      }
    >
      <form id="tailor-form" onSubmit={submit} data-dirty={dirty}>
        <FormGrid>
          <Field label="Full name *"><input className={inputClass()} value={form.name} onChange={set("name")} autoFocus /></Field>
          <Field label="Phone *"><input className={inputClass()} value={form.phone} onChange={set("phone")} inputMode="tel" /></Field>
          <Field label="Specialty"><input className={inputClass()} value={form.specialty} onChange={set("specialty")} placeholder="Ladies suits, sherwani…" /></Field>
          <Field label="Default rate (PKR)" error={rate === null ? "Enter an amount like 1200" : undefined}><input className={inputClass(rate === null)} value={form.rate} onChange={set("rate")} inputMode="decimal" /></Field>
          <Full><Field label="Address"><input className={inputClass()} value={form.address} onChange={set("address")} /></Field></Full>
          <Full><Field label="Notes"><textarea className={inputClass()} value={form.notes} onChange={set("notes")} /></Field></Full>
          {tailor && (
            <>
              <Field label="Status" hint="Inactive tailors keep their history but can't get new work.">
                <select className={inputClass()} value={form.status} onChange={set("status")}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </Field>
              <Field label="Reason for change"><input className={inputClass()} value={form.reason} onChange={set("reason")} /></Field>
            </>
          )}
          {hasDups && (
            <Full>
              <Alert>
                Possible existing tailor{dups.length > 1 ? "s" : ""}:
                <ul>{dups.map((d) => <li key={d._id}>{d.code} · {d.name} · {d.phone}</li>)}</ul>
                {!tailor && <Checkbox checked={confirmDup} onChange={setConfirmDup}>This is a different tailor</Checkbox>}
              </Alert>
            </Full>
          )}
          {error && <Full><Alert tone="bad">{error}</Alert></Full>}
          {!tailor && <Full><p className={mutedClass}>A code (TLR-0001…) is generated on save. Tailors don&apos;t need a login.</p></Full>}
        </FormGrid>
      </form>
    </Dialog>
  );
}
