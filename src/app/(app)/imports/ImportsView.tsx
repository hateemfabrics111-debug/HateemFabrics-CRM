"use client";

import { useConvex, useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRef, useState } from "react";
import { useScope } from "@/components/auth/ScopeProvider";
import { Alert, Badge, Button, Card, Checkbox, DataTable, PageHeader, Section, Stats, Toolbar, inputClass, mutedClass } from "@/components/ui";
import { errorMessage } from "@/lib/errors";
import type { ImportKind, ImportRow } from "@/lib/excel";
import { formatMeters, formatPkr } from "@/lib/format";
import { useIdempotencyKey } from "@/lib/forms";
import { api } from "../../../../convex/_generated/api";

type Preview = FunctionReturnType<typeof api.imports.preview>;
type Loaded = { fileName: string; fileHash: string; rows: ImportRow[]; preview: Preview };

export function ImportsView() {
  const { args, canWrite, isAdmin } = useScope();
  const convex = useConvex();
  const history = useQuery(api.imports.list, args);
  const codes = useQuery(api.imports.codes, args);
  const commit = useMutation(api.imports.commit);
  const [key, renewKey] = useIdempotencyKey();
  const [kind, setKind] = useState<ImportKind>("purchases");
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  const reset = () => { setLoaded(null); setAllowDuplicate(false); setError(""); if (fileRef.current) fileRef.current.value = ""; };

  async function template() {
    if (!codes) return;
    const x = await import("@/lib/excel");
    x.downloadTemplate(kind, codes);
  }

  async function pick(file: File | undefined) {
    if (!file) return;
    setError(""); setDone(""); setLoaded(null); setBusy("Checking file…");
    try {
      const x = await import("@/lib/excel");
      const { rows, fileHash } = await x.readImportFile(file, kind);
      const preview = await convex.query(api.imports.preview, { ...args, kind, fileHash, rows });
      setLoaded({ fileName: file.name, fileHash, rows, preview });
    } catch (e) {
      setError(e instanceof Error && !("data" in e) ? e.message : errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  async function run() {
    if (!loaded) return;
    setBusy("Importing…"); setError("");
    try {
      const res = await commit({ ...args, kind, idempotencyKey: key, fileName: loaded.fileName, fileHash: loaded.fileHash, rows: loaded.rows, allowDuplicate });
      setDone(`${res.code}: ${res.recordCount} ${kind === "sales" ? "sale(s)" : "purchase(s)"} created from ${loaded.fileName}.`);
      renewKey();
      reset();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy("");
    }
  }

  const p = loaded?.preview;
  const blocked = !p || p.issueCount > 0 || (!!p.duplicateOf && !allowDuplicate);

  return (
    <>
      <PageHeader title="Excel import" description="Bulk-load purchases or sales. The whole file is checked first; if any row has a problem, nothing is imported." />
      {canWrite ? (
        <Card>
          <div data-dirty={!!loaded}>
            <Toolbar>
              <select className={inputClass()} style={{ width: 190 }} value={kind} onChange={(e) => { setKind(e.target.value as ImportKind); reset(); }} aria-label="Import type">
                <option value="purchases">Purchases (stock in)</option>
                <option value="sales">Sales</option>
                {isAdmin && <option value="opening">Opening stock (go-live)</option>}
              </select>
              <Button variant="secondary" onClick={template} disabled={!codes}>Download template</Button>
              <input ref={fileRef} type="file" accept=".xlsx,.csv" hidden onChange={(e) => pick(e.target.files?.[0])} />
              <Button onClick={() => fileRef.current?.click()} disabled={!!busy}>Choose file…</Button>
              {busy && <span className={mutedClass}>{busy}</span>}
            </Toolbar>
            <p className={mutedClass}>
              {kind === "opening"
                ? "Stock on the shelf at go-live, one row per roll with supplier and cost. Saved as opening stock: it appears in stock but not in purchase reports. Import once per outlet."
                : kind === "purchases"
                ? "Rows with the same date, supplier and invoice become one purchase. Supplier and article codes must already exist."
                : "Rows with the same date and reference become one sale. Meters come from regular rolls, oldest first."}
              {" "}Max 1,500 rows, 5 MB, no formulas or macros.
            </p>
            {error && <div style={{ marginTop: 12 }}><Alert tone="bad">{error}</Alert></div>}
            {done && <div style={{ marginTop: 12 }}><Alert tone="info">{done}</Alert></div>}
          </div>
        </Card>
      ) : (
        <Alert tone="info">Pick an outlet in the header to import. All Outlets is read-only.</Alert>
      )}

      {loaded && p && (
        <Section title={`Preview: ${loaded.fileName}`} actions={
          <div style={{ display: "flex", gap: 8 }}>
            <Button variant="secondary" onClick={reset}>Discard</Button>
            <Button onClick={run} disabled={blocked || !!busy}>{busy || `Import ${p.recordCount} ${kind === "sales" ? "sale(s)" : kind === "opening" ? "opening batch(es)" : "purchase(s)"}`}</Button>
          </div>
        }>
          <Stats items={[
            { label: "Rows", value: p.rowCount },
            { label: "Problems", value: p.issueCount ? <span style={{ color: "var(--hf-madder)" }}>{p.issueCount}</span> : "0" },
            { label: kind === "sales" ? "Sales" : "Records", value: p.recordCount },
            { label: "Meters", value: `${formatMeters(p.totalMm)} m`, hint: formatPkr(p.totalPaisa) },
          ]} />
          {p.duplicateOf && (
            <div style={{ marginBottom: 12 }}>
              <Alert tone="warn">
                This exact file was already imported as <b>{p.duplicateOf.code}</b> on {new Date(p.duplicateOf.at).toLocaleString("en-GB", { timeZone: "Asia/Karachi" })}.{" "}
                <Checkbox checked={allowDuplicate} onChange={setAllowDuplicate}>Import it again anyway</Checkbox>
              </Alert>
            </div>
          )}
          {p.issueCount > 0 ? (
            <>
              <Alert tone="bad">Fix these rows in the file and choose it again. Nothing has been imported.{p.issueCount > p.issues.length && ` Showing the first ${p.issues.length} of ${p.issueCount}.`}</Alert>
              <div style={{ marginTop: 12 }}>
                <DataTable rows={p.issues} rowKey={(i) => `${i.row}-${i.message}`} columns={[
                  { key: "r", header: "Row", render: (i) => <span className="num">{i.row}</span> },
                  { key: "m", header: "Problem", render: (i) => i.message },
                ]} />
              </div>
            </>
          ) : (
            <DataTable rows={p.records} rowKey={(r) => r.label} columns={[
              { key: "l", header: kind === "sales" ? "Sale (date · reference)" : "Purchase (date · supplier · invoice)", render: (r) => r.label },
              { key: "n", header: "Lines", align: "right", render: (r) => r.lines },
              { key: "m", header: "Meters", align: "right", render: (r) => formatMeters(r.mm) },
              { key: "a", header: "Amount", align: "right", render: (r) => formatPkr(r.paisa) },
            ]} footer={p.recordCount > p.records.length ? { l: <span className={mutedClass}>…and {p.recordCount - p.records.length} more</span> } : undefined} />
          )}
        </Section>
      )}

      <Section title="Import history">
        <DataTable rows={history} rowKey={(b) => b._id} empty="No imports yet." columns={[
          { key: "c", header: "Import", render: (b) => <span className="num">{b.code}</span> },
          { key: "d", header: "When", render: (b) => new Date(b._creationTime).toLocaleString("en-GB", { timeZone: "Asia/Karachi", dateStyle: "medium", timeStyle: "short" }) },
          { key: "k", header: "Type", render: (b) => <Badge tone={b.kind === "sales" ? "info" : b.kind === "opening" ? "gold" : "neutral"}>{{ sales: "Sales", purchases: "Purchases", opening: "Opening stock" }[b.kind]}</Badge> },
          { key: "f", header: "File", render: (b) => b.fileName },
          { key: "o", header: "Outlet", render: (b) => b.outlet },
          { key: "r", header: "Rows", align: "right", render: (b) => b.rowCount },
          { key: "m", header: "Meters", align: "right", render: (b) => formatMeters(b.totalMm) },
          { key: "a", header: "Amount", align: "right", render: (b) => formatPkr(b.totalPaisa) },
          { key: "x", header: "Created", render: (b) => <span className={mutedClass} title={b.recordCodes.join(", ")}>{b.recordCodes[0]}{b.recordCodes.length > 1 && ` … ${b.recordCodes.at(-1)}`}</span> },
          { key: "u", header: "By", render: (b) => b.by },
        ]} />
      </Section>
    </>
  );
}
