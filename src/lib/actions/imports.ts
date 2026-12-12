"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { readWorkbook } from "@/lib/parsers/xlsx";
import { parseAbaNinja } from "@/lib/parsers/abaninja";
import { parseClockify, type Allocation } from "@/lib/parsers/clockify";
import { loadCapitalisation } from "@/lib/timesheets";
import { createDraftEntry } from "@/lib/actions/ledger";

import type { Result } from "@/lib/result";

async function finance() {
  const ctx = await requireUser();
  if (!isFinance(ctx.profile)) throw new Error("Finance role required");
  return ctx;
}

async function readUpload(form: FormData) {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) throw new Error("Choose an .xlsx file");
  if (!/\.xlsx$/i.test(file.name)) throw new Error("Only .xlsx files are supported (save the export as Excel workbook)");
  const bytes = Buffer.from(await file.arrayBuffer());
  return { name: file.name, bytes, sha256: createHash("sha256").update(bytes).digest("hex") };
}

async function insertInBatches(supabase: any, table: string, rows: object[], size = 1000) {
  for (let i = 0; i < rows.length; i += size) {
    const { error } = await supabase.from(table).insert(rows.slice(i, i + size));
    if (error) throw new Error(`${table}: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// AbaNinja
// ---------------------------------------------------------------------------

export async function importAbaNinja(form: FormData): Promise<
  Result<{ id: string; accounts: number; lines: number; newAccounts: number; warnings: string[] }>
> {
  try {
    const { supabase } = await finance();
    const entity_id = String(form.get("entity_id") ?? "");
    if (!entity_id) return { error: "Choose the company" };
    const upload = await readUpload(form);
    const parsed = parseAbaNinja(await readWorkbook(upload.bytes));
    if (parsed.accounts.length === 0) return { error: parsed.warnings[0] ?? "Nothing to import" };

    const { data: existing } = await supabase
      .from("aba_imports").select("id").eq("entity_id", entity_id).eq("sha256", upload.sha256).maybeSingle();
    if (existing) return { error: "This exact file was already imported" };

    const { data: imp, error } = await supabase
      .from("aba_imports")
      .insert({
        entity_id,
        filename: upload.name,
        sha256: upload.sha256,
        date_from: parsed.date_from,
        date_to: parsed.date_to,
        account_count: parsed.accounts.length,
        line_count: parsed.lines.length,
      })
      .select("id")
      .single();
    if (error) return { error: error.message };

    try {
      await insertInBatches(supabase, "aba_accounts", parsed.accounts.map((a) => ({ import_id: imp.id, ...a })));
      await insertInBatches(supabase, "aba_lines", parsed.lines.map((l) => ({ import_id: imp.id, ...l })));
    } catch (e: any) {
      await supabase.from("aba_imports").delete().eq("id", imp.id);
      return { error: e.message };
    }

    // Chart of accounts: add AbaNinja accounts the app does not have yet.
    // Existing accounts are never renamed silently.
    const { data: chart } = await supabase.from("accounts").select("number").eq("entity_id", entity_id);
    const have = new Set((chart ?? []).map((a: { number: string }) => a.number));
    const missing = parsed.accounts.filter((a) => !have.has(a.number));
    if (missing.length) {
      const { data: classes, error: cErr } = await supabase.rpc("swiss_account_classes", {
        p_numbers: missing.map((a) => a.number),
      });
      if (cErr) return { error: cErr.message };
      const classOf = new Map((classes as { number: string; class: string }[]).map((c) => [c.number, c.class]));
      const { error: aErr } = await supabase.from("accounts").insert(
        missing.map((a) => ({
          entity_id,
          number: a.number,
          name: a.name,
          class: classOf.get(a.number),
          currency: a.currency && a.currency !== "CHF" ? a.currency : null,
        }))
      );
      if (aErr) return { error: aErr.message };
    }

    revalidatePath("/ledger", "layout");
    return { id: imp.id, accounts: parsed.accounts.length, lines: parsed.lines.length, newAccounts: missing.length, warnings: parsed.warnings };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Draft an opening-balance entry from the balances AbaNinja carried forward. */
export async function createOpeningFromAbaNinja(import_id: string, entry_date: string): Promise<Result<{ id: string }>> {
  try {
    const { supabase } = await finance();
    const { data: imp } = await supabase.from("aba_imports").select("id, entity_id, filename").eq("id", import_id).single();
    if (!imp) return { error: "Import not found" };
    const { data: rows } = await supabase
      .from("aba_accounts").select("number, opening_cents").eq("import_id", import_id).neq("opening_cents", 0);
    const { data: chart } = await supabase
      .from("accounts").select("id, number, class").eq("entity_id", imp.entity_id);
    const byNumber = new Map((chart ?? []).map((a: any) => [a.number, a]));

    const lines = (rows ?? []).map((r: any) => {
      const acc = byNumber.get(r.number);
      if (!acc) throw new Error(`Account ${r.number} is missing from the chart`);
      return {
        account_id: acc.id,
        debit_cents: r.opening_cents > 0 ? r.opening_cents : 0,
        credit_cents: r.opening_cents < 0 ? -r.opening_cents : 0,
        description: `Opening balance ${r.number}`,
      };
    });
    const diff = lines.reduce((s, l) => s + l.debit_cents - l.credit_cents, 0);
    if (diff !== 0) return { error: `AbaNinja's opening balances do not balance (difference ${diff / 100}); check the export is complete` };

    return await createDraftEntry({
      entity_id: imp.entity_id,
      entry_date,
      description: `Opening balances carried forward from AbaNinja (${imp.filename})`,
      source: "opening",
      source_ref: `aba:${import_id}`,
      lines,
    });
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------------------------------------------------------------------------
// Clockify
// ---------------------------------------------------------------------------

export async function importClockify(form: FormData): Promise<
  Result<{ id: string; entries: number; hours: number; newMappings: number; warnings: string[] }>
> {
  try {
    const { supabase } = await finance();
    const entity_id = String(form.get("entity_id") ?? "");
    if (!entity_id) return { error: "Choose the company" };
    const upload = await readUpload(form);
    const parsed = parseClockify(await readWorkbook(upload.bytes));
    if (parsed.entries.length === 0) return { error: parsed.warnings[0] ?? "No time entries found" };

    const { data: existing } = await supabase
      .from("timesheet_imports").select("id").eq("entity_id", entity_id).eq("sha256", upload.sha256).maybeSingle();
    if (existing) return { error: "This exact file was already imported" };

    const { data: imp, error } = await supabase
      .from("timesheet_imports")
      .insert({
        entity_id,
        filename: upload.name,
        sha256: upload.sha256,
        date_from: parsed.date_from,
        date_to: parsed.date_to,
        row_count: parsed.entries.length,
        total_hours: parsed.total_hours,
      })
      .select("id")
      .single();
    if (error) return { error: error.message };

    try {
      await insertInBatches(supabase, "time_entries", parsed.entries.map((e) => ({ import_id: imp.id, ...e })));
    } catch (e: any) {
      await supabase.from("timesheet_imports").delete().eq("id", imp.id);
      return { error: e.message };
    }

    // Learn project treatment from the workbook's mapping table, never overriding a saved choice.
    let newMappings = 0;
    if (parsed.mapping.length) {
      const { data: known } = await supabase.from("timesheet_project_map").select("clockify_project").eq("entity_id", entity_id);
      const have = new Set((known ?? []).map((m: any) => m.clockify_project));
      const add = parsed.mapping.filter((m) => !have.has(m.project));
      if (add.length) {
        const { error: mErr } = await supabase.from("timesheet_project_map").insert(
          add.map((m) => ({ entity_id, clockify_project: m.project, allocation: m.allocation }))
        );
        if (mErr) return { error: mErr.message };
        newMappings = add.length;
      }
    }

    revalidatePath("/timesheets", "layout");
    return { id: imp.id, entries: parsed.entries.length, hours: parsed.total_hours, newMappings, warnings: parsed.warnings };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function saveProjectAllocation(entity_id: string, project: string, allocation: Allocation): Promise<Result> {
  try {
    const { supabase } = await finance();
    const { error } = await supabase
      .from("timesheet_project_map")
      .upsert({ entity_id, clockify_project: project, allocation, updated_at: new Date().toISOString() });
    if (error) return { error: error.message };
    revalidatePath("/timesheets", "layout");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function saveCostRate(input: {
  entity_id: string;
  user_email: string;
  display_name: string;
  valid_from: string;
  hourly_cost_cents: number;
}): Promise<Result> {
  try {
    const { supabase } = await finance();
    if (!(input.hourly_cost_cents > 0)) return { error: "Enter an hourly cost above zero" };
    const { error } = await supabase
      .from("employee_cost_rates")
      .upsert({ ...input, user_email: input.user_email.toLowerCase() }, { onConflict: "entity_id,user_email,valid_from" });
    if (error) return { error: error.message };
    revalidatePath("/timesheets", "layout");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function createCapitalisationEntry(import_id: string, entry_date: string): Promise<Result<{ id: string }>> {
  try {
    const { supabase } = await finance();
    const { imp, result } = await loadCapitalisation(supabase, import_id);
    if (imp.capitalisation_entry_id) return { error: "A capitalisation entry already exists for this import" };
    if (result.unmappedProjects.length) return { error: `Map these projects first: ${result.unmappedProjects.map((p) => p.project).join(", ")}` };
    if (result.totalCents <= 0) return { error: "Nothing to capitalise: no hours on internal development, or no hourly costs on file" };

    const { data: setting } = await supabase.from("settings").select("value").eq("key", "capitalisation_accounts").single();
    const nums = (setting?.value as { asset: string; income: string }) ?? { asset: "1740", income: "3611" };
    const { data: accs } = await supabase
      .from("accounts").select("id, number").eq("entity_id", imp.entity_id).in("number", [nums.asset, nums.income]);
    const asset = accs?.find((a: any) => a.number === nums.asset);
    const income = accs?.find((a: any) => a.number === nums.income);
    if (!asset || !income) return { error: `Accounts ${nums.asset} and ${nums.income} must exist (import the AbaNinja chart first)` };

    const avg = result.people.filter((p) => p.rate_source === "average").length;
    const desc =
      `Capitalised own development ${imp.date_from} – ${imp.date_to}: ${result.totalHours} h` +
      (avg ? ` (${avg} person(s) at the average rate)` : "");
    const created = await createDraftEntry({
      entity_id: imp.entity_id,
      entry_date,
      description: desc,
      source: "timesheet",
      source_ref: `clockify:${import_id}`,
      lines: [
        { account_id: asset.id, debit_cents: result.totalCents, credit_cents: 0, description: desc },
        { account_id: income.id, debit_cents: 0, credit_cents: result.totalCents, description: desc },
      ],
    });
    if ("id" in created && created.id) {
      await supabase.from("timesheet_imports").update({ capitalisation_entry_id: created.id }).eq("id", import_id);
    }
    revalidatePath("/timesheets", "layout");
    return created;
  } catch (e: any) {
    return { error: e.message };
  }
}
