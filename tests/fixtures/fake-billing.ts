import type Stripe from "stripe";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * In-memory stand-ins for the two clients the billing services are handed:
 * the service-role Supabase client and the Stripe SDK. No network, no
 * database — the billing specs drive `services/billing/*` through these.
 *
 * Only what those services call is modelled:
 *  - `users`, `video_credits` and `processing_usage`, with `select` / `update`
 *    / `insert` and the `eq` / `is` / `gte` / `lt` / `maybeSingle` chain.
 *    `video_credits` enforces the live table's three UNIQUE Stripe columns
 *    (23505) and its user foreign key (23503), because idempotent fulfilment
 *    is built on exactly those;
 *  - Stripe's customers (and their balance transactions), subscriptions,
 *    invoices (with their charge), refunds, checkout sessions, portal
 *    sessions and payment intents. Balance transactions, cancels and refunds
 *    honour idempotency keys, as Stripe does; cancelling a subscription that
 *    is already canceled and refunding a charge that is already refunded
 *    fail the way Stripe fails them;
 *  - the objects the app finds BY NAME (`src/lib/stripe/prices.ts`): Prices
 *    with lookup keys, products and recurring intervals, as Stripe sends
 *    them (`prices.list` filters by `lookup_keys` and `active`; a
 *    subscription item carries the whole Price),
 *    coupons by id (a session naming an unknown one fails as Stripe's "No
 *    such coupon" does), and portal configurations with metadata
 *    (`billingPortal.configurations.list` filters by `active`).
 *
 * Every Stripe call is appended to `calls`, so a spec can assert the ORDER of
 * calls, which is what the upgrade's failure handling depends on. `names()`
 * leaves out the two cached name lookups (`LOOKUP_CALLS`), which may or may
 * not happen depending on what an earlier call cached; `lookups()` lists them.
 */

/* ---------- The Stripe objects the specs' account holds ---------- */

export interface FakeRecurring {
  interval: "day" | "week" | "month" | "year";
  interval_count: number;
}

export interface FakePrice {
  id: string;
  lookup_key: string | null;
  active: boolean;
  /** The Product id, as Stripe sends it unexpanded. */
  product: string;
  /** Null for a one-time Price. */
  recurring: FakeRecurring | null;
  /** What the Price charges, in cents, for the Prices the specs read it on. */
  unit_amount?: number;
}

export const MONTH: FakeRecurring = { interval: "month", interval_count: 1 };
export const YEAR: FakeRecurring = { interval: "year", interval_count: 1 };

/**
 * The Prices the specs sell through, under the lookup keys and products the
 * setup script creates. Written out, not built with `planLookupKey()` /
 * `planProductId()`, so a change to either format fails here instead of
 * passing silently.
 */
export const TEST_PRICES: readonly FakePrice[] = [
  {
    id: "price_player_m",
    lookup_key: "advantage_player_monthly",
    active: true,
    product: "advantage_player",
    recurring: MONTH,
  },
  {
    id: "price_player_y",
    lookup_key: "advantage_player_yearly",
    active: true,
    product: "advantage_player",
    recurring: YEAR,
  },
  {
    id: "price_pro_m",
    lookup_key: "advantage_player_pro_monthly",
    active: true,
    product: "advantage_player_pro",
    recurring: MONTH,
  },
  {
    id: "price_pro_y",
    lookup_key: "advantage_player_pro_yearly",
    active: true,
    product: "advantage_player_pro",
    recurring: YEAR,
  },
  {
    id: "price_hour",
    lookup_key: "advantage_extra_hour",
    active: true,
    product: "advantage_extra_hour",
    recurring: null,
    unit_amount: 3500,
  },
  {
    id: "price_hour_ai",
    lookup_key: "advantage_extra_hour_ai",
    active: true,
    product: "advantage_extra_hour_ai",
    recurring: null,
    unit_amount: 500,
  },
];

/** What each subscription Price charges, in cents, before tax. */
const TEST_AMOUNTS: Record<string, number> = {
  price_player_m: 4900,
  price_player_y: 49000,
  price_pro_m: 29900,
  price_pro_y: 330000,
};

/** The product a Price the test account does not hold is on: no plan's. */
export const UNKNOWN_PRODUCT = "prod_not_ours";

/** The code coupon's fixed id at the plan module's 10% for 12 months. */
export const TEST_COUPON = "advantage-code-10-12mo-2027";

export interface FakePortalConfiguration {
  id: string;
  active: boolean;
  metadata: Record<string, string>;
}

export const TEST_PORTAL_CONFIGURATION: FakePortalConfiguration = {
  id: "bpc_ours",
  active: true,
  metadata: { key: "advantage-2027" },
};

/**
 * A Price as a subscription item carries it: the account's own when it holds
 * `id`, else one on `UNKNOWN_PRODUCT`, billed monthly. `expandProduct` sends
 * the product as an object, as `expand: ["items.data.price.product"]` does.
 */
function itemPrice(
  id: string,
  account: readonly FakePrice[],
  over: {
    lookupKey?: string | null;
    product?: string;
    recurring?: FakeRecurring | null;
    expandProduct?: boolean;
  } = {},
) {
  const held = account.find((price) => price.id === id);
  const product = over.product ?? held?.product ?? UNKNOWN_PRODUCT;
  return {
    id,
    object: "price",
    active: held?.active ?? true,
    lookup_key:
      over.lookupKey === undefined
        ? (held?.lookup_key ?? null)
        : over.lookupKey,
    product: over.expandProduct ? { id: product, object: "product" } : product,
    recurring:
      over.recurring === undefined
        ? held
          ? held.recurring
          : MONTH
        : over.recurring,
  };
}

/** The two reads the app caches; `names()` leaves them out. */
export const LOOKUP_CALLS = [
  "prices.list",
  "billingPortal.configurations.list",
] as const;

/** Run `fn` with some variables changed (`undefined` unsets), then restore. */
export async function withEnv<T>(
  changes: Record<string, string | undefined>,
  fn: () => T | Promise<T>,
): Promise<T> {
  const before = Object.fromEntries(
    Object.keys(changes).map((name) => [name, process.env[name]]),
  );
  const apply = (values: Record<string, string | undefined>) => {
    for (const [name, value] of Object.entries(values)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  };
  apply(changes);
  try {
    return await fn();
  } finally {
    apply(before);
  }
}

/* ---------- Supabase ---------- */

type Row = Record<string, unknown>;
type DbError = { code: string; message: string };

export interface FakeUser extends Row {
  id: string;
  plan: string | null;
  plan_period: string | null;
  plan_status: string | null;
  plan_period_start: string | null;
  plan_period_end: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
}

export function fakeUser(over: Partial<FakeUser> & { id: string }): FakeUser {
  return {
    plan: "free",
    plan_period: null,
    plan_status: null,
    plan_period_start: null,
    plan_period_end: null,
    stripe_customer_id: null,
    stripe_subscription_id: null,
    ...over,
  };
}

const UNIQUE: Record<string, string[]> = {
  affiliate_commissions: ["stripe_invoice_id"],
  video_credits: [
    "referral_grant_key",
    "stripe_checkout_session",
    "stripe_payment_intent",
    "stripe_event_id",
  ],
};

export function fakeAdmin(seed: {
  users?: FakeUser[];
  credits?: Row[];
  usage?: Row[];
  /** `affiliates` rows, for a saved or typed referral code. */
  affiliates?: Row[];
  commissions?: Row[];
  /** Any other tables a test reads or writes, by name. */
  extra?: Record<string, Row[]>;
}) {
  const tables: Record<string, Row[]> = {
    users: [...(seed.users ?? [])],
    affiliates: [...(seed.affiliates ?? [])],
    affiliate_commissions: [...(seed.commissions ?? [])],
    video_credits: [...(seed.credits ?? [])],
    processing_usage: [...(seed.usage ?? [])],
    ...Object.fromEntries(
      Object.entries(seed.extra ?? {}).map(([name, rows]) => [name, [...rows]]),
    ),
  };
  /** Set to make the next reads / writes of a table fail with this error. */
  const fail: {
    read: Record<string, DbError>;
    write: Record<string, DbError>;
  } = { read: {}, write: {} };
  const writes: Array<{ table: string; values: Row }> = [];

  // Every call resolves on a later microtask, as a real client does, so two
  // callers started together interleave between their read and their write.
  const later = <T>(value: T) => Promise.resolve().then(() => value);

  const builder = (table: string, op: "select" | "update", values?: Row) => {
    const filters: Array<(row: Row) => boolean> = [];
    /** `update(...).select()`: answer with the rows that were written. */
    let returning = false;
    let limitTo = Infinity;
    let sort: ((a: Row, b: Row) => number) | null = null;
    const matching = () => {
      const rows = tables[table].filter((row) =>
        filters.every((keep) => keep(row)),
      );
      return sort ? [...rows].sort(sort) : rows;
    };
    const run = () => {
      const error = op === "select" ? fail.read[table] : fail.write[table];
      if (error) return { data: null, error };
      if (op === "update") {
        writes.push({ table, values: values! });
        // Matched BEFORE the write: a filter on a column being changed must
        // not lose the row it just changed.
        const written = matching();
        for (const row of written) Object.assign(row, values);
        return {
          data: returning ? written.map((row) => ({ ...row })) : null,
          error: null,
        };
      }
      return {
        data: matching()
          .slice(0, limitTo)
          .map((row) => ({ ...row })),
        error: null,
      };
    };
    const chain = {
      select() {
        returning = true;
        return chain;
      },
      eq(column: string, value: unknown) {
        filters.push((row) => row[column] === value);
        return chain;
      },
      is(column: string, value: unknown) {
        filters.push((row) => (row[column] ?? null) === value);
        return chain;
      },
      /** `.not(column, "is", null)`: the only form asked for. */
      not(column: string, operator: string, value: unknown) {
        if (operator !== "is" || value !== null) {
          throw new Error(`fakeAdmin: not(${column}, ${operator}) unsupported`);
        }
        filters.push((row) => (row[column] ?? null) !== null);
        return chain;
      },
      in(column: string, values: unknown[]) {
        filters.push((row) => values.includes(row[column]));
        return chain;
      },
      /** Exact match ignoring case, after unescaping `\\_`: what an escaped pattern means. */
      ilike(column: string, pattern: string) {
        const wanted = pattern.replace(/\\(.)/g, "$1").toLowerCase();
        filters.push((row) => String(row[column]).toLowerCase() === wanted);
        return chain;
      },
      gte(column: string, value: string) {
        filters.push((row) => String(row[column]) >= value);
        return chain;
      },
      lt(column: string, value: string) {
        filters.push((row) => String(row[column]) < value);
        return chain;
      },
      order(column: string, options?: { ascending?: boolean }) {
        const way = options?.ascending === false ? -1 : 1;
        sort = (a, b) =>
          String(a[column] ?? "") < String(b[column] ?? "")
            ? -way
            : String(a[column] ?? "") > String(b[column] ?? "")
              ? way
              : 0;
        return chain;
      },
      /** Reads only: the rows are cut to `count` after they are matched. */
      limit(count: number) {
        limitTo = count;
        return chain;
      },
      maybeSingle() {
        return later(null).then(() => {
          const result = run();
          return result.error
            ? result
            : { data: (result.data as Row[])[0] ?? null, error: null };
        });
      },
      then<A, B>(
        resolve: (value: ReturnType<typeof run>) => A,
        reject?: (reason: unknown) => B,
      ) {
        return later(null).then(run).then(resolve, reject);
      },
    };
    return chain;
  };

  const admin = {
    from(table: string) {
      if (!tables[table]) throw new Error(`fakeAdmin: no table ${table}`);
      return {
        select: () => builder(table, "select"),
        update: (values: Row) => builder(table, "update", values),
        insert: (row: Row) =>
          later(null).then(() => {
            if (fail.write[table]) return { error: fail.write[table] };
            for (const column of UNIQUE[table] ?? []) {
              if (
                row[column] != null &&
                tables[table].some((other) => other[column] === row[column])
              ) {
                return { error: { code: "23505", message: `dup ${column}` } };
              }
            }
            if (
              table === "video_credits" &&
              !tables.users.some((user) => user.id === row.user_id)
            ) {
              return { error: { code: "23503", message: "no such user" } };
            }
            tables[table].push({ ...row });
            return { error: null };
          }),
      };
    },
  } as unknown as SupabaseClient;

  return {
    admin,
    tables,
    fail,
    writes,
    user: (id: string) =>
      tables.users.find((row) => row.id === id) as FakeUser | undefined,
  };
}

/* ---------- Stripe ---------- */

const seconds = (iso: string) => Math.floor(Date.parse(iso) / 1000);

export function fakeSubscription(over: {
  id?: string;
  customer?: string;
  status?: Stripe.Subscription.Status;
  price?: string;
  start?: string;
  end?: string;
  metadata?: Record<string, string>;
  cancel_at_period_end?: boolean;
  /** Whether Stripe Tax is on; off when left out. */
  automaticTax?: boolean;
  /** When it is set to end, an ISO instant; null when it is not. */
  cancel_at?: string | null;
  schedule?: string | null;
  latest_invoice?: string | null;
  /** The item Price's lookup key; by default the test account's for `price`. */
  lookupKey?: string | null;
  /** The item Price's product id; by default the test account's for `price`. */
  product?: string;
  /** The item Price's recurring interval; null makes it a one-time Price. */
  recurring?: FakeRecurring | null;
  /** Send the item Price's product expanded, as an object. */
  expandProduct?: boolean;
  /**
   * The `2025-03-31.basil`-and-later shape (what the webhook endpoint's
   * `2025-10-29.clover` sends): the period is on the item, not the
   * subscription.
   */
  periodOnItem?: boolean;
}): Stripe.Subscription {
  const price = over.price ?? "price_player_m";
  const period = {
    current_period_start: seconds(over.start ?? "2027-04-01T00:00:00Z"),
    current_period_end: seconds(over.end ?? "2027-05-01T00:00:00Z"),
  };
  return {
    id: over.id ?? "sub_1",
    object: "subscription",
    customer: over.customer ?? "cus_1",
    status: over.status ?? "active",
    ...(over.periodOnItem ? {} : period),
    cancel_at_period_end: over.cancel_at_period_end ?? false,
    cancel_at: over.cancel_at ? seconds(over.cancel_at) : null,
    schedule: over.schedule ?? null,
    latest_invoice: over.latest_invoice ?? null,
    cancellation_details: null,
    automatic_tax: { enabled: over.automaticTax ?? false },
    metadata: over.metadata ?? {},
    items: {
      data: [
        {
          id: "si_1",
          price: itemPrice(price, TEST_PRICES, over),
          ...(over.periodOnItem ? period : {}),
        },
      ],
    },
  } as unknown as Stripe.Subscription;
}

export class FakeStripeError extends Error {
  constructor(
    message: string,
    readonly type: string,
    readonly statusCode?: number,
    readonly code?: string,
    readonly param?: string,
  ) {
    super(message);
  }
}

export const cardDeclined = () =>
  new FakeStripeError("Your card was declined.", "StripeCardError", 402);
export const connectionLost = () =>
  new FakeStripeError("socket hang up", "StripeConnectionError");
export const idempotencyInUse = () =>
  new FakeStripeError(
    "in use",
    "StripeIdempotencyError",
    409,
    "idempotency_key_in_use",
  );
const missing = (what: string, param?: string) =>
  new FakeStripeError(
    `No such ${what}`,
    "StripeInvalidRequestError",
    404,
    "resource_missing",
    param,
  );

export interface FakeInvoice {
  id: string;
  status: string;
  subscription: string | null;
  customer: string;
  /** What the card paid: after discounts, tax included. */
  amount_paid: number;
  total: number;
  tax: number;
  total_excluding_tax: number | null;
  charge: string | null;
  payment_intent: string | null;
  lines: { data: Array<{ period: { start: number; end: number } }> };
}

/**
 * A subscription's invoice for one period. `paid` is the price after
 * discounts and BEFORE tax, `tax` what Stripe Tax added on top.
 */
export function fakeInvoice(over: {
  id?: string;
  subscription?: string;
  customer?: string;
  status?: string;
  paid?: number;
  tax?: number;
  start?: string;
  end?: string;
  charge?: string | null;
  payment_intent?: string | null;
  /** Leave `total_excluding_tax` off, as a newer API version might. */
  noTotalExcludingTax?: boolean;
}): FakeInvoice {
  const paid = over.paid ?? 4900;
  const tax = over.tax ?? 0;
  const id = over.id ?? "in_1";
  return {
    id,
    status: over.status ?? "paid",
    subscription: over.subscription ?? "sub_1",
    customer: over.customer ?? "cus_1",
    amount_paid: (over.status ?? "paid") === "paid" ? paid + tax : 0,
    total: paid + tax,
    tax,
    total_excluding_tax: over.noTotalExcludingTax ? null : paid,
    charge: over.charge === undefined ? `ch_${id}` : over.charge,
    payment_intent:
      over.payment_intent === undefined ? `pi_${id}` : over.payment_intent,
    lines: {
      data: [
        {
          period: {
            start: seconds(over.start ?? "2027-04-01T00:00:00Z"),
            end: seconds(over.end ?? "2027-05-01T00:00:00Z"),
          },
        },
      ],
    },
  };
}

type BalanceTransaction = {
  id: string;
  amount: number;
  created: number;
  metadata: Record<string, string>;
};

/** A Connect Express account (T12, T10). */
export interface FakeConnectAccount {
  id: string;
  payouts_enabled: boolean;
  bank?: { bank_name: string; last4: string };
}

/** A transfer to a connected account; `key` is its idempotency key. */
export interface FakeTransfer {
  id: string;
  amount: number;
  destination: string;
  key?: string;
  metadata: Record<string, string>;
}

export function fakeStripe(seed: {
  subscriptions?: Stripe.Subscription[];
  sessions?: Stripe.Checkout.Session[];
  paidInvoices?: Array<{
    customer: string;
    amount_paid: number;
    id?: string;
    created?: number;
    status_transitions?: { paid_at: number | null };
  }>;
  /** More paid invoices than one page holds. */
  paidInvoicesHasMore?: boolean;
  /**
   * Invoices `invoices.retrieve` answers; each one's charge starts unrefunded.
   * A `paidInvoices` row not here is answered too, without a charge.
   */
  invoices?: FakeInvoice[];
  paymentIntents?: Record<string, Record<string, string>>;
  /** The invoice each payment intent paid, as the pinned API version names it. */
  paymentIntentInvoices?: Record<string, string>;
  balance?: BalanceTransaction[];
  /** The account's Prices; `TEST_PRICES` when left out. */
  prices?: readonly FakePrice[];
  /** The account's coupon ids; `[TEST_COUPON]` when left out. */
  coupons?: readonly string[];
  /** Portal configurations; `[TEST_PORTAL_CONFIGURATION]` when left out. */
  portalConfigurations?: readonly FakePortalConfiguration[];
  /** Customer ids Stripe does not have in this mode. */
  missingCustomers?: readonly string[];
  /** Customer ids Stripe answers `deleted: true` for. */
  deletedCustomers?: readonly string[];
  /** What "now" is for objects Stripe stamps (`created`). */
  now?: () => Date;
  /** Connect Express accounts the platform already has. */
  connectAccounts?: FakeConnectAccount[];
}) {
  const subscriptions = new Map(
    (seed.subscriptions ?? []).map((sub) => [sub.id, sub]),
  );
  const sessions = new Map(
    (seed.sessions ?? []).map((session) => [session.id, session]),
  );
  const invoices = new Map(
    (seed.invoices ?? []).map((invoice) => [invoice.id, invoice]),
  );
  /** Charges by id: `refunded` flips when a refund is made. */
  const charges = new Map(
    (seed.invoices ?? [])
      .filter((invoice) => invoice.charge)
      .map((invoice) => [
        invoice.charge!,
        {
          id: invoice.charge!,
          amount: invoice.amount_paid,
          refunded: false,
          payment_intent: invoice.payment_intent,
        },
      ]),
  );
  const refunds: Array<{
    id: string;
    charge: string;
    amount: number;
    reason?: string;
    metadata?: Record<string, string>;
  }> = [];
  const replays = new Map<string, unknown>();
  const balance: BalanceTransaction[] = [...(seed.balance ?? [])];
  const idempotent = new Map<string, BalanceTransaction>();
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const now = seed.now ?? (() => new Date());
  const accounts = new Map(
    (seed.connectAccounts ?? []).map((account) => [account.id, account]),
  );
  const accountKeys = new Map<string, FakeConnectAccount>();
  const transfers: FakeTransfer[] = [];
  const transferKeys = new Map<string, FakeTransfer>();
  const prices = [...(seed.prices ?? TEST_PRICES)];
  const missingCustomers = new Set(seed.missingCustomers ?? []);
  const coupons = new Set(seed.coupons ?? [TEST_COUPON]);
  const portalConfigurations = [
    ...(seed.portalConfigurations ?? [TEST_PORTAL_CONFIGURATION]),
  ];

  /**
   * Script a failure: `fail["subscriptions.update"] = () => cardDeclined()`.
   * The function may also mutate state first (a "lost response").
   */
  const fail: Record<
    string,
    ((...args: unknown[]) => Error | null) | undefined
  > = {};

  /** What `invoices.createPreview` adds to the target's price. */
  const preview: {
    tax?: number;
    otherCents?: number;
    taxStatus?: string;
    over?: Record<string, unknown>;
  } = {};

  const call = async <T>(name: string, args: unknown[], run: () => T) => {
    calls.push({ name, args });
    await Promise.resolve();
    const error = fail[name]?.(...args);
    if (error) throw error;
    return run();
  };

  let created = 0;

  const stripe = {
    customers: {
      create: (params: unknown, options?: unknown) =>
        call("customers.create", [params, options], () => ({ id: "cus_new" })),
      retrieve: (id: string) =>
        call("customers.retrieve", [id], () => {
          if (missingCustomers.has(id)) throw missing("customer", "customer");
          return seed.deletedCustomers?.includes(id)
            ? { id, deleted: true }
            : { id };
        }),
      createBalanceTransaction: (
        customer: string,
        params: { amount: number; metadata?: Record<string, string> },
        options?: { idempotencyKey?: string },
      ) =>
        call(
          "customers.createBalanceTransaction",
          [customer, params, options],
          () => {
            const key = options?.idempotencyKey;
            const replay = key ? idempotent.get(key) : undefined;
            if (replay) return replay;
            const transaction = {
              id: `cbtxn_${(created += 1)}`,
              amount: params.amount,
              created: Math.floor(now().getTime() / 1000),
              metadata: params.metadata ?? {},
            };
            balance.push(transaction);
            if (key) idempotent.set(key, transaction);
            return transaction;
          },
        ),
      listBalanceTransactions: (customer: string, params?: unknown) =>
        call("customers.listBalanceTransactions", [customer, params], () => ({
          data: [...balance].reverse(),
        })),
      updateBalanceTransaction: (
        customer: string,
        id: string,
        params: { metadata: Record<string, string> },
      ) =>
        call(
          "customers.updateBalanceTransaction",
          [customer, id, params],
          () => {
            const transaction = balance.find((t) => t.id === id);
            if (transaction) transaction.metadata = params.metadata;
            return transaction;
          },
        ),
    },
    // A schedule this fake holds is one set in the Dashboard: it carries
    // none of the app's own metadata (`change.ts`), so it is never released.
    subscriptionSchedules: {
      retrieve: (id: string) =>
        call("subscriptionSchedules.retrieve", [id], () => ({
          id,
          status: "active",
          metadata: {},
          phases: [],
          current_phase: null,
        })),
    },
    subscriptions: {
      retrieve: (id: string) =>
        call("subscriptions.retrieve", [id], () => {
          const subscription = subscriptions.get(id);
          if (!subscription) throw missing("subscription");
          return subscription;
        }),
      list: (params: { customer: string }) =>
        call("subscriptions.list", [params], () => {
          if (missingCustomers.has(params.customer)) {
            throw missing("customer", "customer");
          }
          return {
            data: [...subscriptions.values()].filter(
              (sub) => sub.customer === params.customer,
            ),
            has_more: false,
          };
        }),
      update: (
        id: string,
        params: {
          items?: Array<{ id: string; price: string }>;
          metadata?: Record<string, string>;
          cancel_at_period_end?: boolean;
          cancel_at?: "";
        },
        options?: unknown,
      ) =>
        call("subscriptions.update", [id, params, options], () =>
          applyUpdate(id, params),
        ),
      cancel: (
        id: string,
        params?: { cancellation_details?: { comment?: string } },
        options?: { idempotencyKey?: string },
      ) =>
        call("subscriptions.cancel", [id, params, options], () => {
          const key = options?.idempotencyKey;
          if (key && replays.has(key)) return replays.get(key);
          const before = subscriptions.get(id);
          // Stripe answers 404 for a subscription that is already canceled.
          if (!before || before.status === "canceled") {
            throw missing("subscription");
          }
          const after = {
            ...before,
            // A first payment that never went through expires instead.
            status:
              before.status === "incomplete"
                ? "incomplete_expired"
                : "canceled",
            cancellation_details: {
              comment: params?.cancellation_details?.comment ?? null,
              feedback: null,
              reason: "cancellation_requested",
            },
          } as unknown as Stripe.Subscription;
          subscriptions.set(id, after);
          if (key) replays.set(key, after);
          return after;
        }),
    },
    refunds: {
      create: (
        params: {
          charge?: string;
          payment_intent?: string;
          reason?: string;
          metadata?: Record<string, string>;
        },
        options?: { idempotencyKey?: string },
      ) =>
        call("refunds.create", [params, options], () => {
          const key = options?.idempotencyKey;
          if (key && replays.has(key)) return replays.get(key);
          const charge = params.charge
            ? charges.get(params.charge)
            : [...charges.values()].find(
                (c) => c.payment_intent === params.payment_intent,
              );
          if (!charge) throw missing("charge");
          if (charge.refunded) {
            throw new FakeStripeError(
              "Charge has already been refunded.",
              "StripeInvalidRequestError",
              400,
              "charge_already_refunded",
            );
          }
          charge.refunded = true;
          const refund = {
            id: `re_${refunds.length + 1}`,
            charge: charge.id,
            amount: charge.amount,
            reason: params.reason,
            metadata: params.metadata,
          };
          refunds.push(refund);
          if (key) replays.set(key, refund);
          return refund;
        }),
    },
    paymentMethods: {
      retrieve: (id: string) =>
        call("paymentMethods.retrieve", [id], () => ({
          id,
          card: { brand: "visa", last4: "4242" },
        })),
    },
    invoices: {
      /**
       * The change `executeUpgrade()` makes: the target Price in full, no tax
       * unless `preview` adds some, and the customer's balance as it stands.
       */
      createPreview: (
        params: {
          customer: string;
          subscription_details: { items: Array<{ price: string }> };
        },
        options?: unknown,
      ) =>
        call("invoices.createPreview", [params, options], () => {
          const price = params.subscription_details.items[0].price;
          const tax = preview.tax ?? 0;
          // Discounts and pending items: before tax, inside the total.
          const net = (TEST_AMOUNTS[price] ?? 0) + (preview.otherCents ?? 0);
          const total = net + tax;
          const starting = balance.reduce((sum, t) => sum + t.amount, 0);
          const taxed = [...subscriptions.values()].some(
            (sub) =>
              sub.customer === params.customer && sub.automatic_tax?.enabled,
          );
          return {
            total,
            total_excluding_tax: net,
            tax,
            starting_balance: starting,
            amount_due: Math.max(0, total + starting),
            // A preview inherits the subscription's own setting.
            automatic_tax: {
              enabled: taxed,
              status: taxed ? (preview.taxStatus ?? "complete") : null,
            },
            ...preview.over,
          };
        }),
      retrieve: (id: string, params?: { expand?: string[] }) =>
        call("invoices.retrieve", [id, params], () => {
          const invoice = invoices.get(id);
          if (!invoice) {
            // A paid invoice seeded only for `invoices.list`: no charge.
            const listed = (seed.paidInvoices ?? []).find(
              (row) => row.id === id,
            );
            if (listed) return { ...listed, charge: null };
            throw missing("invoice");
          }
          return params?.expand?.includes("charge") && invoice.charge
            ? { ...invoice, charge: { ...charges.get(invoice.charge)! } }
            : { ...invoice };
        }),
      list: (params: { customer: string }) =>
        call("invoices.list", [params], () => ({
          data: (seed.paidInvoices ?? []).filter(
            (invoice) => invoice.customer === params.customer,
          ),
          has_more: seed.paidInvoicesHasMore ?? false,
        })),
    },
    prices: {
      list: (params: {
        lookup_keys?: string[];
        active?: boolean;
        limit?: number;
      }) =>
        call("prices.list", [params], () => ({
          data: prices
            .filter(
              (price) =>
                (params.lookup_keys === undefined ||
                  (price.lookup_key !== null &&
                    params.lookup_keys.includes(price.lookup_key))) &&
                (params.active === undefined || price.active === params.active),
            )
            .slice(0, params.limit ?? 10)
            .map((price) => ({ object: "price", ...price })),
        })),
    },
    checkout: {
      sessions: {
        create: (
          params: { discounts?: Array<{ coupon?: string }> },
          options?: { apiVersion?: string },
        ) =>
          call("checkout.sessions.create", [params, options], () => {
            const coupon = params.discounts?.[0]?.coupon;
            if (coupon !== undefined && !coupons.has(coupon)) {
              throw new FakeStripeError(
                `No such coupon: '${coupon}'`,
                "StripeInvalidRequestError",
                400,
                "resource_missing",
                "discounts[0][coupon]",
              );
            }
            return { id: "cs_test_created00000", client_secret: "cs_secret" };
          }),
        list: (params: { customer: string; status?: string }) =>
          call("checkout.sessions.list", [params], () => ({
            data: [...sessions.values()].filter(
              (session) =>
                session.customer === params.customer &&
                session.status === params.status,
            ),
            has_more: false,
          })),
        expire: (id: string) =>
          call("checkout.sessions.expire", [id], () => {
            const before = sessions.get(id);
            if (!before) throw missing("session");
            const after = {
              ...before,
              status: "expired",
            } as Stripe.Checkout.Session;
            sessions.set(id, after);
            return after;
          }),
        retrieve: (id: string) =>
          call("checkout.sessions.retrieve", [id], () => {
            const session = sessions.get(id);
            if (!session) throw missing("session");
            return session;
          }),
      },
    },
    billingPortal: {
      configurations: {
        list: (params: { active?: boolean; limit?: number }) =>
          call("billingPortal.configurations.list", [params], () => ({
            data: portalConfigurations
              .filter(
                (configuration) =>
                  params.active === undefined ||
                  configuration.active === params.active,
              )
              .map((configuration) => ({ ...configuration })),
          })),
      },
      sessions: {
        create: (params: { customer: string }) =>
          call("billingPortal.sessions.create", [params], () => {
            if (missingCustomers.has(params.customer)) {
              throw missing("customer", "customer");
            }
            return { url: "https://billing.stripe.test/session" };
          }),
      },
    },
    accounts: {
      create: (
        params: { email?: string; metadata?: Record<string, string> },
        options?: { idempotencyKey?: string },
      ) =>
        call("accounts.create", [params, options], () => {
          const key = options?.idempotencyKey;
          const replay = key ? accountKeys.get(key) : undefined;
          if (replay) return replay;
          const account: FakeConnectAccount = {
            id: `acct_fake_${accounts.size + 1}`,
            payouts_enabled: false,
          };
          accounts.set(account.id, account);
          if (key) accountKeys.set(key, account);
          return account;
        }),
      retrieve: (id: string) =>
        call("accounts.retrieve", [id], () => {
          const account = accounts.get(id);
          if (!account) throw missing("account");
          return {
            id,
            payouts_enabled: account.payouts_enabled,
            external_accounts: {
              data: account.bank
                ? [{ object: "bank_account", ...account.bank }]
                : [],
            },
          };
        }),
      createLoginLink: (id: string) =>
        call("accounts.createLoginLink", [id], () => {
          if (!accounts.has(id)) throw missing("account");
          return { url: `https://connect.stripe.test/express/${id}` };
        }),
    },
    accountLinks: {
      create: (params: { account: string }) =>
        call("accountLinks.create", [params], () => {
          if (!accounts.has(params.account)) throw missing("account");
          return { url: `https://connect.stripe.test/setup/${params.account}` };
        }),
    },
    transfers: {
      create: (
        params: {
          amount: number;
          destination: string;
          metadata?: Record<string, string>;
        },
        options?: { idempotencyKey?: string },
      ) =>
        call("transfers.create", [params, options], () => {
          const key = options?.idempotencyKey;
          const replay = key ? transferKeys.get(key) : undefined;
          if (replay) return replay;
          if (!accounts.has(params.destination)) throw missing("account");
          const transfer: FakeTransfer = {
            id: `tr_fake_${transfers.length + 1}`,
            amount: params.amount,
            destination: params.destination,
            key,
            metadata: { ...(params.metadata ?? {}) },
          };
          transfers.push(transfer);
          if (key) transferKeys.set(key, transfer);
          return transfer;
        }),
      /** Auto-paging, newest first, as `for await` over Stripe's list reads. */
      list: (params: { destination?: string }) => ({
        async *[Symbol.asyncIterator]() {
          const page = await call("transfers.list", [params], () =>
            transfers
              .filter(
                (transfer) =>
                  !params.destination ||
                  transfer.destination === params.destination,
              )
              .reverse(),
          );
          yield* page;
        },
      }),
    },
    paymentIntents: {
      retrieve: (id: string) =>
        call("paymentIntents.retrieve", [id], () => ({
          id,
          metadata: seed.paymentIntents?.[id] ?? {},
          invoice: seed.paymentIntentInvoices?.[id] ?? null,
        })),
    },
  } as unknown as Stripe;

  /** What a successful `subscriptions.update` to a new price, anchored now, does. */
  function applyUpdate(
    id: string,
    params: {
      items?: Array<{ id: string; price: string }>;
      metadata?: Record<string, string>;
      cancel_at_period_end?: boolean;
      cancel_at?: "";
    },
  ): Stripe.Subscription {
    const before = subscriptions.get(id);
    if (!before) throw missing("subscription");
    if (!params.items) {
      // A metadata-only update: merged, and nothing is billed.
      const merged = {
        ...before,
        metadata: { ...before.metadata, ...params.metadata },
        // Ending at the period's end fills `cancel_at` too, as Stripe does.
        ...(params.cancel_at_period_end === undefined
          ? {}
          : {
              cancel_at_period_end: params.cancel_at_period_end,
              cancel_at: params.cancel_at_period_end
                ? before.current_period_end
                : null,
            }),
        ...(params.cancel_at === "" ? { cancel_at: null } : {}),
      } as unknown as Stripe.Subscription;
      subscriptions.set(id, merged);
      return merged;
    }
    const price = params.items?.[0]?.price ?? before.items.data[0].price.id;
    const start = now();
    const end = new Date(start.getTime());
    if (price.endsWith("_y")) end.setUTCFullYear(end.getUTCFullYear() + 1);
    else end.setUTCMonth(end.getUTCMonth() + 1);
    const after = {
      ...before,
      // The update bills the new period at once, on a new invoice.
      latest_invoice: before.latest_invoice
        ? `${before.latest_invoice}_upgrade`
        : null,
      current_period_start: Math.floor(start.getTime() / 1000),
      current_period_end: Math.floor(end.getTime() / 1000),
      metadata: params.metadata ?? before.metadata,
      items: {
        data: [{ id: "si_1", price: itemPrice(price, prices) }],
      },
    } as unknown as Stripe.Subscription;
    subscriptions.set(id, after);
    return after;
  }

  return {
    stripe,
    calls,
    fail,
    accounts,
    transfers,
    /** Stripe forgetting idempotency keys, as it does after a day. */
    forgetTransferKeys: () => transferKeys.clear(),
    balance,
    preview,
    subscriptions,
    sessions,
    invoices,
    charges,
    refunds,
    applyUpdate,
    prices,
    coupons,
    portalConfigurations,
    /** The names of the calls made, in order, without the cached lookups. */
    names: () =>
      calls
        .map((entry) => entry.name)
        .filter((name) => !(LOOKUP_CALLS as readonly string[]).includes(name)),
    /** The cached name lookups made, in order. */
    lookups: () =>
      calls.filter((entry) =>
        (LOOKUP_CALLS as readonly string[]).includes(entry.name),
      ),
    /** The arguments of the first call with this name. */
    argsOf: (name: string) => calls.find((entry) => entry.name === name)?.args,
    /** Net of every balance transaction: 0 means no credit is outstanding. */
    netBalance: () => balance.reduce((total, t) => total + t.amount, 0),
  };
}

/** A Stripe event envelope around `object`. */
export function stripeEvent(
  type: string,
  object: unknown,
  id = `evt_${type.replace(/\W/g, "_")}`,
): Stripe.Event {
  return { id, type, data: { object } } as unknown as Stripe.Event;
}
