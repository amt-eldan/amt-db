/**
 * The currencies a purchase is priced in, and the one way they are spelled.
 *
 * Purchase orders used to be assumed dollars. They are not: some suppliers quote
 * euros or pounds, and a few are Israeli and quote shekels. An order in a currency
 * the code did not know was refused outright, which is how a euro purchase order
 * ended up with no buy price and no quantity on any of its lines.
 *
 * Shekels are the ledger's own currency and are never converted. Every other code
 * here has a Bank of Israel representative-rate series (RER_<code>_ILS), which is
 * what makes it convertible at all — adding a currency means checking that series
 * exists, nothing more.
 */

import type { OrderLine } from "@/db/schema";

/** Every currency the Bank of Israel publishes a representative rate for. */
export const FOREIGN_CURRENCIES = [
  "USD", "EUR", "GBP", "CHF", "JPY", "CAD", "AUD",
  "SEK", "NOK", "DKK", "ZAR", "JOD", "EGP", "LBP",
] as const;
export type ForeignCurrency = (typeof FOREIGN_CURRENCIES)[number];

/** The ones worth keeping a reference rate warm for (see refreshReferenceRates). */
export const COMMON_CURRENCIES = ["USD", "EUR", "GBP"] as const satisfies readonly ForeignCurrency[];

export const PURCHASE_CURRENCIES = [...FOREIGN_CURRENCIES, "ILS"] as const;
export type PurchaseCurrency = (typeof PURCHASE_CURRENCIES)[number];

export const CURRENCY_SYMBOLS: Record<PurchaseCurrency, string> = {
  USD: "$",
  EUR: "€",
  GBP: "£",
  CHF: "CHF ",
  JPY: "¥",
  CAD: "C$",
  AUD: "A$",
  SEK: "SEK ",
  NOK: "NOK ",
  DKK: "DKK ",
  ZAR: "ZAR ",
  JOD: "JOD ",
  EGP: "EGP ",
  LBP: "LBP ",
  ILS: "₪",
};

export const CURRENCY_LABELS: Record<PurchaseCurrency, string> = {
  USD: "דולר",
  EUR: "יורו",
  GBP: "ליש\"ט",
  CHF: "פרנק שוויצרי",
  JPY: "ין יפני",
  CAD: "דולר קנדי",
  AUD: "דולר אוסטרלי",
  SEK: "כתר שוודי",
  NOK: "כתר נורווגי",
  DKK: "כתר דני",
  ZAR: "ראנד",
  JOD: "דינר ירדני",
  EGP: "לירה מצרית",
  LBP: "לירה לבנונית",
  ILS: "שקל",
};

export function isForeignCurrency(value: unknown): value is ForeignCurrency {
  return typeof value === "string" && (FOREIGN_CURRENCIES as readonly string[]).includes(value);
}

export function isPurchaseCurrency(value: unknown): value is PurchaseCurrency {
  return typeof value === "string" && (PURCHASE_CURRENCIES as readonly string[]).includes(value);
}

/**
 * A currency as it turns up on paper — code, symbol, English or Hebrew word —
 * reduced to its code, or null for anything that is not one of ours. Null is an
 * answer: a price in an unknown currency is reported, never guessed at.
 */
export function normalizeCurrency(raw: string | null | undefined): PurchaseCurrency | null {
  if (!raw) return null;
  const t = raw.trim().toLowerCase().replace(/\s+/g, " ").replace(/\.$/, "");
  if (/^(usd|us\$|\$|us dollars?|dollars?|דולר|דולרים|דולר ארה"ב)$/.test(t)) return "USD";
  if (/^(eur|€|euros?|יורו)$/.test(t)) return "EUR";
  if (/^(gbp|£|pounds?|pounds? sterling|sterling|stg|ליש"ט|לישט|לירה שטרלינג|ליש״ט|פאונד|פאונדים)$/.test(t)) {
    return "GBP";
  }
  if (/^(ils|nis|₪|shekels?|new israeli shekels?|שקל|שקלים|ש"ח|ש״ח|שח)$/.test(t)) return "ILS";
  const code = t.toUpperCase();
  return isPurchaseCurrency(code) ? code : null;
}

/**
 * What has to be undone when a line's foreign price is about to change — its
 * amount or its currency — so the shekel figure and the rate beside it keep
 * describing the price they sit next to.
 *
 * A conversion is a fact about one amount in one currency. When either moves:
 *  - a shekel figure the app converted (`boi`) is cleared with its rate, so the
 *    new price is converted afresh instead of the old figure standing for it;
 *  - any other shekel figure stays — one a person typed, or one printed on our own
 *    shekel purchase order (`document`), which no foreign figure typed beside it
 *    overrides. Only a rate that no longer belongs to the price's currency goes,
 *    so nothing (the PO comparison above all) divides euros by a dollar rate.
 *    (A foreign *purchase order* replacing a shekel reading of the same order is a
 *    different event, handled where it happens — see po-write.)
 */
export function staleConversionFields(
  line: Pick<OrderLine, "buyPriceForeign" | "buyCurrency" | "buyPrice" | "fxRateSource">,
  amount: string | null,
  currency: string | null,
): Record<string, unknown> {
  const sameAmount = String(line.buyPriceForeign ?? "") === String(amount ?? "");
  const sameCurrency = (line.buyCurrency ?? "USD") === (currency ?? "USD");
  if (sameAmount && sameCurrency) return {};
  const appMadeShekels = line.buyPrice == null || line.fxRateSource === "boi";
  if (appMadeShekels) {
    return { buyPrice: null, fxRate: null, fxRateDate: null, fxRateSource: null };
  }
  return sameCurrency ? {} : { fxRate: null, fxRateDate: null };
}
