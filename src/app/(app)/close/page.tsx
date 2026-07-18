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

  const [{ data: statements }, { data: purchases }] = await Promise.all([
    supabase
      .from("statements")
      .select(
        "id, period, status, card:cards(label, last4), lines:statement_lines(id, status, amount_cents, description, txn_date, spender:profiles!statement_lines_spender_id_fkey(id, full_name))"
      )
      .eq("period", period),
    supabase
      .from("purchases")
      .select("id, vendor_name, amount_gross_cents, currency, status, locked, invoice_date")
      .gte("invoice_date", `${period}-01`)
      .lt(
        "invoice_date",
        (() => {
          const [y, m] = period.split("-").map(Number);
          return `${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`;
        })()
      ),
  ]);

  return (
    <CloseClient
      period={period}
      statements={(statements as any[]) ?? []}
      purchases={(purchases as any[]) ?? []}
    />
  );
}
