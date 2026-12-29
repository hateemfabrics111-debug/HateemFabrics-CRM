/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as articles from "../articles.js";
import type * as auth from "../auth.js";
import type * as garments from "../garments.js";
import type * as health from "../health.js";
import type * as imports from "../imports.js";
import type * as lib_audit from "../lib/audit.js";
import type * as lib_counters from "../lib/counters.js";
import type * as lib_ledger from "../lib/ledger.js";
import type * as lib_lookup from "../lib/lookup.js";
import type * as lib_pins from "../lib/pins.js";
import type * as lib_scope from "../lib/scope.js";
import type * as lib_session from "../lib/session.js";
import type * as lib_text from "../lib/text.js";
import type * as outlets from "../outlets.js";
import type * as purchases from "../purchases.js";
import type * as reports from "../reports.js";
import type * as sales from "../sales.js";
import type * as stitching from "../stitching.js";
import type * as stock from "../stock.js";
import type * as suppliers from "../suppliers.js";
import type * as tailors from "../tailors.js";
import type * as transfers from "../transfers.js";
import type * as users from "../users.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  articles: typeof articles;
  auth: typeof auth;
  garments: typeof garments;
  health: typeof health;
  imports: typeof imports;
  "lib/audit": typeof lib_audit;
  "lib/counters": typeof lib_counters;
  "lib/ledger": typeof lib_ledger;
  "lib/lookup": typeof lib_lookup;
  "lib/pins": typeof lib_pins;
  "lib/scope": typeof lib_scope;
  "lib/session": typeof lib_session;
  "lib/text": typeof lib_text;
  outlets: typeof outlets;
  purchases: typeof purchases;
  reports: typeof reports;
  sales: typeof sales;
  stitching: typeof stitching;
  stock: typeof stock;
  suppliers: typeof suppliers;
  tailors: typeof tailors;
  transfers: typeof transfers;
  users: typeof users;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
