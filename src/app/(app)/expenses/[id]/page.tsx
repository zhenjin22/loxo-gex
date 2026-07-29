import { notFound } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { ClaimClient } from "./claim-client";
import { DEFAULT_MILEAGE_RATE_CENTS, DEFAULT_THRESHOLD_CENTS } from "@/lib/reimbursements";

export default async function ClaimDetailPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: claim }, { data: profile }, { data: expenseTypes }, { data: costCenters }, { data: settings }] =
    await Promise.all([
      supabase
        .from("expense_claims")
        .select(
          "*, claimant:profiles!expense_claims_claimant_id_fkey(full_name, payment_iban), " +
            "approver:profiles!expense_claims_approved_by_fkey(full_name), " +
            "lines:expense_claim_lines(*, expense_type:expense_types(name, account_code))"
        )
        .eq("id", params.id)
        .maybeSingle(),
      supabase.from("profiles").select("*").eq("id", user!.id).single(),
      // reuse the card taxonomy: "an employee spent money on something small"
      supabase
        .from("expense_types")
        .select("id, name, vat_default")
        .eq("active", true)
        .in("module", ["card", "both"])
        .order("name"),
      supabase.from("cost_centers").select("id, name").eq("active", true).order("name"),
      supabase.from("settings").select("key, value"),
    ]);

  // RLS makes another user's claim invisible, which surfaces as a 404 — correct.
  if (!claim) notFound();

  const setting = (key: string, fallback: number) => {
    const v = ((settings as any[]) ?? []).find((s) => s.key === key)?.value;
    const n = Number(v);
    return Number.isFinite(n) ? n : fallback;
  };

  const lines = ((claim as any).lines ?? []).sort((a: any, b: any) =>
    a.expense_date === b.expense_date
      ? a.created_at.localeCompare(b.created_at)
      : a.expense_date.localeCompare(b.expense_date)
  );

  return (
    <ClaimClient
      claim={claim as any}
      lines={lines}
      expenseTypes={(expenseTypes as any[]) ?? []}
      costCenters={costCenters ?? []}
      thresholdCents={setting("reimbursement_approval_threshold_cents", DEFAULT_THRESHOLD_CENTS)}
      mileageRateCents={setting("mileage_rate_cents_per_km", DEFAULT_MILEAGE_RATE_CENTS)}
      userId={user!.id}
      finance={isFinance(profile as Profile)}
    />
  );
}
