// Server-side loader for the capitalisation of one timesheet import.
// Not a server action: it takes the caller's Supabase client.

import { computeCapitalisation } from "@/lib/capitalisation";
import type { Allocation } from "@/lib/parsers/clockify";

/** Load everything needed to show or book the capitalisation of one timesheet import. */
export async function loadCapitalisation(supabase: any, import_id: string) {
  const { data: imp } = await supabase.from("timesheet_imports").select("*").eq("id", import_id).single();
  if (!imp) throw new Error("Import not found");
  const entries: any[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await supabase
      .from("time_entries").select("project, user_name, user_email, hours")
      .eq("import_id", import_id).range(from, from + 999);
    entries.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const { data: map } = await supabase.from("timesheet_project_map").select("clockify_project, allocation").eq("entity_id", imp.entity_id);
  const { data: rates } = await supabase
    .from("employee_cost_rates").select("user_email, display_name, valid_from, hourly_cost_cents")
    .eq("entity_id", imp.entity_id).lte("valid_from", imp.date_to ?? "9999-12-31").order("valid_from");
  // latest rate valid at the end of the period, per person
  const latest = new Map<string, any>();
  for (const r of rates ?? []) latest.set(r.user_email, r);
  const mapping = new Map<string, Allocation>((map ?? []).map((m: any) => [m.clockify_project, m.allocation]));
  return { imp, mapping, rates: [...latest.values()], result: computeCapitalisation(entries, mapping, [...latest.values()]) };
}

