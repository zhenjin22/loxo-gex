"use server";

import { revalidatePath } from "next/cache";
import { createClient, requireUser, isFinance } from "@/lib/supabase/server";

export type PurchaseInput = {
  vendor_name: string;
  invoice_number: string | null;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  amount_gross_cents: number;
  vat_rate: number;
  amount_net_cents: number;
  amount_vat_cents: number;
  category: "tool" | "asset" | "general";
  asset_description: string | null;
  asset_useful_life_years: number | null;
  expense_type_id: string | null;
  cost_center_id: string | null;
  payment_iban: string | null;
  payment_qr_reference: string | null;
  invoice_file_path: string | null;
};

/** Self-learning vendor directory: remember payment details + defaults per vendor.
 *  Best-effort — never fails the purchase (e.g. when the vendors table doesn't exist yet). */
async function learnVendor(supabase: any, input: PurchaseInput) {
  try {
    const name = input.vendor_name.trim();
    if (!name) return;
    const fields: Record<string, unknown> = {
      default_expense_type_id: input.expense_type_id,
      default_cost_center_id: input.cost_center_id,
      vat_default: input.vat_rate,
      currency: input.currency,
      last_used_at: new Date().toISOString(),
    };
    // only overwrite payment details when this purchase actually provided them
    if (input.payment_iban) {
      fields.payment_iban = input.payment_iban;
      fields.payment_qr_reference = null;
    } else if (input.payment_qr_reference) {
      fields.payment_qr_reference = input.payment_qr_reference;
      fields.payment_iban = null;
    }
    const { data: existing } = await supabase
      .from("vendors")
      .select("id")
      .ilike("name", name.replace(/[%_]/g, "\\$&"))
      .maybeSingle();
    if (existing) await supabase.from("vendors").update(fields).eq("id", existing.id);
    else await supabase.from("vendors").insert({ name, ...fields });
  } catch {
    // learning is optional
  }
}

export async function createPurchase(input: PurchaseInput) {
  try {
    const { supabase, user } = await requireUser();
    const { data, error } = await supabase
      .from("purchases")
      .insert({ ...input, created_by: user.id })
      .select("id")
      .single();
    if (error) return { error: error.message };
    await learnVendor(supabase, input);
    revalidatePath("/purchases");
    revalidatePath("/");
    return { id: data.id as string };
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function updatePurchase(id: string, input: Partial<PurchaseInput>) {
  try {
    const { supabase } = await requireUser();
    const { error } = await supabase.from("purchases").update(input).eq("id", id);
    if (error) return { error: error.message };
    if (input.vendor_name) await learnVendor(supabase, input as PurchaseInput);
    revalidatePath("/purchases");
    revalidatePath(`/purchases/${id}`);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function markPurchasesPaid(ids: string[]) {
  try {
    const { supabase, user, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    const { error } = await supabase
      .from("purchases")
      .update({ status: "paid", paid_at: new Date().toISOString(), paid_by: user.id })
      .in("id", ids)
      .eq("status", "open");
    if (error) return { error: error.message };
    // paid after its month was already closed → go straight to "closed" so the period stays tidy
    const { error: flipErr } = await supabase
      .from("purchases")
      .update({ status: "closed" })
      .in("id", ids)
      .eq("status", "paid")
      .not("accounting_period", "is", null);
    if (flipErr) return { error: flipErr.message };
    revalidatePath("/to-pay");
    revalidatePath("/purchases");
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function unlockPurchase(id: string) {
  try {
    const { supabase, profile } = await requireUser();
    if (!isFinance(profile)) return { error: "Finance role required" };
    const { error } = await supabase
      .from("purchases")
      .update({ locked: false, status: "paid", accounting_period: null })
      .eq("id", id);
    if (error) return { error: error.message };
    revalidatePath(`/purchases/${id}`);
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Signed URL (1h) for in-app preview of an invoice/receipt. */
export async function getSignedUrl(bucket: "invoices" | "receipts", path: string) {
  const supabase = createClient();
  const { data, error } = await supabase.storage.from(bucket).createSignedUrl(path, 3600);
  if (error) return { error: error.message };
  return { url: data.signedUrl };
}
