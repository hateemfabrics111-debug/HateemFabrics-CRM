"use client";

import { useMutation, useQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Toolbar, inputClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";
import type { Doc, Id } from "../../../../convex/_generated/dataModel";

type Garment = Doc<"garments">;

export function GarmentsView() {
  const { args, isAdmin } = useScope();
  const [showInactive, setShowInactive] = useState(false);
  const rows = useQuery(api.garments.list, { ...args, includeInactive: showInactive });
  const [editing, setEditing] = useState<Garment | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Garments"
        description="Garment types for stitching orders (Kurta, Shalwar kameez…). Shared by all outlets."
        actions={<Button onClick={() => setEditing("new")}>Add garment</Button>}
      />
      {isAdmin && <Toolbar><Checkbox checked={showInactive} onChange={setShowInactive}>Show inactive</Checkbox></Toolbar>}
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        empty="No garments yet. Add the first one."
        columns={[
          { key: "code", header: "Code", render: (r) => <span className="num">{r.code}</span> },
          { key: "name", header: "Garment", render: (r) => r.name },
          { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge> },
          ...(isAdmin ? [{ key: "edit", header: "", align: "right" as const, render: (r: Garment) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Edit</Button> }] : []),
        ]}
      />
      {editing && <GarmentDialog garment={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function GarmentDialog({ garment, onClose, onSaved }: { garment: Garment | null; onClose: () => void; onSaved?: (id: Id<"garments">) => void }) {
  const { args } = useScope();
  const create = useMutation(api.garments.create);
  const update = useMutation(api.garments.update);
  const [name, setName] = useState(garment?.name ?? "");
  const [status, setStatus] = useState(garment?.status ?? ("active" as const));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (garment) await update({ ...args, id: garment._id, name, status });
      else {
        const { id } = await create({ ...args, name });
        onSaved?.(id);
      }
      onClose();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={garment ? `Edit ${garment.code}` : "Add garment"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="garment-form" disabled={busy || !name.trim()}>{busy ? "Saving…" : "Save"}</Button>
        </>
      }
    >
      <form id="garment-form" onSubmit={submit} data-dirty={name !== (garment?.name ?? "")}>
        <FormGrid>
          <Full><Field label="Garment name *"><input className={inputClass()} value={name} onChange={(e) => setName(e.target.value)} placeholder="Shalwar kameez" autoFocus maxLength={60} /></Field></Full>
          {garment && (
            <Field label="Status">
              <select className={inputClass()} value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
                <option value="active">Active</option>
                <option value="inactive">Inactive (hidden from new orders)</option>
              </select>
            </Field>
          )}
          {error && <Full><Alert tone="bad">{error}</Alert></Full>}
        </FormGrid>
      </form>
    </Dialog>
  );
}
