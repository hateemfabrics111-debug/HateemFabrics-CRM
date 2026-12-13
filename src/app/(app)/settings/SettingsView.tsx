"use client";

import { useMutation, useQuery } from "convex/react";
import { useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Badge, Button, Card, DataTable, Dialog, EmptyState, Field, FormGrid, Full, PageHeader, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";

type Outlet = Doc<"outlets">;

export function SettingsView() {
  const { isAdmin, outlets, args } = useScope();
  const people = useQuery(api.users.list, isAdmin ? { token: args.token } : "skip");
  const [editing, setEditing] = useState<Outlet | "new" | null>(null);

  if (!isAdmin) {
    return <Card><EmptyState title="Admins only">Ask the administrator for changes to outlets or users.</EmptyState></Card>;
  }

  return (
    <>
      <PageHeader title="Settings" description="Outlets and people with access." />
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", margin: "0 0 12px" }}>
        <h2 style={{ fontSize: 16 }}>Outlets</h2>
        <Button variant="secondary" size="sm" onClick={() => setEditing("new")}>Add outlet</Button>
      </div>
      <DataTable
        rows={outlets}
        rowKey={(r) => r._id}
        columns={[
          { key: "code", header: "Code", render: (r) => <span className="num">{r.code}</span> },
          { key: "name", header: "Name", render: (r) => r.name },
          { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge> },
          { key: "edit", header: "", align: "right", render: (r) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Edit</Button> },
        ]}
      />

      <h2 style={{ fontSize: 16, margin: "32px 0 4px" }}>People</h2>
      <p className={mutedClass} style={{ marginBottom: 10 }}>
        PINs are managed in the Convex environment variable <code>AUTH_PINS</code>. An operator&apos;s outlet code must match an outlet above.
      </p>
      <DataTable
        rows={people}
        rowKey={(r) => r.id}
        empty="No people configured."
        columns={[
          { key: "name", header: "Name", render: (r) => r.name },
          { key: "role", header: "Role", render: (r) => <Badge tone={r.role === "admin" ? "brand" : "neutral"}>{r.role}</Badge> },
          {
            key: "outlet", header: "Outlet", render: (r) => {
              if (!r.outletCode) return "All";
              const o = outlets.find((x) => x.code === r.outletCode);
              return o ? `${o.name} (${o.code})` : <Badge tone="bad">{r.outletCode} missing</Badge>;
            },
          },
          { key: "login", header: "Last sign-in", render: (r) => (r.lastLoginAt ? new Date(r.lastLoginAt).toLocaleString("en-GB", { timeZone: "Asia/Karachi" }) : "Never") },
        ]}
      />
      {editing && <OutletDialog outlet={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function OutletDialog({ outlet, onClose }: { outlet: Outlet | null; onClose: () => void }) {
  const { args } = useScope();
  const create = useMutation(api.outlets.create);
  const update = useMutation(api.outlets.update);
  const [code, setCode] = useState(outlet?.code ?? "");
  const [name, setName] = useState(outlet?.name ?? "");
  const [status, setStatus] = useState<Outlet["status"]>(outlet?.status ?? "active");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (outlet && status === "inactive" && outlet.status === "active" &&
      !confirm(`Deactivate ${outlet.name}? Its operators will lose access. History is kept.`)) return;
    setBusy(true);
    setError("");
    try {
      if (outlet) await update({ token: args.token, id: outlet._id, name, status });
      else await create({ token: args.token, code, name });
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
      title={outlet ? `Edit ${outlet.name}` : "Add outlet"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="outlet-form" disabled={busy || !name.trim() || !code.trim()}>{busy ? "Saving…" : "Save"}</Button>
        </>
      }
    >
      <form id="outlet-form" onSubmit={submit}>
        <FormGrid>
          <Field label="Code *" hint={outlet ? "Codes can't change." : "Short, e.g. C. Used in AUTH_PINS."}>
            <input className={inputClass()} value={code} onChange={(e) => setCode(e.target.value)} disabled={!!outlet} style={{ textTransform: "uppercase" }} autoFocus={!outlet} />
          </Field>
          <Field label="Name *"><input className={inputClass()} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          {outlet && (
            <Field label="Status">
              <select className={inputClass()} value={status} onChange={(e) => setStatus(e.target.value as Outlet["status"])}>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
            </Field>
          )}
          {error && <Full><Alert tone="bad">{error}</Alert></Full>}
        </FormGrid>
      </form>
    </Dialog>
  );
}
