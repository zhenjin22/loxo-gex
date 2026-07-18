import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { LineStatusBadge, PurchaseStatusBadge } from "@/components/ui/badge";
import { Plus, CreditCard } from "lucide-react";

export default async function HomePage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const [{ data: purchases }, { data: lines }] = await Promise.all([
    supabase
      .from("purchases")
      .select("id, vendor_name, amount_gross_cents, currency, status, due_date, invoice_file_path")
      .eq("created_by", user.id)
      .eq("status", "open")
      .order("due_date", { ascending: true, nullsFirst: false })
      .limit(8),
    supabase
      .from("statement_lines")
      .select("id, txn_date, description, amount_cents, currency, status, spender_id")
      .eq("status", "unmatched")
      .eq("locked", false)
      .order("txn_date", { ascending: true })
      .limit(50),
  ]);

  const myLines = (lines ?? []).filter((l) => l.spender_id === user.id);
  const claimable = (lines ?? []).filter((l) => l.spender_id === null);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">My open items</h1>
        <div className="flex gap-2">
          <Link href="/purchases/new">
            <Button>
              <Plus className="h-4 w-4" /> New purchase
            </Button>
          </Link>
          <Link href="/reconcile">
            <Button variant="outline">
              <CreditCard className="h-4 w-4" /> Reconcile cards
            </Button>
          </Link>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Open purchases</CardTitle>
            <CardDescription>Invoices you created that are not yet paid</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {(purchases ?? []).length === 0 && (
              <p className="text-sm text-muted-foreground">Nothing open. 🎉</p>
            )}
            {(purchases ?? []).map((pu) => (
              <Link
                key={pu.id}
                href={`/purchases/${pu.id}`}
                className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-sm hover:bg-accent"
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">{pu.vendor_name}</div>
                  <div className="text-xs text-muted-foreground">
                    due {formatDate(pu.due_date)}
                    {!pu.invoice_file_path && " · missing invoice file"}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">{formatCents(pu.amount_gross_cents, pu.currency)}</span>
                  <PurchaseStatusBadge status={pu.status} />
                </div>
              </Link>
            ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Card lines to reconcile</CardTitle>
            <CardDescription>
              {myLines.length} of yours · {claimable.length} unclaimed across all cards
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {myLines.length === 0 && (
              <p className="text-sm text-muted-foreground">No card lines waiting for you.</p>
            )}
            {myLines.slice(0, 8).map((l) => (
              <Link
                key={l.id}
                href="/reconcile"
                className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-sm hover:bg-accent"
              >
                <div className="min-w-0">
                  <div className="font-medium truncate">{l.description}</div>
                  <div className="text-xs text-muted-foreground">{formatDate(l.txn_date)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="tabular-nums">{formatCents(l.amount_cents, l.currency)}</span>
                  <LineStatusBadge status={l.status} />
                </div>
              </Link>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
