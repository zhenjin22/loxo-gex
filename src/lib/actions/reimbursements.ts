"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { computeVat } from "@/lib/money";
import { isValidIban } from "@/lib/iban";
import {
  DEFAULT_MILEAGE_RATE_CENTS,
  DEFAULT_THRESHOLD_CENTS,
  chfFromOriginal,
  claimTotalChfCents,
  isPayable,
  mileageAmountCents,
} from "@/lib/reimbursements";

function refresh(claimId?: string) {
  revalidatePath("/expenses");
  if (claimId) revalidatePath(`/expenses/${claimId}`);
  revalidatePath("/to-pay");
  revalidatePath("/close");
  revalidatePath("/");
}

async function readSetting(supabase: any, key: string, fallback: number) {
  const { data } = await supabase.from("settings").select("value").eq("key", key).maybeSingle();
  const n = Number(data?.value);
  return Number.isFinite(n) ? n : fallback;
}

// ---------- claim header ----------

export type ClaimHeaderInput = {
  title: string;
  note_date: string; // YYYY-MM-DD
  cost_center_id: string | null;
};

export async function createClaim(input: ClaimHeaderInput) {
  try {
    const { supabase, user } = await requireUser();
    const { data, error } = await supabase
      .from("expense_claims")
      .insert({ ...input, claimant_id: user.id }) // status + claim_number come from defaults
      .select("id")
      .single();
    if (error) return { error: error.message };
    refresh();
    return { id: data.id as string };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function updateClaim(id: string, input: Partial<ClaimHeaderInput>) {
  try {
    const { supabase } = await requireUser();
    // RLS blocks non-draft claims for employees
    const { error } = await supabase.from("expense_claims").update(input).eq("id", id);
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function deleteClaim(id: string) {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("expense_claims").delete().eq("id", id);
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- claim lines ----------

export type ClaimLineInput = {
  line_kind: "expense" | "mileage";
  expense_date: string;
  description: string;
  expense_type_id: string | null;
  cost_center_id: string | null;
  currency: string;
  amount_cents: number; // ignored for mileage (derived from km)
  fx_rate: number;
  vat_rate: number;
  distance_km: number | null;
  receipt_file_path: string | null;
  no_receipt_reason: string | null;
};

/**
 * The client sends what the user typed; every derived figure is computed here.
 * VAT is computed on the CHF amount (VAT-inclusive), so it always ties to the
 * figure that actually gets paid.
 */
export async function saveClaimLine(
  claimId: string,
  lineId: string | null,
  input: ClaimLineInput
) {
  try {
    const { supabase } = await requireUser();
    let row: Record<string, unknown>;

    if (input.line_kind === "mileage") {
      const km = input.distance_km ?? 0;
      if (!(km > 0)) return { error: "Enter the distance in km" };
      const rate = await readSetting(
        supabase,
        "mileage_rate_cents_per_km",
        DEFAULT_MILEAGE_RATE_CENTS
      );
      const amount = mileageAmountCents(km, rate);
      row = {
        line_kind: "mileage",
        expense_date: input.expense_date,
        description: input.description,
        expense_type_id: input.expense_type_id,
        cost_center_id: input.cost_center_id,
        currency: "CHF",
        amount_cents: amount,
        fx_rate: 1,
        amount_chf_cents: amount,
        vat_rate: 0,
        amount_vat_cents: 0,
        distance_km: km,
        mileage_rate_cents_per_km: rate, // snapshot: a later rate change can't rewrite old claims
        receipt_file_path: null,
        no_receipt_reason: input.no_receipt_reason,
      };
    } else {
      if (!(input.amount_cents > 0)) return { error: "Enter the amount" };
      const fx = input.currency === "CHF" ? 1 : input.fx_rate;
      if (!(fx > 0)) return { error: "Enter a valid exchange rate" };
      const chf = chfFromOriginal(input.amount_cents, fx);
      const { vat } = computeVat(chf, input.vat_rate);
      row = {
        line_kind: "expense",
        expense_date: input.expense_date,
        description: input.description,
        expense_type_id: input.expense_type_id,
        cost_center_id: input.cost_center_id,
        currency: input.currency,
        amount_cents: input.amount_cents,
        fx_rate: fx,
        amount_chf_cents: chf,
        vat_rate: input.vat_rate,
        amount_vat_cents: input.vat_rate > 0 ? vat : 0,
        distance_km: null,
        mileage_rate_cents_per_km: null,
        receipt_file_path: input.receipt_file_path,
        no_receipt_reason: input.no_receipt_reason,
      };
    }

    const { error } = lineId
      ? await supabase.from("expense_claim_lines").update(row).eq("id", lineId)
      : await supabase.from("expense_claim_lines").insert({ ...row, claim_id: claimId });
    if (error) return { error: error.message };
    refresh(claimId);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function deleteClaimLine(claimId: string, lineId: string) {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("expense_claim_lines").delete().eq("id", lineId);
    if (error) return { error: error.message };
    refresh(claimId);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- workflow ----------

/** The single validation gate. A draft may be half-filled; a submission may not. */
export async function submitClaim(id: string) {
  try {
    const { supabase, user, profile } = await requireUser();
    const { data: claim } = await supabase
      .from("expense_claims")
      .select(
        "id, claimant_id, status, lines:expense_claim_lines(amount_chf_cents, line_kind, expense_type_id, receipt_file_path, no_receipt_reason)"
      )
      .eq("id", id)
      .maybeSingle();
    if (!claim) return { error: "Claim not found" };
    if (claim.claimant_id !== user.id && !isFinance(profile)) return { error: "Not your claim" };
    if (claim.status !== "draft") return { error: "Only drafts can be submitted" };

    const lines = ((claim as any).lines ?? []) as any[];
    if (lines.length === 0) return { error: "Add at least one expense line before submitting" };
    if (lines.some((l) => !l.expense_type_id)) return { error: "Every line needs an expense type" };
    const missing = lines.filter(
      (l) =>
        l.line_kind !== "mileage" && !l.receipt_file_path && !l.no_receipt_reason?.trim()
    );
    if (missing.length > 0)
      return { error: `${missing.length} line(s) have neither a receipt nor a short reason` };
    if (claimTotalChfCents(lines) <= 0)
      return { error: "The claim total must be greater than zero" };

    const { error } = await supabase
      .from("expense_claims")
      .update({ status: "submitted", submitted_at: new Date().toISOString(), finance_note: null })
      .eq("id", id)
      .eq("status", "draft"); // compare-and-set
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Threshold approval — the one deliberate exception to "no approval workflows". */
export async function approveClaim(id: string) {
  try {
    const { supabase, user, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    const { data: claim } = await supabase
      .from("expense_claims")
      .select("id, claimant_id, status")
      .eq("id", id)
      .maybeSingle();
    if (!claim) return { error: "Claim not found" };
    if (claim.status !== "submitted") return { error: "Only submitted claims can be approved" };
    if (claim.claimant_id === user.id)
      return {
        error: "You cannot approve your own claim — another finance or admin user must approve it.",
      };

    const { error } = await supabase
      .from("expense_claims")
      .update({
        status: "approved",
        approved_at: new Date().toISOString(),
        approved_by: user.id,
        finance_note: null,
      })
      .eq("id", id)
      .eq("status", "submitted");
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Finance sends a claim back for correction — not a rejection, just a loop. */
export async function returnToDraft(id: string, note: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (!note.trim()) return { error: "Say what needs fixing" };
    const { error } = await supabase
      .from("expense_claims")
      .update({
        status: "draft",
        submitted_at: null,
        approved_at: null,
        approved_by: null,
        finance_note: note.trim(),
      })
      .eq("id", id)
      .in("status", ["submitted", "approved"]);
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/**
 * Payout. The approval threshold is read live from settings and enforced HERE —
 * never stored on the claim and never trusted from the client.
 */
export async function markClaimsPaid(ids: string[]) {
  try {
    const { supabase, user, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    if (ids.length === 0) return { error: "Nothing selected" };

    const threshold = await readSetting(
      supabase,
      "reimbursement_approval_threshold_cents",
      DEFAULT_THRESHOLD_CENTS
    );

    const { data: claims, error: readErr } = await supabase
      .from("expense_claims")
      .select(
        "id, status, lines:expense_claim_lines(amount_chf_cents), claimant:profiles!expense_claims_claimant_id_fkey(payment_iban)"
      )
      .in("id", ids);
    if (readErr) return { error: readErr.message };

    const payable = ((claims as any[]) ?? []).filter((c) =>
      isPayable(c.status, claimTotalChfCents(c.lines), threshold)
    );
    if (payable.length === 0)
      return {
        error:
          "Nothing payable in the selection — claims at or above the approval threshold must be approved first.",
      };

    const now = new Date().toISOString();
    // per claim, so each records the IBAN actually used; a payout run is a handful of claims
    for (const c of payable) {
      const { error } = await supabase
        .from("expense_claims")
        .update({
          status: "paid",
          paid_at: now,
          paid_by: user.id,
          payment_iban: c.claimant?.payment_iban ?? null,
        })
        .eq("id", c.id)
        .in("status", ["submitted", "approved"]);
      if (error) return { error: error.message };
    }

    // paid after its month was already closed → straight to "closed", so the
    // period stays tidy (mirrors markPurchasesPaid)
    const { error: flipErr } = await supabase
      .from("expense_claims")
      .update({ status: "closed" })
      .in(
        "id",
        payable.map((c) => c.id)
      )
      .eq("status", "paid")
      .not("accounting_period", "is", null);
    if (flipErr) return { error: flipErr.message };

    refresh();
    return { paid: payable.length, skipped: ids.length - payable.length };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function unlockClaim(id: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    const { data: claim } = await supabase
      .from("expense_claims")
      .select("status")
      .eq("id", id)
      .maybeSingle();
    if (!claim) return { error: "Claim not found" };
    // a claim locked while still unpaid must NOT be forced to "paid"
    const next = claim.status === "closed" ? "paid" : claim.status;
    const { error } = await supabase
      .from("expense_claims")
      .update({ locked: false, accounting_period: null, status: next })
      .eq("id", id);
    if (error) return { error: error.message };
    refresh(id);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- payout account ----------

export async function saveMyPaymentIban(iban: string) {
  try {
    const { supabase, user } = await requireUser();
    const clean = iban.replace(/\s/g, "").toUpperCase();
    if (clean && !isValidIban(clean)) return { error: "IBAN checksum is invalid" };
    const { error } = await supabase
      .from("profiles")
      .update({ payment_iban: clean || null })
      .eq("id", user.id);
    if (error) return { error: error.message };
    revalidatePath("/account");
    revalidatePath("/to-pay");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}
