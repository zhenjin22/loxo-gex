"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";

function refresh() {
  revalidatePath("/reconcile");
  revalidatePath("/");
  revalidatePath("/close");
}

/**
 * "This was me" — take ownership of a line that has no spender yet.
 * Since 0006 only the cardholder (or finance) can see such a line, so this is
 * the edge case of a card with no holder, or a line handed back by finance.
 */
export async function claimLine(id: string) {
  try {
    const { supabase, user } = await requireUser();
    const { error } = await supabase
      .from("statement_lines")
      .update({ spender_id: user.id })
      .eq("id", id)
      .is("spender_id", null);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Cardholder or finance assigns a line to a person (RLS enforces who may). */
export async function assignLine(id: string, spenderId: string | null) {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase
      .from("statement_lines")
      .update({ spender_id: spenderId })
      .eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function reconcileLine(
  id: string,
  input: {
    receipt_file_path: string;
    expense_type_id: string;
    cost_center_id: string | null;
    vat_rate: number;
  }
) {
  try {
    const { supabase, user } = await requireUser();
    const { error } = await supabase
      .from("statement_lines")
      .update({
        ...input,
        status: "matched",
        justification: null,
        matched_at: new Date().toISOString(),
        matched_by: user.id,
      })
      .eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Never block: no receipt, but a short justification is required. */
export async function markNoReceipt(
  id: string,
  input: {
    justification: string;
    expense_type_id: string | null;
    cost_center_id: string | null;
    vat_rate: number | null;
  }
) {
  try {
    if (!input.justification.trim()) return { error: "Justification is required" };
    const { supabase, user } = await requireUser();
    const { error } = await supabase
      .from("statement_lines")
      .update({
        ...input,
        status: "no_receipt",
        matched_at: new Date().toISOString(),
        matched_by: user.id,
      })
      .eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Receipt-first flow: find candidate lines with same amount ± CHF 0.05 and date within ± 5 days. */
export async function suggestLines(amountCents: number, date: string) {
  try {
    const { supabase, user } = await requireUser();
    const from = new Date(date);
    from.setDate(from.getDate() - 5);
    const to = new Date(date);
    to.setDate(to.getDate() + 5);
    const abs = Math.abs(amountCents);
    const { data, error } = await supabase
      .from("statement_lines")
      .select("id, txn_date, description, amount_cents, currency, status, spender_id, statement:statements(card:cards(label, last4))")
      .eq("status", "unmatched")
      .eq("locked", false)
      .gte("txn_date", from.toISOString().slice(0, 10))
      .lte("txn_date", to.toISOString().slice(0, 10));
    if (error) return { error: error.message };
    const matches = (data ?? []).filter(
      (l: any) =>
        Math.abs(Math.abs(l.amount_cents) - abs) <= 5 &&
        (l.spender_id === user.id || l.spender_id === null)
    );
    return { lines: matches };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function unlockLine(id: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    const { error } = await supabase
      .from("statement_lines")
      .update({ locked: false })
      .eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}
