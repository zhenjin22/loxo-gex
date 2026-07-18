import Link from "next/link";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { PurchaseStatusBadge } from "@/components/ui/badge";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { Plus, Lock, Paperclip } from "lucide-react";

export default async function PurchasesPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  const finance = isFinance(profile as Profile);

  const { data: purchases } = await supabase
    .from("purchases")
    .select(
      "id, vendor_name, invoice_number, invoice_date, due_date, currency, amount_gross_cents, status, locked, invoice_file_path, created_by, creator:profiles!purchases_created_by_fkey(full_name)"
    )
    .order("invoice_date", { ascending: false })
    .limit(300);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">{finance ? "All purchases" : "My purchases"}</h1>
        <Link href="/purchases/new">
          <Button>
            <Plus className="h-4 w-4" /> New purchase
          </Button>
        </Link>
      </div>

      <Table>
        <THead>
          <TR>
            <TH>Vendor</TH>
            <TH className="hidden sm:table-cell">Invoice #</TH>
            <TH className="hidden sm:table-cell">Date</TH>
            <TH>Due</TH>
            <TH className="text-right">Gross</TH>
            {finance && <TH className="hidden md:table-cell">By</TH>}
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {(purchases ?? []).map((p: any) => (
            <TR key={p.id}>
              <TD>
                <Link href={`/purchases/${p.id}`} className="font-medium hover:underline">
                  {p.vendor_name}
                </Link>
                <span className="ml-1 inline-flex items-center gap-1 text-muted-foreground">
                  {p.invoice_file_path && <Paperclip className="h-3 w-3" />}
                  {p.locked && <Lock className="h-3 w-3" />}
                </span>
              </TD>
              <TD className="hidden sm:table-cell text-muted-foreground">{p.invoice_number ?? "—"}</TD>
              <TD className="hidden sm:table-cell">{formatDate(p.invoice_date)}</TD>
              <TD>{formatDate(p.due_date)}</TD>
              <TD className="text-right tabular-nums">{formatCents(p.amount_gross_cents, p.currency)}</TD>
              {finance && (
                <TD className="hidden md:table-cell text-muted-foreground">{p.creator?.full_name}</TD>
              )}
              <TD>
                <PurchaseStatusBadge status={p.status} />
              </TD>
            </TR>
          ))}
          {(purchases ?? []).length === 0 && (
            <TR>
              <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                No purchases yet — create the first one.
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}
