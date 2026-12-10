import "../../site/js/pricing.js";
import type { FinanceCatalog, PriceQuote, PriceSelection } from "../../src/core/finance";
import type { EventProgram } from "../../src/core/eventProgram";

interface SiteProgram { pkg: string; tier?: number; weekend?: boolean; date?: string | null; extras: string[]; addons: string[]; ext?: number }
interface SiteBundle {
  id: string; name: string; price: number; time: string; minutes?: number; guests?: string; maxGuests?: number; compare?: boolean;
  calc: SiteProgram;
}
interface SitePricing {
  TIERS: number[];
  PACKAGES: { id: string; name: string }[];
  TURNKEY: { id: string; name: string };
  BUNDLES: SiteBundle[];
  BUNDLE_TIER: number;
  EXTENSIONS: { label: string; price: number; hours: number }[];
  ADDONS: { id: string; label: string; price: number }[];
  LEVELS: { id: string; name: string }[];
  MAX_EXTRAS: number;
  calcPrice(program: SiteProgram): {
    individual: boolean;
    weekend: boolean;
    season: object | null;
    hint: string;
    travel: number;
    hours: { min: number; max: number };
    totals: { id: string; price: number }[];
  };
}

const prices = (globalThis as typeof globalThis & { JoyPricing: SitePricing }).JoyPricing;
const formats = [...prices.PACKAGES, prices.TURNKEY].map(({ id, name }) => ({ id, name }));

export const financeCatalog: FinanceCatalog = {
  formats, bundles: prices.BUNDLES.map(({ id, name, price, maxGuests }) => ({ id, name, price: price * 100, maxGuests })),
  addons: prices.ADDONS.map(({ id, label }) => ({ id, name: label })),
  levels: prices.LEVELS.map(({ id, name }) => ({ id, name })), tiers: prices.TIERS,
  extensions: prices.EXTENSIONS.map(({ label, hours }, index) => ({ id: String(index), name: label, hours })),
  maxExtras: prices.MAX_EXTRAS,
};

export function selectionForEvent(program: EventProgram | null, day: string, guests: number | null): PriceSelection | null {
  if (!program?.formats.length) return null;
  const found = program.formats.map((name) => formats.find((option) => option.name === name)?.id).filter((id): id is string => !!id);
  const id = found[0];
  if (!id) return null;
  const tier = guests === null ? -1 : prices.TIERS.findIndex((limit) => guests <= limit);
  return {
    kind: "program", id, day, tier: guests === null ? prices.TIERS.length : tier < 0 ? prices.TIERS.length : tier,
    level: "standard", weekend: false, extras: found.slice(1),
    addons: prices.ADDONS.filter((addon) => program.addons.includes(addon.label)).map((addon) => addon.id),
    extension: Math.max(0, prices.EXTENSIONS.findIndex((item) => item.label.replace(/^\+/, "") === program.extension)),
  };
}

export function financeQuote(selection: PriceSelection): PriceQuote | null {
  const { kind, id, day, tier, level, weekend } = selection;
  if (kind === "addon") {
    const addon = prices.ADDONS.find((value) => value.id === id);
    if (!addon) return null;
    const base = id === "far" ? prices.calcPrice({ pkg: "turnkey", date: day, extras: [], addons: [] }).travel : addon.price;
    return { title: addon.label, standard: base * 100, includes: [`addon:${id}`], detail: "Цена отдельной услуги по справочнику сайта", minutes: null };
  }
  if (kind === "extension") {
    const ext = prices.EXTENSIONS.find((_, index) => String(index) === id && index !== 0);
    return ext ? { title: `Продление ${ext.label}`, standard: ext.price * 100, includes: ["extension"], detail: "Цена отдельного продления по справочнику сайта", minutes: ext.hours * 60 } : null;
  }
  const bundle = kind === "bundle" ? prices.BUNDLES.find((value) => value.id === id) : undefined;
  if (kind === "bundle" && !bundle) return null;
  const format = formats.find((value) => value.id === (bundle?.calc.pkg ?? id));
  if (!format || tier > prices.TIERS.length || !prices.LEVELS.some((value) => value.id === level)) return null;
  const extras = bundle?.calc.extras ?? selection.extras;
  const addons = bundle?.calc.addons ?? selection.addons;
  const extension = bundle ? 0 : selection.extension;
  if (extras.includes(format.id) || extras.some((extra) => !prices.PACKAGES.some((p) => p.id === extra)) ||
      addons.some((addon) => !prices.ADDONS.some((a) => a.id === addon)) || !prices.EXTENSIONS[extension]) return null;
  const result = prices.calcPrice({ pkg: format.id, tier, weekend, extras, addons, ext: extension, date: day });
  const bundleGuestsMatch = bundle?.maxGuests === undefined ? tier <= prices.BUNDLE_TIER
    : selection.guests != null && selection.guests > 0 && selection.guests <= bundle.maxGuests;
  const useBundlePrice = bundle && bundleGuestsMatch && level === "standard" && !result.weekend && !result.season;
  const quoted = useBundlePrice ? bundle.price : result.totals.find((value) => value.id === level)?.price;
  const components = [`format:${format.id}`, ...extras.map((extra) => `format:${extra}`), ...addons.map((addon) => `addon:${addon}`)];
  if (extension) components.push("extension");
  const detail = useBundlePrice ? `Витрина сайта · ${bundle.guests ?? `до ${prices.TIERS[prices.BUNDLE_TIER]} гостей`} · ${bundle.time}`
    : result.individual || (bundle?.compare === false && !useBundlePrice)
      ? "Цена определяется индивидуально"
      : result.hint || (bundle ? "Цена программы по условиям калькулятора сайта" : "По калькулятору сайта");
  return {
    title: bundle?.name ?? format.name,
    standard: quoted === undefined || (bundle?.compare === false && !useBundlePrice) ? null : quoted * 100,
    includes: components, detail,
    minutes: useBundlePrice ? bundle.minutes ?? result.hours.max * 60 : bundle?.compare === false ? null : result.hours.max * 60,
  };
}
