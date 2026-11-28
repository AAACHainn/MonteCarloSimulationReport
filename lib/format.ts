import { defaultLocale } from "./i18n";

export function formatInteger(value: number) {
  return new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 0 }).format(value);
}

export function formatMoney(value: number, currency = "USD") {
  try { return new Intl.NumberFormat(defaultLocale, {
    style: "currency",
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value); }
  catch { return `${formatNumber(value)} ${currency}`; }
}

export function formatNumber(value: number) {
  return new Intl.NumberFormat(defaultLocale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value);
}

export function formatJournalTotal(value: number, currency?: string) {
  const belowDisplayPrecision = value > 0 && value < 0.005;
  const amount = belowDisplayPrecision ? 0.01 : value;
  const formatted = currency ? formatMoney(amount, currency) : formatNumber(amount);
  return belowDisplayPrecision ? `< ${formatted}` : formatted;
}

export function formatQuantity(value: number) {
  return new Intl.NumberFormat(defaultLocale, { maximumFractionDigits: 8 }).format(value);
}

export function formatPercent(value: number) {
  return `${formatNumber(value)}%`;
}
