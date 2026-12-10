export const EXPERIENCE = {
  none: "Без опыта",
  underOne: "Менее 1 года",
  oneToThree: "От 1 года до 3 лет",
  threePlus: "От 3 лет",
} as const;

export const TRANSPORT = { yes: "Есть", no: "Нет" } as const;

export const TARIFF_KIND = {
  hour: "За час",
  event: "За мероприятие",
  order: "За обработку заказа",
  percent: "Процент от заказа",
  mixed: "Фиксированная сумма плюс процент",
} as const;

export const MAX_STAFF_AMOUNT = 100_000_000_00;
export const STAFF_NOTE_MAX = 2_000;
export const STAFF_STYLE_MAX = 60;
export const STAFF_STYLE_LIMIT = 40;

export type Tariff =
  | { kind: "hour" | "event" | "order"; kopecks: number }
  | { kind: "percent"; basisPoints: number }
  | { kind: "mixed"; kopecks: number; basisPoints: number };

export interface AgencyStaffProfile {
  revision: number;
  experience: keyof typeof EXPERIENCE | null;
  transport: keyof typeof TRANSPORT | null;
  styles: string[];
  note: string;
  tariff: Tariff | null;
}

export interface StaffStyle { id: string; name: string }
export interface StaffDetails {
  uid: string;
  avatar: string | null;
  experienceSince: string | null;
  profile: AgencyStaffProfile;
}
export interface StaffDirectory { members: StaffDetails[]; styles: StaffStyle[] }

export const emptyStaffProfile: AgencyStaffProfile = {
  revision: 0, experience: null, transport: null, styles: [], note: "", tariff: null,
};

const rubles = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });

export function tariffLabel(tariff: Tariff | null): string {
  if (!tariff) return "Тариф не установлен";
  const amount = "kopecks" in tariff ? `${rubles.format(tariff.kopecks / 100)} ₽` : "";
  const percent = "basisPoints" in tariff ? `${rubles.format(tariff.basisPoints / 100)}%` : "";
  if (tariff.kind === "mixed") return `${amount} + ${percent}`;
  if (tariff.kind === "percent") return `${percent} от заказа`;
  return `${amount} ${TARIFF_KIND[tariff.kind].toLowerCase()}`;
}

/** Рубли или процент в десятичной записи, без арифметики с дробным числом. */
export function toHundredths(text: string): number | null {
  const parts = /^(\d{1,10})(?:[,.](\d{1,2}))?$/.exec(text.trim());
  return parts ? Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0")) : null;
}

export function experienceFromDate(date: string | null, today: string): keyof typeof EXPERIENCE | null {
  if (!date) return null;
  const anniversary = (years: number) => `${Number(date.slice(0, 4)) + years}${date.slice(4)}`;
  return today >= anniversary(3) ? "threePlus" : today >= anniversary(1) ? "oneToThree" : "underOne";
}
