"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { rematchOutstanding } from "@/lib/receipt-pipeline";

export type ParsedLine = {
  txn_date: string; // YYYY-MM-DD
  description: string;
  amount_cents: number;
  currency: string;
  raw: Record<string, unknown>;
};

export async function importStatement(input: {
  card_id: string;
  period: string; // YYYY-MM
  source_filename: string;
  column_mapping: Record<string, unknown>;
  lines: ParsedLine[];
  skip_duplicates: boolean;
}) {
  try {
    const { supabase, user, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (input.lines.length === 0) return { error: "No lines to import" };

    // Lines land on the cardholder's plate straight away — they own their card
    // and reassign to a colleague only if that colleague should upload the
    // receipt. A card with no holder leaves them unassigned for finance.
    const { data: card } = await supabase
      .from("cards")
      .select("holder_id")
      .eq("id", input.card_id)
      .maybeSingle();
    const holderId = card?.holder_id ?? null;

    // one statement per card+period; re-import appends into it
    let statementId: string;
    const { data: existing } = await supabase
      .from("statements")
      .select("id, status")
      .eq("card_id", input.card_id)
      .eq("period", input.period)
      .maybeSingle();

    if (existing) {
      if (existing.status === "closed") return { error: "This statement period is closed" };
      statementId = existing.id;
      await supabase
        .from("statements")
        .update({ column_mapping: input.column_mapping, source_filename: input.source_filename })
        .eq("id", statementId);
    } else {
      const { data, error } = await supabase
        .from("statements")
        .insert({
          card_id: input.card_id,
          period: input.period,
          imported_by: user.id,
          source_filename: input.source_filename,
          column_mapping: input.column_mapping,
        })
        .select("id")
        .single();
      if (error) return { error: error.message };
      statementId = data.id;
    }

    // dedupe on date + amount + description within the statement
    const { data: existingLines } = await supabase
      .from("statement_lines")
      .select("txn_date, amount_cents, description")
      .eq("statement_id", statementId);
    const seen = new Set(
      (existingLines ?? []).map((l) => `${l.txn_date}|${l.amount_cents}|${l.description}`)
    );

    let skipped = 0;
    const rows = input.lines.filter((l) => {
      const key = `${l.txn_date}|${l.amount_cents}|${l.description}`;
      if (seen.has(key)) {
        skipped++;
        return !input.skip_duplicates;
      }
      seen.add(key);
      return true;
    });

    if (rows.length > 0) {
      const { error } = await supabase.from("statement_lines").insert(
        rows.map((l) => ({ ...l, statement_id: statementId, spender_id: holderId }))
      );
      if (error) return { error: error.message };
    }

    // The cutoff case resolves itself here: receipts uploaded after the last
    // statement's cutoff have been sitting as "waiting", and the lines they
    // need have just arrived. Pure matching, no model calls — free and instant.
    let autoMatched = 0;
    if (rows.length > 0) {
      const { matched } = await rematchOutstanding(supabase, user.id);
      autoMatched = matched;
    }

    revalidatePath("/statements");
    revalidatePath("/reconcile");
    revalidatePath("/receipts");
    return {
      statement_id: statementId,
      imported: rows.length,
      duplicates: skipped,
      auto_matched: autoMatched,
    };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Latest saved column mapping for a card, so next month is one click. */
export async function getSavedMapping(cardId: string) {
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("statements")
    .select("column_mapping")
    .eq("card_id", cardId)
    .order("imported_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.column_mapping ?? null;
}
