import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { ToPayClient } from "./to-pay-client";

export default async function ToPayPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const { data: purchases } = await supabase
    .from("purchases")
    .select(
      "id, vendor_name, invoice_number, invoice_date, due_date, currency, amount_gross_cents, payment_iban, payment_qr_reference, invoice_file_path, creator:profiles!purchases_created_by_fkey(full_name)"
    )
    .eq("status", "open")
    .order("due_date", { ascending: true, nullsFirst: false });

  return <ToPayClient purchases={(purchases as any[]) ?? []} />;
}
