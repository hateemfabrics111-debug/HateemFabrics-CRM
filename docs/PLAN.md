# Hateem Fabrics CRM — Development Plan

Source: SRS v1.1 (15 Dec 2026; adds stitching Modules 11–13, see §6). Stack decision: **Next.js 16 + Convex** (replaces the SRS's suggested Node API + PostgreSQL).

## 1. Requirement review

**Solid:** clear outlet scoping, roll/lot traceability, append-only ledger, atomic posting, acceptance scenarios with numbers.

**Gaps / risks to settle before build**
| # | Issue | Proposed resolution |
|---|---|---|
| 1 | v1.1 brings in basic customer details (stitching only) | No customer master: store a **customer snapshot** (name, phone) on each stitching order; autofill from past orders by phone. Loyalty/CRM still out. |
| 2 | Decimal precision (3dp m, 2dp PKR) — Convex has no DECIMAL | Store **meters as integer mm** and **PKR as integer paisa**. Never use floats for balances. |
| 3 | Unit-cost drift on partial sales | Each lot keeps `remainingCostPaisa`; COGS = round(remainingCost × soldMm / remainingMm); the last sale takes the whole remainder. Worked example: 20,000 − 18,800 = 1,200 ✔ |
| 4 | Row locking / no overselling | Convex mutations are serializable (OCC), so the lot balance check and write happen in one mutation. |
| 5 | 5,000-row import "atomic" vs Convex mutation write limits | Validate in an action. Commit in **one mutation if ≤ ~1,500 rows**. Otherwise use a staged batch (`status: committing`) with an all-or-nothing visibility flag. Confirm real volumes with the client. |
| 6 | Admin MFA, password reset | **Decided:** per-person 6-digit PINs in Convex env `AUTH_PINS`; 12 h sessions; lockout after 5 failures per device / 30 overall per 15 min. No MFA. Adding/removing people or resetting a PIN = edit the env var (no code change). |
| 7 | Backups / restore tests | Convex Pro scheduled backups + `npx convex export` cron; restore drill in Phase 5. |
| 8 | Business dates (backdating allowed, confirmed 15 Dec 2026) | Store `businessDate` as `"YYYY-MM-DD"` (Asia/Karachi); timestamps in UTC ms. |
| 9 | Opening balances | `purchaseType: "opening"` excluded from purchase reports. |
| 10 | Reserved meters mentioned but undefined | Out of v1 unless client defines reservations. |
| 11 | Discrepancy/return flow | Admin resolution: `returnToSource` or `writeOff` (with reason) — confirm policy. |

**Client confirmations (SRS §10, §13):** outlet names, PKR, roll tracking, shared catalog, transfer discrepancy policy, cut-piece threshold, backdated-entry policy, import volumes; stitching: shared tailor directory, payment tracking, garment/measurement templates, rework policy, delivery with unpaid balance (default: allowed with warning), SMS/WhatsApp (default: not in v1).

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
| **2. Inventory** ✅ | Purchases (multi-line, atomic), lots + ledger, stock screen, sales (lot/piece, COGS), cut-piece conversion, reversals (admin) | Scenario 2 (50/47/3, sell 4 fails), concurrent-sale test |
| **2b. Stitching** ✅ | Tailors (shared, dup check, workload), stitching orders (fabric from our sale *or* customer's own), assignment/reassignment, status workflow, custody events, customer + tailor payments, overdue flags, customer slip + tailor work slip | §6 acceptance |
| **3. Multi-outlet** ✅ | Transfers draft→dispatch→receive/partial→discrepancy resolution, child lots, transit location, consolidated queries | Scenario 3 |
| **4. Bulk & reports** ✅ | Templates download, upload→validate→preview→commit, import history; dashboard (incl. stitching KPIs); sales/purchase/stock PDFs + stitching PDFs (order list, delivery schedule, tailor settlement) | Scenarios 4 & 5 |
| **5. Release** ✅ (code) | Permission + concurrency test suite, backup/restore drill, opening-stock import, UAT, prod deploy (Vercel + Convex prod), training | Client sign-off |

## 4a. Phase 2 notes
- Cost of goods = remaining cost × sold mm ÷ remaining mm (half-up, BigInt); the last sale from a roll/piece takes the exact remainder, so no paisa drift.
- Reversals (admin, outlet selected, reason required): sale → meters + cost back on the roll/piece; purchase → only if no roll was sold/cut/moved. Cut conversions can't be reversed yet.
- Backdating: **confirmed allowed** (any past date); future dates rejected.
- Not yet: supplier/article detail-history pages, aggregated-by-article stock view (filter by search instead), paging beyond 300–500 rows.

## 5. Routes

`/login` · `/dashboard` · `/suppliers` · `/articles` · `/purchases` (+`/new`, `/[id]`) · `/stock` · `/sales` (+`/new`) · `/transfers` (+`/[id]`) · `/cut-pieces` · `/tailors` (+`/[id]`) · `/stitching` (+`/new`, `/[id]`, `/[id]/slip`, `/[id]/work-slip`) · `/reports` · `/imports` · `/settings` (admin: outlets, users)

## 6. Stitching module (SRS v1.1 Modules 11–13)

Hateem Fabrics also takes stitching orders. Two cases: (a) the customer **buys fabric from us** and orders stitching; (b) the customer **brings their own fabric**. A registered tailor does the work; the customer charge and tailor fee are tracked separately with delivery date and work status.

**Placement:** spec lists it under Phase 4. Planned as **Phase 2b**, right after sales exist (case (a) links to a sale line). Tailors and case (b) orders only need Phase 1, so they can start earlier if needed.

### Rules
- **No inventory effect from stitching.** Case (a) links to an existing posted sale line at the same outlet (or a sale is created first); stock is deducted once, by the sale. Case (b) records fabric description, meters/pieces and condition only: no article, supplier, sale or stock movement.
- **Allocation limit:** sum of meters allocated to stitching across all orders ≤ meters sold on that sale line (checked in the same mutation). A sale line with allocations can't be reversed without first releasing them.
- **Fabric sale amount stays separate** from stitching charges; never double-count fabric revenue.
- **Money in paisa**, all non-negative. Customer charge and tailor fee are stored on the order; changes need a reason + audit. Tailor fee required before handover.
- **Payments ledger** (`stitchingPayments`): `customer_receipt`, `customer_refund`, `tailor_payout`, `tailor_payout_reversal`, with amount, business date, method (cash/bank/other), reference, actor, `idempotencyKey`.
  - Customer balance = customer charge − (receipts − refunds). Tailor payable = tailor fee − (payouts − reversals). Reject overpayment (balance < 0) unless an admin adjustment with reason.
- **Expected margin** = customer charge − tailor fee (not net profit). Revenue/cost recognised at **Delivered** for reports; cash receipts/payouts reported separately.
- **Overdue** = promised delivery date < today (Asia/Karachi) and status not Delivered/Cancelled. Also flag due today / upcoming.
- **Access:** order outlet's operators + admin only, even though tailors are shared. Customer phone and measurements are never returned to other outlets.

### Status workflow (server-enforced transitions)
`booked → assigned → with_tailor → ready → delivered`; `cancelled` from any state before delivered; `rework`: ready/delivered → with_tailor (history kept).
| Transition | Requires |
|---|---|
| → assigned | active tailor + tailor fee |
| → with_tailor | handover date, qty, fabric condition |
| → ready | return date, qty, quality check |
| → delivered | actual delivery date; warn if customer balance > 0 (allowed by default) |
| → cancelled | reason, fabric-return confirmation, financial resolution (refund/payout settled) |
| reassign | fabric returned/handed over from previous tailor + previous tailor's fee settled; old assignment kept |

### Data model additions
`tailors` (code TLR-0001, name, phone required, phoneDigits, address, specialty, defaultRatePaisa, notes, status, creator; searchIndex) · `stitchingOrders` (outlet, code STC-…, bookingDate, customerName, customerPhone, sourceType `our_sale`/`own_fabric`, externalFabric{description, meters, pieces, condition}, promisedDate, tailorReturnTarget, status, customerChargePaisa, tailorFeePaisa, currentAssignmentId, deliveredDate) · `stitchingItems` (order, garmentType, qty, measurements (key→value), design, instructions) · `stitchingFabricAllocations` (order, saleLineId, mm) · `stitchingAssignments` (order, tailor, feePaisa, assignedDate, handover/return dates+qty+condition, status `active`/`closed`) · `stitchingEvents` (order, type, from/to status, reason, actor, payload) · `stitchingPayments` (above).
Indexes: `by_outlet_status`, `by_outlet_promisedDate`, `by_tailor_status`, `by_saleLine`, `by_order`.

### Screens
- **Tailors:** search/add/edit (admin edits/deactivates), profile with active orders, workload and payable summary.
- **Stitching orders:** list with filters (tailor, status, source type, booking/delivery dates, overdue); Add Order (choose source: pick sale line(s) + meters, or describe own fabric; garments + measurements; charges; promised date; optional tailor); order detail with status timeline, assignment history, payments, balances; print **customer slip** (no tailor fee) and **tailor work slip** (no customer charge).
- **Dashboard (Phase 4):** booked / in progress / ready / due today / overdue / delivered counts; customer charges, tailor fees, expected margin, receivables, payables.

### Built (Phase 2b)
- Cancel = financial resolution: customer charge → amount paid (refund first if needed); each tailor fee → amount paid. Allocations released; fabric sale untouched. Sale reversal is blocked while fabric is allocated to an open order.
- Reassign: previous tailor's final fee must equal what they were paid (pay or lower it first); fabric-returned confirmation + reason; old assignment kept as closed.
- Measurements are free-form "Name: value" lines per garment (templates still to confirm). Customer slip omits tailor fee; tailor slip omits customer charge (browser print).
- Not yet: stitching PDFs and dashboard KPIs (Phase 4), tailor profile page (list shows workload + payable).

### Acceptance (SRS §13 + worked example)
1. Tailor registered at Outlet A is selectable at B; operator A can't read B's orders; admin All-Outlets totals = sum of outlet subtotals.
2. Linked-sale order deducts stock once (only the sale); own-fabric order creates no stock movement; allocating more meters than sold fails.
3. Worked example: fabric sale 4,000; customer charge 2,000; tailor fee 1,200 → margin 800. Customer pays 500 → balance 1,500. Tailor paid 400 → payable 800. Fabric sale stays 4,000; revenue at delivery = 6,000.
4. Overpayment rejected; repeated payment submit (same idempotency key) records once.
5. Reassignment and cancellation keep custody + settlement history; status/overdue/balances match history.

## §7 Phase 3 built notes (transfers)
- `convex/transfers.ts`: create (draft, or `dispatchDate` = dispatch now), dispatch, cancelDraft, receive (partial, idempotent, optional discrepancy note), resolve (admin: return to source roll/piece or write off, reason required), list/get/destinations/transit.
- Dispatch debits the source lot/piece (`transfer_out`); receipt creates a child lot (`parentLotId`, `transferLineId`) carrying supplier + prorated cost; a cut piece arrives as a cut piece. Outstanding = sent − received − returned − written off; status settles to in_transit / discrepancy / completed / cancelled.
- In-transit meters belong to no outlet; All Outlets counts them once (scenario 3: company total unchanged). Drafts are hidden from the destination.
- UI: `/transfers` (list, detail, receive, resolve), `/transfers/new` (shared `SourceSelect`), stock page shows in-transit.

## §8 Phase 4 built notes (import, dashboard, reports)
- **Import** (`convex/imports.ts`, `/imports`, `src/lib/excel.ts`): SheetJS parses in the browser (xlsx/csv only, ≤5 MB, rejects formulas and macros, SHA-256 fingerprint); the server re-validates every row. `preview` = dry run listing every problem; `commit` re-plans and posts everything in **one mutation**, so any bad row means nothing is imported. Max **1,500 rows** per file (Convex 16k writes/txn): larger files are split by the user. Same file twice is blocked unless confirmed. Purchases group by date+supplier+invoice; sales group by date+reference and take meters **FIFO from regular rolls** (cut pieces only via the Sales screen), amount split pro rata. Posting reuses `postPurchase`/`postSale`; records carry `importBatchId`.
- **Reports** (`convex/reports.ts`, `/reports`): sales (+by article, margin), purchases (+by supplier), stock by article, stitching orders, delivery schedule, tailor settlement. One `ReportSpec` (`src/lib/reportSpec.ts`) renders on screen and as PDF (`src/lib/pdf.tsx`, react-pdf in the browser, lazy-loaded). Reversed records listed, not totalled. Over 4,000 records → asks for a shorter range.
- **Dashboard** (`reports.dashboard`): today/MTD sales, margin, MTD purchases, stock + value, transit, 14-day sales bars, stitching counts and money.
- PDFs render in the browser instead of a Next route handler: the session token lives in localStorage, and the data is already scoped by the same queries.
- Confirm with client: import volumes above 1,500 rows; FIFO for imported sales.

## §9 Phase 5 built notes (release)
- Opening stock = admin-only import kind `opening` (purchase columns, posted with `kind: "opening"`, excluded from purchase reports and dashboard purchases).
- `convex/release.test.ts`: static guard (every public function calls requireScope/requireUser/requireAdmin/writeScope; allowlist auth.login, auth.logout, health.ping), bad/revoked tokens, outlet pinning by args and by record id, All Outlets read-only, admin-only refusals, concurrent oversell, double submit, ledger invariant (movements = on hand per outlet; company = on hand + transit − write-offs).
- Backup/restore drill done on dev (see `docs/RELEASE.md`). Security headers in `next.config.ts` (no CSP yet: would need tuning for Convex websockets and blob PDFs).
- Runbook + UAT checklist: `docs/RELEASE.md`. Staff training: `docs/USER_GUIDE.md`.
- Remaining (people, not code): push + prod deploy, prod `AUTH_PINS`, real outlet names, opening stock count, backups enabled, UAT sign-off, training session.

## §10 Client decisions (2026-12-15)
- **Stitching order form (2026-12-29, replaces the measurement/notes decision):** pick garments from a shared **Garments** list (`garments` table, `/garments`; anyone adds, admin renames/deactivates) with a quantity each. No fabric section (no sale link, no customer's-own fabric), no design, no notes, no tailor return target. Old orders keep and still show those fields; `stitchingAllocations` remain only for them (sale reversal still checks them).
- **Cancelled stitching orders:** settled by mutual agreement in the Cancel dialog: refund any part (or none) of the customer's payments, pay the tailor any part (or none) of the fee still owed. Payments are recorded, then charge = kept amount and fee = paid amount, so nothing stays open.
- **Excel import:** 1,500 rows per file is enough; sales import FIFO from regular rolls only is accepted.
- **Transfer shortfalls:** operators of the sending or receiving outlet can return or write off missing meters (reason required, logged); admin too.
- Still open: rework policy (current: allowed any time before delivery) and delivery with unpaid balance (current: allowed with a warning).
