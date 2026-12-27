// The price list on /services. Everything on that page is typed here: change the words and the amounts in this file.
//
// THESE PRICES ARE SAMPLES, not real offers. When the real ones are in, set SAMPLE_PRICES to false: that removes the "Sample prices" note,
// lets search engines list the page, and shows it on the live site too (see SERVICES_ENABLED in lib/features.ts).
export const SAMPLE_PRICES: boolean = true;

export interface ServicePackage { name: string; summary: string; includes: string[]; price: number; tone: "mint" | "sky" | "cream" }
export interface ServiceAddOn { name: string; price: number }

export const PACKAGES: ServicePackage[] = [
  { name: "Registration", summary: "For fans who already have a venue and kits", price: 3500, tone: "mint", includes: ["Event page", "Online sign-up form", "GCash receipt checking", "QR tickets"] },
  { name: "Registration + kits", summary: "For cupsleeve events with up to 30 guests", price: 8500, tone: "sky", includes: ["Everything in Registration", "Event poster", "Printed cupsleeves", "Printed photocards"] },
  { name: "Full event", summary: "We run it with you from planning to the day", price: 15000, tone: "cream", includes: ["Everything in Registration + kits", "Venue coordination", "Event-day team", "Online sale of extra kits"] },
];

export const ADD_ONS: ServiceAddOn[] = [
  { name: "10 extra kits", price: 1200 },
  { name: "Poster only", price: 800 },
  { name: "Online kit shop", price: 1500 },
  { name: "Check-in team", price: 1000 },
];

export const NOT_INCLUDED = "Venue rental, food and drinks are not included.";
export const CONTACT_URL = "https://www.facebook.com/TeenfreshPH";

/** Whole pesos, with a comma: 15000 is "₱15,000". */
export const wholePeso = (n: number) => `₱${n.toLocaleString("en-PH", { maximumFractionDigits: 0 })}`;
