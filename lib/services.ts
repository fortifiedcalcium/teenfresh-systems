import { supabase } from "./supabaseClient";

// The price list on /services. An admin edits it on Admin > Events > Price list (table service_settings, migration 039).
export interface ServicePackage { name: string; summary: string; includes: string[]; price: number | null }
export interface ServiceAddOn { name: string; price: number | null }
export interface PriceList { packages: ServicePackage[]; add_ons: ServiceAddOn[]; not_included: string | null }

export const CONTACT_URL = "https://www.facebook.com/TeenfreshPH";
export const MAX_PACKAGES = 8;
export const MAX_ADD_ONS = 20;
export const NAME_MAX = 80;
export const SUMMARY_MAX = 160;
export const INCLUDES_MAX = 1000;
export const NOT_INCLUDED_MAX = 300;

/** Pesos with a comma, and centavos only when there are some: "₱15,000", "₱99.50". Without a price yet: "₱0". */
export const servicePeso = (n: number | null) => { const v = n || 0; return `₱${v.toLocaleString("en-PH", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })}`; };

/** The published price list, or null: not published, or migration 039 has not run yet. */
export async function fetchPriceList(): Promise<PriceList | null> {
  const { data, error } = await supabase.from("service_settings").select("packages,add_ons,not_included").eq("published", true).maybeSingle();
  return error || !data ? null : (data as PriceList);
}

/** What the admin types: "included" is one item per line, and a price is text until it is saved. */
export interface PackageForm { name: string; summary: string; includes: string; price: string | number }
export interface AddOnForm { name: string; price: string | number }
const toPrice = (v: string | number): number | null => { const s = String(v ?? "").replace(/[₱,\s]/g, ""); if (!s) return null; const n = Number(s); return Number.isFinite(n) ? Math.round(n * 100) / 100 : NaN; };
export const packageToForm = (p: ServicePackage): PackageForm => ({ name: p.name || "", summary: p.summary || "", includes: (p.includes || []).join("\n"), price: p.price ?? "" });
export const packageFromForm = (f: PackageForm): ServicePackage => ({ name: f.name.trim(), summary: f.summary.trim(), includes: f.includes.split("\n").map((l) => l.trim()).filter(Boolean), price: toPrice(f.price) });
export const addOnFromForm = (f: AddOnForm): ServiceAddOn => ({ name: f.name.trim(), price: toPrice(f.price) });

/** The first problem with the price list, or "" when it can be saved. Prices may stay empty until it is shown on the site. */
export function validatePriceList(l: PriceList, publish: boolean): string {
  const all = [...l.packages.map((x, i) => ({ ...x, what: x.name || `Package ${i + 1}` })), ...l.add_ons.map((x, i) => ({ ...x, what: x.name || `Add-on ${i + 1}` }))];
  for (const x of all) {
    if (!x.name) return `${x.what} needs a name.`;
    if (x.price !== null && !(x.price > 0 && x.price <= 10_000_000)) return `The price of "${x.what}" must be a number above 0, like 3500.`;
  }
  if (!publish) return "";
  if (!l.packages.length) return "Add at least one package before showing the price list on the site.";
  const missing = all.find((x) => x.price === null);
  return missing ? `Add a price for "${missing.what}" before showing the price list on the site.` : "";
}
