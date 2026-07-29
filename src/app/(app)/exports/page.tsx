import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { ExportsClient } from "./exports-client";

export default async function ExportsPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  // periods that have data: closed purchases, statements, closed claims — with row counts
  const [{ data: pPeriods }, { data: sPeriods }, { data: cPeriods }] = await Promise.all([
    supabase.from("purchases").select("accounting_period").not("accounting_period", "is", null),
    supabase.from("statements").select("period, lines:statement_lines(count)"),
    supabase
      .from("expense_claims")
      .select("accounting_period, lines:expense_claim_lines(count)")
      .not("accounting_period", "is", null),
  ]);
  const counts: Record<string, { purchases: number; lines: number; claim_lines: number }> = {};
  const bump = (period: string, kind: "purchases" | "lines" | "claim_lines", n: number) => {
    counts[period] ??= { purchases: 0, lines: 0, claim_lines: 0 };
    counts[period][kind] += n;
  };
  for (const x of (pPeriods as any[]) ?? []) bump(x.accounting_period, "purchases", 1);
  for (const s of (sPeriods as any[]) ?? []) bump(s.period, "lines", s.lines?.[0]?.count ?? 0);
  for (const c of (cPeriods as any[]) ?? [])
    bump(c.accounting_period, "claim_lines", c.lines?.[0]?.count ?? 0);
  const periods = Object.keys(counts).sort().reverse();

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-2xl font-semibold">Exports</h1>
      <Card>
        <CardHeader>
          <CardTitle>AbaNinja / accountant export</CardTitle>
          <CardDescription>
            CSV per closed month (columns: date; document_no; vendor_or_description; account_code;
            cost_center; currency; amount_net; vat_rate; vat_amount; amount_gross; person;
            paid_at; file_link — signed links valid 30 days; paid_at empty = unpaid at export
            time), plus a ZIP of all documents. Expense-claim rows share one document_no per
            claim — that number is also the payment reference of the single bank transfer.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ExportsClient periods={periods} counts={counts} />
        </CardContent>
      </Card>
    </div>
  );
}
