# Hateem Fabrics system: staff guide

Short guide for shop staff and the owner. Keep it next to the shop computer.

## Signing in

- Open the website and type **your own 6-digit PIN**. Never share it.
- The outlet name is shown at the top. Staff always work in their own outlet.
- Click **Sign out** when you leave the computer.

## Everyday work

| I want to… | Go to | Notes |
|---|---|---|
| Record fabric we bought | **Purchases → New purchase** | One line per roll: article, meters, total cost. New supplier or article can be added from the form. |
| Record a sale | **Sales → New sale** | Pick the article, then the roll or cut piece, meters and price. You can't sell more than is on the roll. |
| Turn a roll end into cut pieces | **Stock** → row → **Cut piece** | Enter each piece's length. Pieces are sold from New sale. |
| Send fabric to the other outlet | **Transfers → New transfer** | Choose outlet, roll and meters → **Dispatch now**. The meters leave your stock now. |
| Receive fabric from the other outlet | **Transfers** → the transfer → **Receive** | Enter what really arrived. If something is missing or damaged, tick the box and write what happened. |
| Register a garment type | **Garments → Add garment** | Kurta, Shalwar kameez… Needed before it can be picked on an order. |
| Take a stitching order | **Stitching Orders → New order** | Customer name and phone, pick the garments (with quantity), charge, promised date, tailor (optional). |
| Give work to a tailor / mark ready / deliver | **Stitching Orders** → the order | Use the buttons on the order. Print the customer slip and the tailor slip. |
| Record a payment | Stitching order → **Payment** | Customer advance or balance; payout to tailor. |
| Cancel a stitching order | Stitching order → **Cancel order** | Enter what was agreed: refund to customer (0 = we keep the advance) and payment to tailor (0 = nothing). |
| Fabric short or damaged after a transfer | Transfers → the transfer → **Resolve outstanding…** | Return the meters to the original roll, or write them off. A reason is required. |
| See today's numbers | **Dashboard** | Sales, margin, stock, stitching due today and overdue. |
| Print a report | **Reports** | Pick the report and dates → **Download PDF**. |

## Dates

- The date is today by default. You may enter an **earlier** date for something you forgot (backdating). Future dates are not allowed.

## Mistakes

- Saved records cannot be edited. Tell the owner/admin: they **reverse** the wrong entry with a reason, then you enter it again correctly.

## Excel import (bulk)

1. **Excel Import** → choose Purchases or Sales → **Download template**.
2. Fill one row per item. Use codes from the **Codes** sheet. Type values, not formulas. Delete the example row.
3. **Choose file…** The system checks every row. If any row has a problem, it lists them and **nothing is saved**: fix the file and choose it again.
4. When there are no problems, click **Import**. The history list shows what was created.

## Owner / admin only

- Switch outlets or view **All Outlets** (view only) from the header.
- Reverse purchases and sales; edit suppliers, articles, tailors.
- Opening stock import and **Settings** (outlet names).
- People and PINs are changed by the system administrator (see `docs/RELEASE.md`).
