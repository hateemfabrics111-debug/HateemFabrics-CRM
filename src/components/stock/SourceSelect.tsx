"use client";

import { useQuery } from "convex/react";
import { useScope } from "@/components/auth/ScopeProvider";
import { inputClass } from "@/components/ui";
import { formatMeters } from "@/lib/format";
import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

/** Picks a roll ("lot:<id>") or cut piece ("piece:<id>") of one article in the selected outlet. */
export function SourceSelect({ articleId, value, onChange }: { articleId: Id<"articles">; value: string; onChange: (source: string, mm: number) => void }) {
  const { args } = useScope();
  const src = useQuery(api.stock.sources, articleId ? { ...args, articleId } : "skip");
  const options = [
    ...(src?.lots ?? []).map((l) => ({ v: `lot:${l._id}`, mm: l.remainingMm, label: `${l.code} · ${l.supplierName} · ${formatMeters(l.remainingMm)} m` })),
    ...(src?.pieces ?? []).map((p) => ({ v: `piece:${p._id}`, mm: p.remainingMm, label: `Cut ${p.code} (from ${p.lotCode}) · ${p.supplierName} · ${formatMeters(p.remainingMm)} m` })),
  ];
  return (
    <select
      className={inputClass()}
      value={value}
      disabled={!articleId}
      onChange={(e) => { const o = options.find((x) => x.v === e.target.value); if (o) onChange(o.v, o.mm); }}
      required
    >
      <option value="">{articleId ? "Select source…" : "Pick article first"}</option>
      {options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}
    </select>
  );
}
