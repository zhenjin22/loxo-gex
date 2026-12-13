"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/supabase/server";
import { rematchOutstanding, openLines, processReceipt } from "@/lib/receipt-pipeline";

function refresh() {
  revalidatePath("/receipts");
  revalidatePath("/reconcile");
  revalidatePath("/close");
  revalidatePath("/");
}

export type UploadedFile = {
  file_path: string;
  original_filename: string;
  file_hash: string;
  mime_type: string;
};

/** Register files already uploaded to storage. Same file twice = silent no-op. */
export async function registerUploads(files: UploadedFile[]) {
  try {
    const { supabase, user } = await requireUser();
    if (files.length === 0) return { ids: [] as string[], duplicates: 0 };

    const { data: existing } = await supabase
      .from("receipt_uploads")
      .select("file_hash")
      .eq("uploaded_by", user.id)
      .in(
        "file_hash",
        files.map((f) => f.file_hash)
      );
    const seen = new Set(((existing as any[]) ?? []).map((r) => r.file_hash));

    // Skip files already registered and repeats inside this batch (the same
    // receipt saved twice under two names): one duplicate must not sink the batch.
    const fresh = files.filter((f) => {
      if (seen.has(f.file_hash)) return false;
      seen.add(f.file_hash);
      return true;
    });
    if (fresh.length === 0) return { ids: [], duplicates: files.length };

    const { data, error } = await supabase
      .from("receipt_uploads")
      .insert(fresh.map((f) => ({ ...f, uploaded_by: user.id, status: "pending" })))
      .select("id");
    if (error) return { error: error.message };

    refresh();
    return {
      ids: ((data as any[]) ?? []).map((r) => r.id as string),
      duplicates: files.length - fresh.length,
    };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Manual link from the review / unmatched queue. */
export async function linkReceipt(receiptId: string, lineId: string) {
  try {
    const { supabase, user } = await requireUser();
    const { data: receipt } = await supabase
      .from("receipt_uploads")
      .select("id, file_path, extracted, suggested_expense_type_id")
      .eq("id", receiptId)
      .maybeSingle();
    if (!receipt) return { error: "Receipt not found" };

    const update: Record<string, unknown> = {
      receipt_file_path: receipt.file_path,
      status: "matched",
      justification: null,
      matched_at: new Date().toISOString(),
      matched_by: user.id,
    };
    if (receipt.suggested_expense_type_id) {
      update.expense_type_id = receipt.suggested_expense_type_id;
    }
    const vat = (receipt.extracted as any)?.vat_rate;
    if (typeof vat === "number" && vat >= 0) update.vat_rate = vat;

    const { data: claimed, error } = await supabase
      .from("statement_lines")
      .update({ ...update, auto_declared: false })
      .eq("id", lineId)
      .or("status.eq.unmatched,auto_declared.eq.true")
      .select("id")
      .maybeSingle();
    if (error) return { error: error.message };
    if (!claimed) return { error: "That line was already reconciled by someone else." };

    await supabase
      .from("receipt_uploads")
      .update({
        status: "matched",
        matched_line_id: lineId,
        auto_matched: false,
        match_reason: "Linked by hand",
        resolved_at: new Date().toISOString(),
      })
      .eq("id", receiptId);

    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Detach — puts the line back in the open pool and the receipt back in the queue. */
export async function unlinkReceipt(receiptId: string) {
  try {
    const { supabase } = await requireUser();
    const { data: receipt } = await supabase
      .from("receipt_uploads")
      .select("matched_line_id")
      .eq("id", receiptId)
      .maybeSingle();
    if (!receipt?.matched_line_id) return { error: "Nothing linked" };

    const { error } = await supabase
      .from("statement_lines")
      .update({
        receipt_file_path: null,
        status: "unmatched",
        matched_at: null,
        matched_by: null,
      })
      .eq("id", receipt.matched_line_id);
    if (error) return { error: error.message };

    await supabase
      .from("receipt_uploads")
      .update({
        status: "unmatched",
        matched_line_id: null,
        auto_matched: false,
        match_score: null,
        match_reason: "Unlinked",
        resolved_at: null,
      })
      .eq("id", receiptId);

    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Close a receipt that will never match a card line — keeps the queue honest. */
export async function dismissReceipt(receiptId: string, reason: string) {
  try {
    if (!reason.trim()) return { error: "Say why it is being dismissed" };
    const { supabase } = await requireUser();
    const { error } = await supabase
      .from("receipt_uploads")
      .update({
        status: "dismissed",
        dismiss_reason: reason.trim(),
        resolved_at: new Date().toISOString(),
      })
      .eq("id", receiptId);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/**
 * Re-read one receipt. This actually re-runs extraction — setting the row back
 * to "pending" only parks it, since nothing sweeps pending rows. The previous
 * error stays on the row until the new attempt overwrites it, so a failed retry
 * never leaves the user staring at a blank reason.
 */
export async function retryReceipt(receiptId: string) {
  try {
    const { supabase, user } = await requireUser();
    const result = await processReceipt(supabase, receiptId, user.id);
    refresh();
    return result.error ? { error: result.error } : {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function deleteReceipt(receiptId: string) {
  try {
    const { supabase } = await requireUser();
    const { data: r } = await supabase
      .from("receipt_uploads")
      .select("status")
      .eq("id", receiptId)
      .maybeSingle();
    if (r?.status === "matched") return { error: "Unlink it before deleting" };
    const { error } = await supabase.from("receipt_uploads").delete().eq("id", receiptId);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Re-run matching over everything outstanding. Free — no model calls. */
export async function rematchNow(): Promise<{
  error?: string;
  matched?: number;
  considered?: number;
}> {
  try {
    const { supabase, user } = await requireUser();
    const result = await rematchOutstanding(supabase, user.id);
    refresh();
    return result;
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Open lines for the manual-link picker. */
export async function searchOpenLines() {
  try {
    const { supabase } = await requireUser();
    return { lines: await openLines(supabase) };
  } catch (e: any) {
    return { error: e.message };
  }
}
