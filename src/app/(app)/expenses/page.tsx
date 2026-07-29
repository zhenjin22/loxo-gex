import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { ExpensesClient } from "./expenses-client";
import { DEFAULT_THRESHOLD_CENTS } from "@/lib/reimbursements";

export default async function ExpensesPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: profile }, { data: claims }, { data: threshold }] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user!.id).single(),
    // RLS already scopes employees to their own claims
    supabase
      .from("expense_claims")
      .select(
        "id, claim_number, title, note_date, status, locked, claimant:profiles!expense_claims_claimant_id_fkey(full_name), lines:expense_claim_lines(amount_chf_cents)"
      )
      .order("note_date", { ascending: false })
      .limit(300),
    supabase
      .from("settings")
      .select("value")
      .eq("key", "reimbursement_approval_threshold_cents")
      .maybeSingle(),
  ]);

  return (
    <ExpensesClient
      claims={(claims as any[]) ?? []}
      finance={isFinance(profile as Profile)}
      thresholdCents={Number(threshold?.value ?? DEFAULT_THRESHOLD_CENTS)}
    />
  );
}
