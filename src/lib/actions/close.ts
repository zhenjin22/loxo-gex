"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";

/**
 * Close a month: lock all statement lines of that period, close the statements,
 * close+lock purchases of that period, stamp accounting_period.
 * Refuses if unmatched lines exist unless override=true.
 */
export async function closeMonth(period: string, override: boolean) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (!/^\d{4}-\d{2}$/.test(period)) return { error: "Invalid period" };

    const { data: statements } = await supabase
      .from("statements")
      .select("id")
      .eq("period", period);
    const stmtIds = (statements ?? []).map((s) => s.id);

    if (stmtIds.length > 0) {
      const { count: unmatched } = await supabase
        .from("statement_lines")
        .select("id", { count: "exact", head: true })
        .in("statement_id", stmtIds)
        .eq("status", "unmatched");
      if ((unmatched ?? 0) > 0 && !override) {
        return { error: `${unmatched} unmatched line(s) in ${period}. Use override to close anyway.` };
      }
      const { error: lockErr } = await supabase
        .from("statement_lines")
        .update({ locked: true })
        .in("statement_id", stmtIds);
      if (lockErr) return { error: lockErr.message };
      const { error: stErr } = await supabase
        .from("statements")
        .update({ status: "closed" })
        .in("id", stmtIds);
      if (stErr) return { error: stErr.message };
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
    return { closed_statements: stmtIds.length };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Reopen a closed month (audit-logged via DB triggers). */
export async function reopenMonth(period: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };

    const { data: statements } = await supabase
      .from("statements")
      .select("id")
      .eq("period", period);
    const stmtIds = (statements ?? []).map((s) => s.id);
    if (stmtIds.length > 0) {
      await supabase.from("statement_lines").update({ locked: false }).in("statement_id", stmtIds);
      await supabase.from("statements").update({ status: "open" }).in("id", stmtIds);
    }
    await supabase
      .from("purchases")
      .update({ locked: false, accounting_period: null })
      .eq("accounting_period", period);
    await supabase
      .from("expense_claims")
      .update({ locked: false, accounting_period: null })
      .eq("accounting_period", period);

    revalidatePath("/close");
    revalidatePath("/expenses");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}
