import { createClient } from "@/lib/supabase/server";
import { PurchaseForm } from "@/components/purchase-form";
import type { PurchaseInput } from "@/lib/actions/purchases";

export default async function NewPurchasePage({
  searchParams,
}: {
  searchParams: { from?: string };
}) {
  const supabase = createClient();
  const [{ data: expenseTypes }, { data: costCenters }, { data: threshold }] = await Promise.all([
    supabase
      .from("expense_types")
      .select("id, name")
      .eq("active", true)
      .in("module", ["purchase", "both"])
      .order("name"),
    supabase.from("cost_centers").select("id, name").eq("active", true).order("name"),
    supabase.from("settings").select("value").eq("key", "asset_cap_threshold_cents").maybeSingle(),
  ]);

  // "Repeat purchase": copy vendor, payment details and defaults from a previous
  // purchase — never amounts, dates, invoice number or the file.
  let prefill: Partial<PurchaseInput> | null = null;
  if (searchParams.from) {
    const { data: src } = await supabase
      .from("purchases")
      .select(
        "vendor_name, currency, vat_rate, category, expense_type_id, cost_center_id, payment_iban, payment_qr_reference"
      )
      .eq("id", searchParams.from)
      .maybeSingle();
    if (src) prefill = src as Partial<PurchaseInput>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <h1 className="text-2xl font-semibold">
        New purchase
        {prefill && (
          <span className="ml-2 align-middle text-sm font-normal text-muted-foreground">
            repeating {prefill.vendor_name}
          </span>
        )}
      </h1>
      <PurchaseForm
        expenseTypes={expenseTypes ?? []}
        costCenters={costCenters ?? []}
        assetThresholdCents={Number(threshold?.value ?? 100000)}
        prefill={prefill}
      />
    </div>
  );
}
