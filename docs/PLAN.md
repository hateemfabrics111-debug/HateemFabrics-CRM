# Hateem Fabrics CRM — Development Plan

Source: SRS v1.0 (14 Dec 2026). Stack decision: **Next.js 16 + Convex** (replaces the SRS's suggested Node API + PostgreSQL).

## 1. Requirement review

**Solid:** clear outlet scoping, roll/lot traceability, append-only ledger, atomic posting, acceptance scenarios with numbers.

**Gaps / risks to settle before build**
| # | Issue | Proposed resolution |
|---|---|---|
| 1 | "CRM" name, but customer CRM is out of scope | Treat as inventory/ERP. Removed the placeholder `customers` table. |
| 2 | Decimal precision (3dp m, 2dp PKR) — Convex has no DECIMAL | Store **meters as integer mm** and **PKR as integer paisa**. Never use floats for balances. |
| 3 | Unit-cost drift on partial sales | Each lot keeps `remainingCostPaisa`; COGS = round(remainingCost × soldMm / remainingMm); the last sale takes the whole remainder. Worked example: 20,000 − 18,800 = 1,200 ✔ |
| 4 | Row locking / no overselling | Convex mutations are serializable (OCC), so the lot balance check and write happen in one mutation. |
| 5 | 5,000-row import "atomic" vs Convex mutation write limits | Validate in an action. Commit in **one mutation if ≤ ~1,500 rows**. Otherwise use a staged batch (`status: committing`) with an all-or-nothing visibility flag. Confirm real volumes with the client. |
| 6 | Admin MFA, password reset | **Decided:** per-person 6-digit PINs in Convex env `AUTH_PINS`; 12 h sessions; lockout after 5 failures per device / 30 overall per 15 min. No MFA. Adding/removing people or resetting a PIN = edit the env var (no code change). |
| 7 | Backups / restore tests | Convex Pro scheduled backups + `npx convex export` cron; restore drill in Phase 5. |
| 8 | Business dates | Store `businessDate` as `"YYYY-MM-DD"` (Asia/Karachi); timestamps in UTC ms. |
| 9 | Opening balances | `purchaseType: "opening"` excluded from purchase reports. |
| 10 | Reserved meters mentioned but undefined | Out of v1 unless client defines reservations. |
| 11 | Discrepancy/return flow | Admin resolution: `returnToSource` or `writeOff` (with reason) — confirm policy. |

**Client confirmations (SRS §10):** outlet names, PKR, roll tracking, shared catalog, transfer discrepancy policy, cut-piece threshold, backdated-entry policy, import volumes.

## 2. Architecture

- **UI:** Next.js App Router, client components for live Convex data; `cacheComponents` stays on (Convex data is client-side, so the static shell is fine).
- **Backend:** Convex queries/mutations/actions. Every function starts with `requireScope(ctx, outletId, "read"|"write")`, which loads the user from auth, checks role + `userOutlets`, and rejects writes in View-All mode. **Never trust a client outletId without this check.**
- **Ledger:** `stockMovements` is append-only. `stockLots.remainingMm` / `cutPieces.remainingMm` are materialized in the **same mutation**. A nightly cron reconciles them against the ledger.
- **IDs:** human codes via a `counters` table (`SUP-0001`, `HF-…` user-entered, `R-1001`, `PUR-`, `SAL-`, `TRF-`, `CP-`), incremented inside the posting mutation.
- **Idempotency:** `idempotencyKey` (client UUID) unique index on purchases/sales/transfer actions/imports.
- **Excel:** SheetJS in a Convex action (file in Convex storage, SHA-256 hash, 5 MB / 5,000 rows, reject formulas/macros).
- **PDF:** `@react-pdf/renderer` in a Next route handler, using `ConvexHttpClient` with the user's token (same scoped queries as the screens).

## 3. Data model (Convex tables)

`outlets` · `users` (+authTables) · `userOutlets` · `suppliers` · `articles` · `purchases` / `purchaseLines` · `stockLots` (outlet, article, supplier, purchaseLine, parentLotId, receivedMm, remainingMm, remainingCostPaisa, unitCostMicro, status) · `cutPieces` (same cost fields + sourceLotId) · `sales` / `saleLines` (sourceKind lot|piece, mm, amountPaisa, cogsPaisa) · `transfers` / `transferLines` (dispatchedMm, receivedMm, destLotId, status) · `stockMovements` (location = outlet or transit, signed mm, signed cost, type, businessDate, sourceId, actorId) · `importBatches` · `auditLogs` · `counters` · `settings`.

Indexes: `by_outlet_date`, `by_outlet_article`, `by_code`, `by_idempotency`, `by_lot`.

## 4. Phases (each ends with its acceptance tests)

| Phase | Deliverables | Done when |
|---|---|---|
| **0. Setup** ✅ | Convex project, theme, app shell + nav, shared UI kit (Table, Form, Dialog, Money/Meters formatters), Vitest + `convex-test` | Shell renders, CI lint/test green |
| **1. Foundation** ✅ | Auth, roles, outlets CRUD, user↔outlet, outlet switcher + View All, `requireScope`, suppliers (dup check), articles, audit log | SRS scenario 1 passes |
| **2. Inventory** | Purchases (multi-line, atomic), lots + ledger, stock screen, sales (lot/piece, COGS), cut-piece conversion, reversals (admin) | Scenario 2 (50/47/3, sell 4 fails), concurrent-sale test |
| **3. Multi-outlet** | Transfers draft→dispatch→receive/partial→discrepancy resolution, child lots, transit location, consolidated queries | Scenario 3 |
| **4. Bulk & reports** | Templates download, upload→validate→preview→commit, import history; dashboard; sales/purchase/stock PDFs | Scenarios 4 & 5 |
| **5. Release** | Permission + concurrency test suite, backup/restore drill, opening-stock import, UAT, prod deploy (Vercel + Convex prod), training | Client sign-off |

## 5. Routes

`/login` · `/dashboard` · `/suppliers` · `/articles` · `/purchases` (+`/new`, `/[id]`) · `/stock` · `/sales` (+`/new`) · `/transfers` (+`/[id]`) · `/cut-pieces` · `/reports` · `/imports` · `/settings` (admin: outlets, users)
