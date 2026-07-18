import { notFound, redirect } from "next/navigation";
import Link from "next/link";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge, LineStatusBadge } from "@/components/ui/badge";
import { DocLink } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";

export default async function StatementDetailPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const { data: s } = await supabase
    .from("statements")
    .select(
      "id, period, status, source_filename, imported_at, card:cards(label, last4), lines:statement_lines(id, txn_date, description, amount_cents, currency, status, receipt_file_path, spender:profiles!statement_lines_spender_id_fkey(full_name))"
    )
    .eq("id", params.id)
    .maybeSingle();
  if (!s) notFound();

  const lines = ((s as any).lines ?? []).sort((a: any, b: any) =>
    a.txn_date.localeCompare(b.txn_date)
  );
  const matched = lines.filter((l: any) => l.status !== "unmatched").length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">
            {(s as any).card?.label} — {s.period}
          </h1>
          <p className="text-sm text-muted-foreground">
            {s.source_filename} · imported {formatDate(s.imported_at)} · {matched}/{lines.length}{" "}
            reconciled
          </p>
        </div>
        <div className="flex items-center gap-2">
          {s.status === "closed" ? <Badge variant="secondary">Closed</Badge> : <Badge variant="grey">Open</Badge>}
          <Link href="/reconcile" className="text-sm text-primary hover:underline">
            Reconcile view →
          </Link>
        </div>
      </div>

      <Table>
        <THead>
          <TR>
            <TH>Date</TH>
            <TH>Description</TH>
            <TH className="text-right">Amount</TH>
            <TH>Spender</TH>
            <TH>Status</TH>
            <TH>Receipt</TH>
          </TR>
        </THead>
        <TBody>
          {lines.map((l: any) => (
            <TR key={l.id}>
              <TD>{formatDate(l.txn_date)}</TD>
              <TD className="max-w-[300px] truncate">{l.description}</TD>
              <TD className="text-right tabular-nums">{formatCents(l.amount_cents, l.currency)}</TD>
              <TD className="text-muted-foreground">{l.spender?.full_name ?? "unclaimed"}</TD>
              <TD>
                <LineStatusBadge status={l.status} />
              </TD>
              <TD>
                {l.receipt_file_path && (
                  <DocLink bucket="receipts" path={l.receipt_file_path} label="View" />
                )}
              </TD>
            </TR>
          ))}
        </TBody>
      </Table>
    </div>
  );
}
