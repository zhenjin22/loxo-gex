"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { balanceOf, type DraftLine } from "@/lib/ledger";

import type { Result } from "@/lib/result";

async function finance() {
  const ctx = await requireUser();
  if (!isFinance(ctx.profile)) throw new Error("Finance role required");
  return ctx;
}

function refresh() {
  revalidatePath("/ledger", "layout");
}

/** Create a draft entry. Posting is a separate step (and, for manual entries, a second person). */
export async function createDraftEntry(input: {
  entity_id: string;
  entry_date: string;
  description: string;
  source?: string;
  source_ref?: string | null;
  lines: DraftLine[];
}): Promise<Result<{ id: string }>> {
  try {
    const { supabase } = await finance();
    const lines = input.lines.filter((l) => l.account_id && (l.debit_cents > 0 || l.credit_cents > 0));
    if (lines.length < 2) return { error: "An entry needs at least two lines" };
    if (lines.some((l) => l.debit_cents > 0 && l.credit_cents > 0))
      return { error: "A line is either a debit or a credit, not both" };
    const { difference } = balanceOf(lines);
    if (difference !== 0) return { error: `Entry does not balance (difference ${difference / 100})` };
    if (!input.description.trim()) return { error: "A description is required" };

    const { data: entry, error } = await supabase
      .from("journal_entries")
      .insert({
        entity_id: input.entity_id,
        entry_date: input.entry_date,
        description: input.description.trim(),
        source: input.source ?? "manual",
        source_ref: input.source_ref ?? null,
      })
      .select("id")
      .single();
    if (error) return { error: error.message };

    const { error: lErr } = await supabase.from("journal_lines").insert(
      lines.map((l, i) => ({
        entry_id: entry.id,
        line_no: i + 1,
        account_id: l.account_id,
        debit_cents: l.debit_cents,
        credit_cents: l.credit_cents,
        description: l.description ?? "",
        project_id: l.project_id ?? null,
        cost_center_id: l.cost_center_id ?? null,
        vat_code: l.vat_code ?? null,
      }))
    );
    if (lErr) {
      await supabase.from("journal_entries").delete().eq("id", entry.id);
      return { error: lErr.message };
    }
    refresh();
    return { id: entry.id };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function postEntry(id: string): Promise<Result<{ entry_no: string }>> {
  try {
    const { supabase } = await finance();
    const { data, error } = await supabase.rpc("post_journal_entry", { p_entry: id });
    if (error) return { error: error.message };
    refresh();
    return { entry_no: data as string };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function reverseEntry(id: string, date: string, reason: string): Promise<Result<{ entry_no: string }>> {
  try {
    const { supabase } = await finance();
    const { data, error } = await supabase.rpc("reverse_journal_entry", { p_entry: id, p_date: date, p_reason: reason });
    if (error) return { error: error.message };
    refresh();
    return { entry_no: data as string };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function deleteDraft(id: string): Promise<Result> {
  try {
    const { supabase } = await finance();
    const { error } = await supabase.from("journal_entries").delete().eq("id", id).eq("status", "draft");
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function closeLedgerPeriod(entity_id: string, period: string, note: string): Promise<Result> {
  try {
    const { supabase } = await finance();
    const { error } = await supabase.rpc("close_period", { p_entity: entity_id, p_period: period, p_note: note || null });
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function reopenLedgerPeriod(entity_id: string, period: string, reason: string): Promise<Result> {
  try {
    const { supabase } = await finance();
    const { error } = await supabase.rpc("reopen_period", { p_entity: entity_id, p_period: period, p_reason: reason });
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function verifyChain(entity_id: string): Promise<Result<{ problems: { entry_no: string; problem: string }[] }>> {
  try {
    const { supabase } = await requireUser();
    const { data, error } = await supabase.rpc("verify_ledger_chain", { p_entity: entity_id });
    if (error) return { error: error.message };
    return { problems: (data as { entry_no: string; problem: string }[]) ?? [] };
  } catch (e: any) {
    return { error: e.message };
  }
}
