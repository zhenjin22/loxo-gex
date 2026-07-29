import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { ToPayClient } from "./to-pay-client";
import { DEFAULT_THRESHOLD_CENTS } from "@/lib/reimbursements";

export default async function ToPayPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const [{ data: purchases }, { data: claims }, { data: threshold }] = await Promise.all([
    supabase
      .from("purchases")
      .select(
        "id, vendor_name, invoice_number, invoice_date, due_date, currency, amount_gross_cents, payment_iban, payment_qr_reference, invoice_file_path, creator:profiles!purchases_created_by_fkey(full_name)"
      )
      .eq("status", "open")
      .order("due_date", { ascending: true, nullsFirst: false }),
    supabase
      .from("expense_claims")
      .select(
        "id, claim_number, title, note_date, status, submitted_at, " +
          "cost_center:cost_centers(code), " +
          "claimant:profiles!expense_claims_claimant_id_fkey(id, full_name, payment_iban), " +
          "lines:expense_claim_lines(id, expense_date, description, line_kind, distance_km, currency, amount_cents, fx_rate, amount_chf_cents, receipt_file_path)"
      )
      .in("status", ["submitted", "approved"])
      .order("submitted_at", { ascending: true }),
    supabase
      .from("settings")
      .select("value")
      .eq("key", "reimbursement_approval_threshold_cents")
      .maybeSingle(),
  ]);

  return (
    <ToPayClient
      purchases={(purchases as any[]) ?? []}
      claims={(claims as any[]) ?? []}
      thresholdCents={Number(threshold?.value ?? DEFAULT_THRESHOLD_CENTS)}
      userId={user!.id}
    />
  );
}
