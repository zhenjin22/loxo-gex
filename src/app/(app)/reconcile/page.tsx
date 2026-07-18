import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { ReconcileClient } from "./reconcile-client";

export default async function ReconcilePage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: profile }, { data: expenseTypes }, { data: costCenters }, { data: people }, { data: myCards }] =
    await Promise.all([
      supabase.from("profiles").select("*").eq("id", user!.id).single(),
      supabase
        .from("expense_types")
        .select("id, name, vat_default")
        .eq("active", true)
        .in("module", ["card", "both"])
        .order("name"),
      supabase.from("cost_centers").select("id, name").eq("active", true).order("name"),
      supabase.from("profiles").select("id, full_name").eq("active", true).order("full_name"),
      supabase.from("cards").select("id").eq("holder_id", user!.id),
    ]);

  const finance = isFinance(profile as Profile);

  // RLS already scopes what an employee can see (own + unclaimed + own-card lines)
  const { data: lines } = await supabase
    .from("statement_lines")
    .select(
      "id, txn_date, description, amount_cents, currency, status, spender_id, locked, receipt_file_path, expense_type_id, cost_center_id, vat_rate, justification, statement:statements(id, period, status, card_id, card:cards(label, last4, holder_id))"
    )
    .order("txn_date", { ascending: false })
    .limit(500);

  return (
    <ReconcileClient
      lines={(lines as any[]) ?? []}
      expenseTypes={(expenseTypes as any[]) ?? []}
      costCenters={costCenters ?? []}
      people={people ?? []}
      userId={user!.id}
      finance={finance}
      myCardIds={(myCards ?? []).map((c) => c.id)}
    />
  );
}
