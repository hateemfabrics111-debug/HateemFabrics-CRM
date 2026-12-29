@AGENTS.md

# Hateem Fabrics CRM

Multi-outlet fabric inventory (purchases, rolls, sales, cut pieces, transfers, Excel import, PDF reports) + stitching orders with tailors (SRS v1.1). Plan: `docs/PLAN.md` (read only the section you need). Full SRS: client PDF (not in repo).

## Stack
Next.js 16.5 App Router (`src/app`, alias `@/*`), React 19, TS strict, `cacheComponents` on. Backend = Convex (`convex/`). Run: `npx convex dev` + `npm run dev`. Checks: `npm run lint`, `npm run typecheck`, `npm test` (Vitest; Convex tests use `// @vitest-environment edge-runtime` + `convex-test`), `npm run build`. Commit `convex/_generated`.

## Auth
Per-person 6-digit PINs in Convex env `AUTH_PINS` (JSON, format in `convex/lib/pins.ts`); never in `.env.local`/`NEXT_PUBLIC_*`. Login = `api.auth.login` action → session token in localStorage. Protected functions take `...sessionArgs` and call `requireUser`/`requireAdmin` (`convex/lib/session.ts`); client gets the token via `useToken()`. Removing a person from `AUTH_PINS` revokes them at once.

## Hard rules
- **Money = integer paisa, meters = integer mm.** Never floats for balances. Format only in UI (`src/lib/format.ts`).
- Every outlet-scoped Convex function takes `...scopeArgs` and calls `requireScope(ctx, token, outletId, "read"|"write")` (`convex/lib/scope.ts`) first. Operators are pinned to their outlet server-side; admin `outletId: null` = All Outlets, read-only. Client: `const { args, canWrite } = useScope()` and spread `args`.
- Shared masters (suppliers/articles): any user creates, admin edits. Log changes with `audit()` (`convex/lib/audit.ts`). Sequential codes via `nextCode()`.
- Stock changes only inside mutations that also append `stockMovements` + update the lot/piece balance in the same mutation. Reject negative balances.
- Posted records are immutable: corrections = reversal + replacement, with an `auditLogs` entry (actor, outlet, reason).
- Posting mutations take an `idempotencyKey` (client: `useIdempotencyKey()` in `src/lib/forms.ts`). Ledger helpers (`prorate`, `addMovement`, `assertMm/Paisa/BusinessDate`, `todayKarachi`) live in `convex/lib/ledger.ts`. Entry pages wrap in `<WriteGuard>`; admin reversals use `<ReverseDialog>`.
- Business dates = `"YYYY-MM-DD"` Asia/Karachi; timestamps = UTC ms. Backdating allowed; future dates rejected.
- Stitching (PLAN §6, §10): never moves stock; garments picked from `garments` master (no fabric/sale link, notes or return target); customer charge and tailor fee separate; payments are a ledger, no overpayment; cancel settles refund/tailor pay by agreement (PLAN §10). Backend: `convex/stitching.ts` (status transitions server-enforced), `convex/tailors.ts`, `convex/garments.ts`. Printing: `<PrintOnce>` (`src/components/shell/Print.tsx`) renders into `#print-root`.
- Transfers (`convex/transfers.ts`, PLAN §7): stock leaves on dispatch, arrives as a child lot on receipt; leftovers resolved by either outlet's staff (return/write-off). Roll/piece picker: `@/components/stock/SourceSelect`.
- Import/reports (PLAN §8): `convex/imports.ts` (preview → all-or-nothing commit, reuses `postPurchase`/`postSale`), `convex/reports.ts`. Big libs load lazily: `await import("@/lib/excel")`, `await import("@/lib/pdf")`. Reports = `ReportSpec` (screen + PDF).
- Out of scope: customer master/loyalty, general invoicing, supplier payables, tax, e-commerce. Only basic customer details on stitching orders.

## UI
App pages live in `src/app/(app)/<route>/page.tsx` (shell = Sidebar + Header). Nav config: `src/lib/nav.ts`. UI kit: `@/components/ui` (Button, Card, PageHeader, DataTable [rows undefined = loading], Field + inputClass, Badge, Dialog, EmptyState). Reuse it; don't add a UI library. Also Toolbar, FormGrid/Full, Alert, Checkbox. Show errors with `errorMessage()` (`src/lib/errors.ts`). Put `data-dirty` on forms (outlet switch warns). Pages under `(app)` are server files exporting `instant = false` that render a client `*View.tsx`.

## Tests
`convex/release.test.ts` fails if a new public function skips the session check: guard it or add it to the allowlist with a reason. Ops: `docs/RELEASE.md`.
Convex tests use `setup()` from `tests/convexSetup.ts` (seeds outlets A/B, tokens for admin/a/b). Keep test helpers outside `convex/` (Convex would deploy them).
Theme tokens in `src/app/globals.css` (`--hf-*`). Use the tokens, not hard-coded colors. Modern neutral look: white sidebar, sans-serif (Geist) everywhere, teal only as accent; no textures/serif. Always show the current outlet in the header.

## Token economy
Keep answers short. Don't re-read large files or the SRS. Edit narrowly. Skip summaries of unchanged code.
