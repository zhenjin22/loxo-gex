import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { CloseClient } from "./close-client";

export default async function ClosePage({
  searchParams,
}: {
  searchParams: { period?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const period = searchParams.period ?? new Date().toISOString().slice(0, 7);
  const monthStart = `${period}-01`;
  const nextMonth = (() => {
    const [y, m] = period.split("-").map(Number);
    return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
  })();

  const [{ data: statements }, { data: purchases }, { data: claims }, { data: strayReceipts }] =
    await Promise.all([
    supabase
      .from("statements")
      .select(
        "id, period, status, card:cards(label, last4), lines:statement_lines(id, status, amount_cents, description, txn_date, spender:profiles!statement_lines_spender_id_fkey(id, full_name))"
      )
      .eq("period", period),
    supabase
      .from("purchases")
      .select("id, vendor_name, amount_gross_cents, currency, status, locked, invoice_date")
      .gte("invoice_date", monthStart)
      .lt("invoice_date", nextMonth),
    supabase
      .from("expense_claims")
      .select(
        "id, claim_number, title, status, locked, note_date, claimant:profiles!expense_claims_claimant_id_fkey(full_name), lines:expense_claim_lines(amount_chf_cents)"
      )
      .gte("note_date", monthStart)
      .lt("note_date", nextMonth)
      .neq("status", "draft"),
    // the mirror image of unmatched lines: receipts that never found one
    supabase
      .from("receipt_uploads")
      .select("id, original_filename, extracted, status, uploaded_at")
      .in("status", ["review", "unmatched", "failed"])
      .limit(200),
  ]);

  return (
    <CloseClient
      period={period}
      statements={(statements as any[]) ?? []}
      purchases={(purchases as any[]) ?? []}
      claims={(claims as any[]) ?? []}
      strayReceipts={(strayReceipts as any[]) ?? []}
    />
  );
}
