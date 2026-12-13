"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { prepareCardEntries } from "@/lib/actions/card-statements";
import { lastDayOfMonth } from "@/lib/card-statement";

/**
 * Close a month. For the card that means, in order:
 *   1. the statement that covers the month's last day is imported
 *      (charges of 23.–31. come on next month's statement);
 *   2. the month's card entries are brought up to date with the receipts
 *      that came in (drafts are rebuilt only where something changed);
 *   3. every card entry of the month is posted, i.e. keyed into AbaNinja;
 *   4. the month's card lines are locked; lines still without receipt need a
 *      written reason, kept with the close.
 * Then purchases and expense claims of the month are locked as before.
 */
export async function closeMonth(
  period: string,
  overrideReason?: string
): Promise<{ error?: string; code?: "not_covered" | "post_first" | "unmatched"; closed_lines?: number }> {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (!/^\d{4}-\d{2}$/.test(period)) return { error: "Invalid period" };

    const { data: already } = await supabase.from("month_closes").select("period").eq("period", period).maybeSingle();
    if (already) return { error: `${period} is already closed` };

    const { data: cut } = await supabase.from("settings").select("value").eq("key", "card_cutoff").maybeSingle();
    const cutoff = { start: ((cut?.value as any)?.start as string) ?? "2026-10-01" };
    const monthEnd = lastDayOfMonth(period);
    let lockedLines = 0;
    let unmatched = 0;
    let entryNos: string[] = [];

    if (monthEnd >= cutoff.start) {
      const { data: imports } = await supabase
        .from("card_statement_imports")
        .select("id, statement_date")
        .eq("status", "imported")
        .gte("statement_date", `${period}-01`)
        .order("statement_date");
      if (!(imports ?? []).some((i) => i.statement_date > monthEnd))
        return {
          code: "not_covered",
          error: `The card statement after ${monthEnd.split("-").reverse().join(".")} is not imported yet. Charges of the last days of the month are on it.`,
        };

      for (const imp of imports ?? []) {
        const r = await prepareCardEntries(imp.id);
        if (r.error !== undefined) return { error: `Statement ${imp.statement_date}: ${r.error}` };
      }

      const { data: entries } = await supabase
        .from("journal_entries")
        .select("id, status, entry_no")
        .eq("source", "card")
        .eq("period", period)
        .in("status", ["draft", "posted"]);
      const drafts = (entries ?? []).filter((e) => e.status === "draft");
      if (drafts.length)
        return {
          code: "post_first",
          error: `Entries are up to date. ${drafts.length} card entr${drafts.length === 1 ? "y waits" : "ies wait"} to be keyed into AbaNinja and posted (slips below); then close again.`,
        };
      const ids = (entries ?? []).map((e) => e.id);
      entryNos = (entries ?? []).map((e) => e.entry_no ?? "").filter(Boolean);

      if (ids.length) {
        const { count } = await supabase
          .from("statement_lines")
          .select("id", { count: "exact", head: true })
          .in("journal_entry_id", ids)
          .eq("status", "unmatched");
        unmatched = count ?? 0;
        if (unmatched > 0 && !overrideReason?.trim())
          return { code: "unmatched", error: `${unmatched} card charge(s) of ${period} still have no receipt. Give a reason to close anyway.` };

        const { data: locked, error: lockErr } = await supabase
          .from("statement_lines")
          .update({ locked: true })
          .in("journal_entry_id", ids)
          .select("statement_id");
        if (lockErr) return { error: lockErr.message };
        lockedLines = locked?.length ?? 0;

        // a statement is closed once none of its lines is open any more
        const stmtIds = [...new Set((locked ?? []).map((l) => l.statement_id))];
        for (const sid of stmtIds) {
          const { count: openLeft } = await supabase
            .from("statement_lines")
            .select("id", { count: "exact", head: true })
            .eq("statement_id", sid)
            .eq("locked", false);
          if (!openLeft) await supabase.from("statements").update({ status: "closed" }).eq("id", sid);
        }
      }
    }

    // purchases of the period (by invoice date): paid -> closed; everything locked
    const monthStart = `${period}-01`;
    const [y, m] = period.split("-").map(Number);
    const nextMonth = `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;

    const { error: pErr } = await supabase
      .from("purchases")
      .update({ locked: true, accounting_period: period })
      .gte("invoice_date", monthStart)
      .lt("invoice_date", nextMonth);
    if (pErr) return { error: pErr.message };

    const { error: cErr } = await supabase
      .from("purchases")
      .update({ status: "closed" })
      .eq("accounting_period", period)
      .eq("status", "paid");
    if (cErr) return { error: cErr.message };

    // expense claims of the period (by note date): lock + stamp, then paid -> closed.
    // Drafts are excluded: a draft is not an accounting document yet, and locking
    // it would trap the employee out of their own unfinished note.
    const { error: ecErr } = await supabase
      .from("expense_claims")
      .update({ locked: true, accounting_period: period })
      .gte("note_date", monthStart)
      .lt("note_date", nextMonth)
      .neq("status", "draft");
    if (ecErr) return { error: ecErr.message };

    const { error: ecCloseErr } = await supabase
      .from("expense_claims")
      .update({ status: "closed" })
      .eq("accounting_period", period)
      .eq("status", "paid");
    if (ecCloseErr) return { error: ecCloseErr.message };

    revalidatePath("/close");
    revalidatePath("/reconcile");
    revalidatePath("/purchases");
    revalidatePath("/expenses");
    revalidatePath("/to-pay");
    revalidatePath("/exports");

    const { error: mcErr } = await supabase.from("month_closes").insert({
      period,
      unmatched_lines: unmatched,
      override_reason: unmatched ? overrideReason!.trim() : null,
      card_entries: entryNos,
    });
    if (mcErr) return { error: mcErr.message };
    revalidatePath("/statements", "layout");
    return { closed_lines: lockedLines };
  } catch (e: any) {
    return { error: e.message };
  }
}

/**
 * Reopen a closed month (audit-logged). Posted entries stay posted: a
 * correction is a reversal in Books. The reason is written to the close
 * record before it is removed, so the audit log carries it.
 */
export async function reopenMonth(period: string, reason: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (!reason?.trim()) return { error: "A reason is required" };

    const { data: entries } = await supabase
      .from("journal_entries")
      .select("id")
      .eq("source", "card")
      .eq("period", period);
    const ids = (entries ?? []).map((e) => e.id);
    if (ids.length) {
      const { data: lines } = await supabase
        .from("statement_lines")
        .update({ locked: false })
        .in("journal_entry_id", ids)
        .select("statement_id");
      const stmtIds = [...new Set((lines ?? []).map((l) => l.statement_id))];
      if (stmtIds.length) await supabase.from("statements").update({ status: "open" }).in("id", stmtIds);
    }
    await supabase
      .from("purchases")
      .update({ locked: false, accounting_period: null })
      .eq("accounting_period", period);
    await supabase
      .from("expense_claims")
      .update({ locked: false, accounting_period: null })
      .eq("accounting_period", period);

    await supabase.from("month_closes").update({ override_reason: `Reopened: ${reason.trim()}` }).eq("period", period);
    await supabase.from("month_closes").delete().eq("period", period);

    revalidatePath("/close");
    revalidatePath("/expenses");
    revalidatePath("/statements", "layout");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}
