"use client";

import { useMutation, useQuery } from "convex/react";
import { useDeferredValue, useState, type FormEvent } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import {
  Alert, Badge, Button, Checkbox, DataTable, Dialog, Field, FormGrid, Full, PageHeader, Toolbar, inputClass,
} from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import { api } from "../../../../convex/_generated/api";
import type { Doc } from "../../../../convex/_generated/dataModel";

type Article = Doc<"articles">;

export function ArticlesView() {
  const { args, isAdmin } = useScope();
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(false);
  const term = useDeferredValue(search);
  const rows = useQuery(api.articles.list, { ...args, search: term || undefined, includeInactive: showInactive });
  const [editing, setEditing] = useState<Article | "new" | null>(null);

  return (
    <>
      <PageHeader
        title="Articles"
        description="Shared fabric catalog. Each colour or design that is stocked separately needs its own code."
        actions={<Button onClick={() => setEditing("new")}>Add article</Button>}
      />
      <Toolbar>
        <input className={inputClass()} placeholder="Search code, name, type, colour…" value={search} onChange={(e) => setSearch(e.target.value)} />
        {isAdmin && <Checkbox checked={showInactive} onChange={setShowInactive}>Show inactive</Checkbox>}
      </Toolbar>
      <DataTable
        rows={rows}
        rowKey={(r) => r._id}
        empty={term ? "No articles match your search." : "No articles yet. Add the first one."}
        columns={[
          { key: "code", header: "Code", render: (r) => <span className="num">{r.code}</span> },
          { key: "name", header: "Name", render: (r) => r.name },
          { key: "type", header: "Fabric type", render: (r) => r.fabricType ?? "—" },
          { key: "color", header: "Colour", render: (r) => r.color ?? "—" },
          { key: "design", header: "Design", render: (r) => r.design ?? "—" },
          { key: "status", header: "Status", render: (r) => <Badge tone={r.status === "active" ? "success" : "neutral"}>{r.status}</Badge> },
          ...(isAdmin
            ? [{ key: "edit", header: "", align: "right" as const, render: (r: Article) => <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>Edit</Button> }]
            : []),
        ]}
      />
      {editing && <ArticleDialog article={editing === "new" ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function ArticleDialog({ article, onClose, onSaved }: { article: Article | null; onClose: () => void; onSaved?: (id: Article["_id"]) => void }) {
  const { args } = useScope();
  const create = useMutation(api.articles.create);
  const update = useMutation(api.articles.update);
  const [form, setForm] = useState({
    code: article?.code ?? "",
    name: article?.name ?? "",
    fabricType: article?.fabricType ?? "",
    color: article?.color ?? "",
    design: article?.design ?? "",
    description: article?.description ?? "",
    status: article?.status ?? ("active" as const),
    reason: "",
  });
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [k]: e.target.value });
    setDirty(true);
  };

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const fields = { name: form.name, fabricType: form.fabricType, color: form.color, design: form.design, description: form.description };
    try {
      if (article) await update({ ...args, id: article._id, ...fields, status: form.status, reason: form.reason });
      else {
        // Not onSaved?.(await create(…)): optional call skips its arguments, so create would never run.
        const { id } = await create({ ...args, code: form.code, ...fields });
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
      title={article ? `Edit ${article.code}` : "Add article"}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="article-form" disabled={busy || !form.name.trim() || !form.code.trim()}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </>
      }
    >
      <form id="article-form" onSubmit={submit} data-dirty={dirty}>
        <FormGrid>
          <Field label="Article code *" hint={article ? "Codes can't change (used in imports)." : "e.g. HF-001"}>
            <input className={inputClass()} value={form.code} onChange={set("code")} disabled={!!article} required autoFocus={!article} style={{ textTransform: "uppercase" }} />
          </Field>
          <Field label="Article name *">
            <input className={inputClass()} value={form.name} onChange={set("name")} required autoFocus={!!article} />
          </Field>
          <Field label="Fabric type"><input className={inputClass()} value={form.fabricType} onChange={set("fabricType")} placeholder="Lawn, Chiffon…" /></Field>
          <Field label="Colour"><input className={inputClass()} value={form.color} onChange={set("color")} /></Field>
          <Full>
            <Field label="Design / variant"><input className={inputClass()} value={form.design} onChange={set("design")} /></Field>
          </Full>
          <Full>
            <Field label="Description"><textarea className={inputClass()} value={form.description} onChange={set("description")} /></Field>
          </Full>
          {article && (
            <>
              <Field label="Status">
                <select className={inputClass()} value={form.status} onChange={set("status")}>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                </select>
              </Field>
              <Field label="Reason for change"><input className={inputClass()} value={form.reason} onChange={set("reason")} /></Field>
            </>
          )}
          {error && <Full><Alert tone="bad">{error}</Alert></Full>}
        </FormGrid>
      </form>
    </Dialog>
  );
}
