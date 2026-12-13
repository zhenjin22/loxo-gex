// The receipt pipeline: read a file, match it against open card lines, apply
// the result. Imported by both the per-file API route and the re-match that
// runs after a statement import — so a receipt uploaded before its statement
// existed resolves itself the moment the statement arrives.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  matchReceipt,
  isWaitingForStatement,
  type CandidateLine,
  type ExtractedReceipt,
} from "@/lib/matching";
import { extractReceipt } from "@/lib/extract";

const LINE_SELECT =
  "id, txn_date, description, amount_cents, currency, orig_currency, orig_amount_cents, statement:statements!inner(card:cards!inner(last4, label))";

/** Open lines this user is allowed to see. RLS does the scoping. */
export async function openLines(supabase: SupabaseClient): Promise<CandidateLine[]> {
  const { data } = await supabase
    .from("statement_lines")
    .select(LINE_SELECT)
    // small amounts declared by policy stay open to a receipt that turns up later
    .or("status.eq.unmatched,auto_declared.eq.true")
    .eq("locked", false)
    .order("txn_date", { ascending: false })
    .limit(1000);

  return ((data as any[]) ?? []).map((l) => ({
    id: l.id,
    txn_date: l.txn_date,
    description: l.description ?? "",
    amount_cents: l.amount_cents,
    currency: (l.currency ?? "CHF").trim(),
    card_last4: l.statement?.card?.last4 ?? null,
    card_label: l.statement?.card?.label ?? null,
    orig_currency: l.orig_currency ?? null,
    orig_amount_cents: l.orig_amount_cents ?? null,
  }));
}

/**
 * How far transactions have been imported, per card last4, plus the overall
 * high-water mark. This is what separates "waiting for the statement" from
 * "genuinely unmatched" — no cutoff day to configure.
 */
export async function statementCoverage(supabase: SupabaseClient) {
  const { data } = await supabase
    .from("statement_lines")
    .select("txn_date, statement:statements!inner(card:cards!inner(last4))")
    .order("txn_date", { ascending: false })
    .limit(400);

  const byCard = new Map<string, string>();
  let overall: string | null = null;
  for (const l of ((data as any[]) ?? [])) {
    const last4 = l.statement?.card?.last4;
    if (last4 && !byCard.has(last4)) byCard.set(last4, l.txn_date);
    if (!overall || l.txn_date > overall) overall = l.txn_date;
  }
  return { byCard, overall };
}

function coverageFor(
  extracted: ExtractedReceipt,
  coverage: { byCard: Map<string, string>; overall: string | null }
) {
  if (extracted.card_last4 && coverage.byCard.has(extracted.card_last4)) {
    return coverage.byCard.get(extracted.card_last4)!;
  }
  // Card unknown: if even the most up-to-date card doesn't reach this date,
  // the receipt is definitely still waiting.
  return coverage.overall;
}

/** Attach a receipt to a line and reconcile the line in one step. */
async function applyMatch(
  supabase: SupabaseClient,
  opts: {
    receiptId: string;
    lineId: string;
    filePath: string;
    userId: string;
    expenseTypeId: string | null;
    vatRate: number | null;
    score: number | null;
    reason: string;
    auto: boolean;
  }
) {
  const lineUpdate: Record<string, unknown> = {
    receipt_file_path: opts.filePath,
    status: "matched",
    justification: null,
    auto_declared: false,
    matched_at: new Date().toISOString(),
    matched_by: opts.userId,
  };
  if (opts.expenseTypeId) lineUpdate.expense_type_id = opts.expenseTypeId;
  if (opts.vatRate != null) lineUpdate.vat_rate = opts.vatRate;

  // Only claim a line that is still open — protects against two receipts
  // racing for the same transaction.
  const { data: claimed, error } = await supabase
    .from("statement_lines")
    .update(lineUpdate)
    .eq("id", opts.lineId)
    .or("status.eq.unmatched,auto_declared.eq.true")
    .select("id")
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!claimed) return false; // someone got there first

  await supabase
    .from("receipt_uploads")
    .update({
      status: "matched",
      matched_line_id: opts.lineId,
      match_score: opts.score,
      match_reason: opts.reason,
      auto_matched: opts.auto,
      resolved_at: new Date().toISOString(),
      error: null,
    })
    .eq("id", opts.receiptId);
  return true;
}

/** Resolve the model's suggested expense-type name to an id + VAT default. */
export async function resolveExpenseType(supabase: SupabaseClient, name: string | null) {
  if (!name) return { id: null as string | null, vat_default: null as number | null };
  const { data } = await supabase
    .from("expense_types")
    .select("id, vat_default")
    .eq("active", true)
    .in("module", ["card", "both"])
    .ilike("name", name.trim())
    .maybeSingle();
  return { id: data?.id ?? null, vat_default: data?.vat_default ?? null };
}

/**
 * Match an already-extracted receipt and write the outcome. No LLM call, so
 * this is free to re-run for every pending receipt after a statement import.
 */
export async function matchAndApply(
  supabase: SupabaseClient,
  receipt: {
    id: string;
    file_path: string;
    extracted: ExtractedReceipt;
    suggested_expense_type_id: string | null;
  },
  userId: string,
  lines: CandidateLine[],
  coverage: { byCard: Map<string, string>; overall: string | null }
) {
  const outcome = matchReceipt(receipt.extracted, lines);

  if (outcome.decision === "matched") {
    const top = outcome.candidates[0];
    const vat = receipt.extracted.vat_rate;
    const applied = await applyMatch(supabase, {
      receiptId: receipt.id,
      lineId: top.line_id,
      filePath: receipt.file_path,
      userId,
      expenseTypeId: receipt.suggested_expense_type_id,
      vatRate: vat != null && vat >= 0 ? vat : null,
      score: top.score,
      reason: outcome.reason,
      auto: true,
    });
    if (applied) return "matched" as const;
    // lost the race — fall through and let a human sort it out
  }

  if (outcome.decision === "review" || outcome.candidates.length > 0) {
    await supabase
      .from("receipt_uploads")
      .update({
        status: "review",
        candidates: outcome.candidates,
        match_reason: outcome.reason,
        matched_line_id: null,
      })
      .eq("id", receipt.id);
    return "review" as const;
  }

  // Nothing fit. Is that because the statement isn't in yet?
  const waiting = isWaitingForStatement(
    receipt.extracted.date,
    coverageFor(receipt.extracted, coverage)
  );
  await supabase
    .from("receipt_uploads")
    .update({
      status: waiting ? "waiting" : "unmatched",
      candidates: [],
      matched_line_id: null,
      match_reason: waiting
        ? "Waiting for the statement that covers this date"
        : outcome.reason,
    })
    .eq("id", receipt.id);
  return waiting ? ("waiting" as const) : ("unmatched" as const);
}

/** Read one uploaded file, then match it. The only step that costs money. */
export async function processReceipt(
  supabase: SupabaseClient,
  receiptId: string,
  userId: string
) {
  const { data: receipt } = await supabase
    .from("receipt_uploads")
    .select("*")
    .eq("id", receiptId)
    .maybeSingle();
  if (!receipt) return { error: "Receipt not found" };
  if (receipt.status === "matched" || receipt.status === "dismissed") {
    return { status: receipt.status };
  }

  await supabase
    .from("receipt_uploads")
    .update({ status: "processing", attempts: (receipt.attempts ?? 0) + 1 })
    .eq("id", receiptId);

  // download the bytes
  const { data: blob, error: dlErr } = await supabase.storage
    .from("receipts")
    .download(receipt.file_path);
  if (dlErr || !blob) {
    await supabase
      .from("receipt_uploads")
      .update({ status: "failed", error: dlErr?.message ?? "Could not read the file" })
      .eq("id", receiptId);
    return { error: dlErr?.message ?? "Could not read the file" };
  }

  const { data: types } = await supabase
    .from("expense_types")
    .select("name")
    .eq("active", true)
    .in("module", ["card", "both"])
    .order("name");

  const result = await extractReceipt({
    bytes: Buffer.from(await blob.arrayBuffer()),
    mimeType: receipt.mime_type ?? blob.type,
    filename: receipt.original_filename,
    expenseTypeNames: ((types as any[]) ?? []).map((t) => t.name),
  });

  if (!result.ok) {
    await supabase
      .from("receipt_uploads")
      .update({ status: "failed", error: result.error })
      .eq("id", receiptId);
    return { error: result.error };
  }

  const expenseType = await resolveExpenseType(supabase, result.expenseTypeName);

  await supabase
    .from("receipt_uploads")
    .update({
      extracted: result.data,
      extraction_model: result.model,
      suggested_expense_type_id: expenseType.id,
      error: null,
    })
    .eq("id", receiptId);

  const [lines, coverage] = await Promise.all([openLines(supabase), statementCoverage(supabase)]);

  const status = await matchAndApply(
    supabase,
    {
      id: receiptId,
      file_path: receipt.file_path,
      extracted: result.data,
      suggested_expense_type_id: expenseType.id,
    },
    userId,
    lines,
    coverage
  );

  return { status };
}

/**
 * Re-match every receipt that hasn't found a home yet. Called after a
 * statement import, so last month's post-cutoff receipts attach themselves
 * without anyone touching them.
 */
export async function rematchOutstanding(supabase: SupabaseClient, userId: string) {
  const { data: receipts } = await supabase
    .from("receipt_uploads")
    .select("id, file_path, extracted, suggested_expense_type_id, status")
    .in("status", ["waiting", "unmatched", "review"])
    .not("extracted", "is", null)
    .limit(500);

  const list = (receipts as any[]) ?? [];
  if (list.length === 0) return { matched: 0, considered: 0 };

  const [lines, coverage] = await Promise.all([openLines(supabase), statementCoverage(supabase)]);

  let matched = 0;
  const claimed = new Set<string>();
  for (const r of list) {
    const available = lines.filter((l) => !claimed.has(l.id));
    const outcome = await matchAndApply(
      supabase,
      {
        id: r.id,
        file_path: r.file_path,
        extracted: r.extracted,
        suggested_expense_type_id: r.suggested_expense_type_id,
      },
      userId,
      available,
      coverage
    );
    if (outcome === "matched") {
      matched++;
      const { data: row } = await supabase
        .from("receipt_uploads")
        .select("matched_line_id")
        .eq("id", r.id)
        .maybeSingle();
      if (row?.matched_line_id) claimed.add(row.matched_line_id);
    }
  }
  return { matched, considered: list.length };
}

/**
 * Read a matched receipt again for its VAT table only (rates and amounts),
 * keeping its match and everything else as it is. Used when a receipt shows
 * VAT at several rates but was read before the reader kept the table.
 */
export async function refreshReceiptVat(supabase: SupabaseClient, receiptId: string): Promise<boolean> {
  const { data: receipt } = await supabase
    .from("receipt_uploads")
    .select("id, file_path, mime_type, original_filename, extracted")
    .eq("id", receiptId)
    .maybeSingle();
  if (!receipt) return false;
  const { data: blob } = await supabase.storage.from("receipts").download(receipt.file_path);
  if (!blob) return false;
  const result = await extractReceipt({
    bytes: Buffer.from(await blob.arrayBuffer()),
    mimeType: receipt.mime_type ?? blob.type,
    filename: receipt.original_filename,
    expenseTypeNames: [],
  });
  if (!result.ok || !result.data.vat_lines?.length) return false;
  const old = (receipt.extracted ?? {}) as ExtractedReceipt;
  // only take the table if it agrees with the VAT total read the first time
  const sum = result.data.vat_lines.reduce((s, v) => s + v.vat_cents, 0);
  if (old.vat_cents != null && Math.abs(sum - old.vat_cents) > 1) return false;
  const { error } = await supabase
    .from("receipt_uploads")
    .update({
      extracted: {
        ...old,
        vat_lines: result.data.vat_lines,
        vat_rate: old.vat_rate ?? (result.data.vat_lines.length === 1 ? result.data.vat_lines[0].rate : null),
      },
    })
    .eq("id", receiptId);
  return !error;
}
