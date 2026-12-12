// Capitalisation of own software development from timesheets.
//   hours on projects mapped "internal_development" × the person's hourly cost
//   → Dr 1740 Logiciels développés en interne / Cr 3611 Produit pour production interne

import type { Allocation } from "./parsers/clockify";

export type TimeRow = { project: string; user_name: string; user_email: string | null; hours: number };
export type Rate = { user_email: string; display_name: string; hourly_cost_cents: number };

export type PersonLine = {
  user_email: string;
  user_name: string;
  hours: number;
  rate_cents: number | null;     // null = no rate on file
  rate_source: "own" | "average" | "none";
  amount_cents: number;
};

export type CapitalisationResult = {
  byAllocation: Record<Allocation | "unmapped", number>;
  unmappedProjects: { project: string; hours: number }[];
  people: PersonLine[];
  averageRateCents: number | null;
  totalHours: number;
  totalCents: number;
};

export function computeCapitalisation(
  rows: TimeRow[],
  mapping: Map<string, Allocation>,
  rates: Rate[],
  missingRate: "average" | "exclude" = "average"
): CapitalisationResult {
  const byAllocation: CapitalisationResult["byAllocation"] = {
    external_project: 0, internal_development: 0, management: 0, other: 0, unmapped: 0,
  };
  const unmapped = new Map<string, number>();
  const hoursByPerson = new Map<string, { name: string; hours: number }>();

  for (const r of rows) {
    const alloc = mapping.get(r.project);
    if (!alloc) {
      byAllocation.unmapped += r.hours;
      unmapped.set(r.project, (unmapped.get(r.project) ?? 0) + r.hours);
      continue;
    }
    byAllocation[alloc] += r.hours;
    if (alloc !== "internal_development") continue;
    const key = (r.user_email ?? r.user_name).toLowerCase();
    const p = hoursByPerson.get(key) ?? { name: r.user_name, hours: 0 };
    p.hours += r.hours;
    hoursByPerson.set(key, p);
  }

  const rateByEmail = new Map(rates.map((r) => [r.user_email.toLowerCase(), r.hourly_cost_cents]));
  const known = rates.map((r) => r.hourly_cost_cents);
  const average = known.length ? Math.round(known.reduce((a, b) => a + b, 0) / known.length) : null;

  const people: PersonLine[] = [...hoursByPerson].map(([email, p]) => {
    const own = rateByEmail.get(email);
    const hours = round2(p.hours);
    if (own != null) return { user_email: email, user_name: p.name, hours, rate_cents: own, rate_source: "own", amount_cents: Math.round(hours * own) };
    if (missingRate === "average" && average != null)
      return { user_email: email, user_name: p.name, hours, rate_cents: average, rate_source: "average", amount_cents: Math.round(hours * average) };
    return { user_email: email, user_name: p.name, hours, rate_cents: null, rate_source: "none", amount_cents: 0 };
  });
  people.sort((a, b) => b.amount_cents - a.amount_cents);

  for (const k of Object.keys(byAllocation) as (keyof typeof byAllocation)[]) byAllocation[k] = round2(byAllocation[k]);
  return {
    byAllocation,
    unmappedProjects: [...unmapped].map(([project, hours]) => ({ project, hours: round2(hours) })).sort((a, b) => b.hours - a.hours),
    people,
    averageRateCents: average,
    totalHours: round2(people.reduce((s, p) => s + p.hours, 0)),
    totalCents: people.reduce((s, p) => s + p.amount_cents, 0),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;
