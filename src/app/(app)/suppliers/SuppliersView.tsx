"use client";

import { useMutation, useQuery } from "convex/react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import {
  Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Toolbar, inputClass, mutedClass,
} from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";

type Supplier = Doc<"suppliers">;

export function SuppliersView() {
  const { args, isAdmin } = useScope();
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const term = useDeferredValue(search);
  const rows = useQuery(api.suppliers.list, { ...args, search: term || undefined, includeInactive: showInactive });
  const [editing, setEditing] = useState<Supplier | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Suppliers"
        description="Shared by all outlets. A supplier added here is available everywhere immediately."
        actions={<Button onClick={() => setEditing("new")}>Add supplier</Button>}
      />
      <Toolbar>
        <input className={inputClass()} placeholder="Search name or code…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {isAdmin && <Checkbox checked={showInactive} onChange={setShowInactive}>Show inactive</Checkbox>}
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        empty={term ? "No suppliers match your search." : "No suppliers yet. Add the first one."}
        columns={[
          { key: "code", header: "Code", render: (r) => <span className="num">{r.code}</span> },
          { key: "name", header: "Name", render: (r) => r.name },
          { key: "phone", header: "Phone", render: (r) => r.phone ?? "—" },
          { key: "contact", header: "Contact", render: (r) => r.contactPerson ?? "—" },
          { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge> },
          ...(isAdmin
            ? [{ key: "edit", header: "", align: "right" as const, render: (r: Supplier) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Edit</Button> }]
            : []),
        ]}
      />
      {editing && <SupplierDialog supplier={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function SupplierDialog({ supplier, onClose, onSaved }: { supplier: Supplier | null; onClose: () => void; onSaved?: (id: Supplier["_id"]) => void }) {
  const { args } = useScope();
  const create = useMutation(api.suppliers.create);
  const update = useMutation(api.suppliers.update);
  const [form, setForm] = useState({
    name: supplier?.name ?? "",
    phone: supplier?.phone ?? "",
    contactPerson: supplier?.contactPerson ?? "",
    address: supplier?.address ?? "",
    status: supplier?.status ?? ("active" as const),
    reason: "",
  });
  const [dirty, setDirty] = useState(false);
  const [confirmDup, setConfirmDup] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const nameForCheck = useDeferredValue(form.name.trim());
  const phoneForCheck = useDeferredValue(form.phone);
  const dups = useQuery(
    api.suppliers.findDuplicates,
    nameForCheck.length >= 3 ? { ...args, name: nameForCheck, phone: phoneForCheck || undefined, excludeId: supplier?._id } : "skip",
  );
  const hasDups = !!dups?.length;

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
    setDirty(true);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const fields = { name: form.name, phone: form.phone, contactPerson: form.contactPerson, address: form.address };
    try {
      if (supplier) await update({ ...args, id: supplier._id, ...fields, status: form.status, reason: form.reason });
      else {
        // Not onSaved?.(await create(…)): optional call skips its arguments, so create would never run.
        const { id } = await create({ ...args, ...fields, confirmDuplicate: confirmDup });
        onSaved?.(id);
      }
      onClose();
    } catch (err) {
      const msg = errorMessage(err);
      setError(msg === "POSSIBLE_DUPLICATE" ? "Possible duplicate: confirm below that this is a different supplier." : msg);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={supplier ? `Edit ${supplier.code}` : "Add supplier"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="supplier-form" disabled={busy || !form.name.trim() || (!supplier && hasDups && !confirmDup)}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="supplier-form" onSubmit={submit} data-dirty={dirty}>
        <FormGrid>
          <Full>
            <Field label="Supplier name *">
              <input className={inputClass()} value={form.name} onChange={set("name")} required autoFocus />
            </Field>
          </Full>
          <Field label="Phone"><input className={inputClass()} value={form.phone} onChange={set("phone")} inputMode="tel" /></Field>
          <Field label="Contact person"><input className={inputClass()} value={form.contactPerson} onChange={set("contactPerson")} /></Field>
          <Full>
            <Field label="Address"><textarea className={inputClass()} value={form.address} onChange={set("address")} /></Field>
          </Full>
          {supplier && (
            <>
              <Field label="Status" hint="Inactive suppliers stay on history but can't be used for new purchases.">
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
                Possible existing supplier{dups.length > 1 ? "s" : ""}:
                <ul>{dups.map((d) => <li key={d._id}>{d.code} · {d.name}{d.phone ? ` · ${d.phone}` : ""}</li>)}</ul>
                {!supplier && <Checkbox checked={confirmDup} onChange={setConfirmDup}>This is a different supplier</Checkbox>}
              </Alert>
            </Full>
          )}
          {error && <Full><Alert tone="bad">{error}</Alert></Full>}
          {!supplier && <Full><p className={mutedClass}>A code (SUP-0001…) is generated on save.</p></Full>}
        </FormGrid>
      </form>
    </Dialog>
  );
}
