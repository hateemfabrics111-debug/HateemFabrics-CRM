# Release runbook

For whoever deploys and runs the system. Live site: Vercel project linked to the Convex project **convex-apricot-car** (prod deployment `vivid-scorpion-708`). Pushing `main` builds Vercel, which also deploys the Convex functions (`vercel.json`).

> The local folder is linked to a *different* Convex project (dev `small-seahorse-66`). CLI commands with `--prod` from this folder do **not** reach the live site. Use the Convex dashboard of convex-apricot-car for prod data, env vars and backups.

## 1. Before go-live

- [ ] All checks green locally: `npm run lint && npm run typecheck && npm test && npm run build`.
- [ ] Commit and push `main`; Vercel build succeeds. Convex dashboard (convex-apricot-car → Production → Functions) lists `imports`, `reports`, `transfers`.
- [ ] Prod env var `AUTH_PINS` set (dashboard → Settings → Environment Variables). One entry per person, own 6-digit PIN, operators with their outlet code. Never put PINs in Vercel or `.env.local`.
- [ ] Outlets exist (run `outlets:seed` once from dashboard → Functions if empty), then rename them in **Settings** to the real shop names.
- [ ] Suppliers and articles entered (or checked) in the app; codes noted for the opening file.
- [ ] Take a manual backup (dashboard → Settings → Backups → Backup Now) **before** loading opening stock.

## 2. Go-live day

1. Count the shelf per outlet the evening before. One row per roll: supplier, article, meters, cost paid.
2. Admin logs in, selects the outlet in the header → **Excel Import → Opening stock (go-live)** → *Download template*.
3. Fill the sheet (Opening Date = day before go-live), choose the file, fix any rows the preview lists, then **Import**. Repeat per outlet; import each outlet **once**.
4. Check **Stock** and **Reports → Stock on hand** against the count. Opening stock does not appear in purchase reports.
5. Take another manual backup. Staff start entering live purchases and sales.

## 3. Backups

- Enable **Backup automatically → Daily** in the prod dashboard (Convex Pro plan; daily kept 7 days, weekly 14). On the free plan: take a manual backup every evening (kept 7 days) and download one per week to the owner's drive.
- Backups contain data only. Code is in git; env vars (`AUTH_PINS`) must be kept separately by the owner.

## 4. Restore (emergency)

Restoring **replaces all data**. In order:
1. Take a backup of the current (bad) state.
2. Dashboard → Backups → pick the last good backup → **Restore** (or `npx convex import --replace-all <snapshot>.zip` against that deployment).
3. Check Stock / Reports totals, then tell staff to re-enter anything posted after the backup time.

Drill (2026-12-15, dev): exported a snapshot, restored it with `--replace-all` (11 s), re-exported: all 29 tables had identical counts and the stock report matched to the paisa. Repeat the drill on a preview/dev deployment before go-live and every quarter.

## 5. People and PINs

- Add / change / remove a person: edit `AUTH_PINS` in the prod dashboard. Removing someone signs them out at once.
- Lost or shared PIN: change that person's PIN in `AUTH_PINS`.
- Five wrong PINs on one device locks it for 15 minutes.

## 6. Corrections

Posted records are never edited. An admin **reverses** a wrong purchase or sale (with a reason) and the correct one is entered again. Every reversal is in the audit log.

## 7. UAT checklist (client sign-off)

Run on the live site with test data in one outlet, then reverse it.

| # | Check | Pass |
|---|-------|------|
| 1 | Each person logs in with their own PIN; operators see only their outlet; admin sees All Outlets read-only | ☐ |
| 2 | Purchase 50 m → stock 50 m; sell 47 m → 3 m left; selling 4 m is refused | ☐ |
| 3 | Cut 3 m into pieces; sell one piece from Sales | ☐ |
| 4 | Transfer 10 m A→B: A drops on dispatch, B rises only after Receive; company total unchanged | ☐ |
| 5 | Receive less than sent with a note; staff return / write off the rest (reason logged) | ☐ |
| 6 | Excel purchase import with one wrong row → nothing imported; fix → imported | ☐ |
| 7 | Excel sales import takes the oldest roll first | ☐ |
| 8 | Stitching order: book → assign tailor → handover → ready → deliver; payments, slips print; cancel one with a partial refund + tailor payment | ☐ |
| 9 | Dashboard and each report (PDF) match the screens | ☐ |
| 10 | Admin reverses a sale; stock returns; reason visible in history | ☐ |
| 11 | Backdated entry accepted; future date refused | ☐ |
| 12 | Works on the shop PC/phone browser used daily | ☐ |

Signed off by: ______________________ Date: __________

## 8. Convex relay (fix for "Loading…" / stuck login / saves that never arrive)

Some providers reset every browser connection that uses Encrypted Client Hello (ECH). Convex is behind Cloudflare with ECH on, so Chrome's connection to `*.convex.cloud` drops at random. `relay/worker.js` runs on Cloudflare Workers (free plan; `*.workers.dev` has no ECH) and forwards everything to Convex unchanged. It is fixed to one deployment, so it is not an open proxy.

1. Sign up at https://dash.cloudflare.com (free, no card) → **Workers & Pages → Create → Start with Hello World**. Name it e.g. `hateem-relay` → **Deploy**.
2. **Edit code**: replace everything with `relay/worker.js` → **Deploy**. Note the address, e.g. `https://hateem-relay.<account>.workers.dev`.
3. Check: open `https://<relay>/version` → shows a version string. (It already points at the production Convex; to change, add variable `CONVEX_URL` under the Worker's **Settings → Variables**.)
4. Vercel → project → Settings → Environment Variables: `NEXT_PUBLIC_CONVEX_RELAY_URL` = `https://<relay>` (Production) → **Redeploy**.
5. To go back to direct Convex: delete that Vercel variable and redeploy.

Local test: `cd relay && npx wrangler dev --var CONVEX_URL:<dev url>`, then run the app with `NEXT_PUBLIC_CONVEX_RELAY_URL=http://localhost:8787`.

Later, with a domain + Convex Pro, a Convex custom domain (DNS not on Cloudflare) replaces the relay.
