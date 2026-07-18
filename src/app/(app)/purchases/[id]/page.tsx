import Link from "next/link";
import { notFound } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Repeat } from "lucide-react";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { PurchaseForm } from "@/components/purchase-form";
import { DocLink, CopyButton } from "@/components/doc-link";
import { PurchaseStatusBadge } from "@/components/ui/badge";
import { UnlockPurchaseButton } from "./unlock-button";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { formatIban } from "@/lib/iban";
import { Lock } from "lucide-react";

export default async function PurchaseDetailPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const [{ data: p }, { data: profile }] = await Promise.all([
    supabase.from("purchases").select("*").eq("id", params.id).maybeSingle(),
    supabase.from("profiles").select("*").eq("id", user!.id).single(),
  ]);
  if (!p) notFound();
  const finance = isFinance(profile as Profile);
  const editable = !p.locked;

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

  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">{p.vendor_name}</h1>
          <p className="text-sm text-muted-foreground">
            {formatCents(p.amount_gross_cents, p.currency)} · invoice {formatDate(p.invoice_date)}
            {p.accounting_period && ` · period ${p.accounting_period}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <PurchaseStatusBadge status={p.status} />
          {p.locked && (
            <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" /> Locked
            </span>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/purchases/new?from=${p.id}`}>
          <Button variant="outline" size="sm">
            <Repeat className="h-3.5 w-3.5" /> Repeat purchase
          </Button>
        </Link>
        {p.invoice_file_path && <DocLink bucket="invoices" path={p.invoice_file_path} label="View invoice" />}
        {p.payment_iban && <CopyButton value={p.payment_iban} label={formatIban(p.payment_iban)} />}
        {p.payment_qr_reference && <CopyButton value={p.payment_qr_reference} />}
        {p.locked && finance && <UnlockPurchaseButton id={p.id} />}
      </div>

      {editable ? (
        <PurchaseForm
          expenseTypes={expenseTypes ?? []}
          costCenters={costCenters ?? []}
          assetThresholdCents={Number(threshold?.value ?? 100000)}
          existing={p}
        />
      ) : (
        <p className="rounded-md border bg-muted/40 p-4 text-sm text-muted-foreground">
          This purchase belongs to a locked accounting period and can no longer be edited.
          {finance && " Unlock it above to make changes (audit-logged)."}
        </p>
      )}
    </div>
  );
}
