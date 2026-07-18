// Amounts are integer cents everywhere. Display uses Swiss formatting: 1'234.50

export const VAT_RATES = [
  { value: 8.1, label: "8.1% standard" },
  { value: 2.6, label: "2.6% reduced" },
  { value: 3.8, label: "3.8% lodging" },
  { value: 0, label: "0%" },
] as const;

export function formatCents(cents: number | null | undefined, currency?: string): string {
  if (cents == null) return "—";
  const sign = cents < 0 ? "-" : "";
  const abs = Math.abs(cents);
  const francs = Math.floor(abs / 100);
  const rappen = String(abs % 100).padStart(2, "0");
  const grouped = francs.toString().replace(/\B(?=(\d{3})+(?!\d))/g, "'");
  return `${currency ? currency + " " : ""}${sign}${grouped}.${rappen}`;
}

/** Parse user input like "1'234.50", "1 234,50", "1234.5" into cents. Null if invalid. */
export function parseAmountToCents(input: string): number | null {
  const cleaned = input.replace(/['  ]/g, "").replace(",", ".").trim();
  if (!cleaned || !/^-?\d+(\.\d{1,2})?$/.test(cleaned)) return null;
  return Math.round(parseFloat(cleaned) * 100);
}

export function centsToInput(cents: number | null | undefined): string {
  if (cents == null) return "";
  return (cents / 100).toFixed(2);
}

/** VAT is included in gross: net = gross / (1 + r), vat = gross - net. */
export function computeVat(grossCents: number, vatRate: number): { net: number; vat: number } {
  const net = Math.round(grossCents / (1 + vatRate / 100));
  return { net, vat: grossCents - net };
}
