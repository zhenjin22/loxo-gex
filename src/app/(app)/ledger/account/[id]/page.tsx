import Link from "next/link";
import { notFound } from "next/navigation";
import { booksContext } from "@/lib/books";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { today, yearStart, SOURCE_LABELS } from "@/lib/ledger";
import { Card, CardContent } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

export default async function AccountLedgerPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { e?: string; from?: string; to?: string };
}) {
  const { supabase } = await booksContext(searchParams.e);
  const from = searchParams.from ?? yearStart();
  const to = searchParams.to ?? today();
  const { data: account } = await supabase
    .from("accounts").select("id, entity_id, number, name, class, entity:entities(code, base_currency)").eq("id", params.id).single();
  if (!account) notFound();
  const entity = account.entity as unknown as { code: string; base_currency: string };

  const { data: tb } = await supabase.rpc("trial_balance", { p_entity: account.entity_id, p_from: from, p_to: to });
  const opening = Number(((tb ?? []) as any[]).find((r) => r.account_id === params.id)?.opening_cents ?? 0);

  const { data: lines } = await supabase
    .from("journal_lines")
    .select("id, debit_cents, credit_cents, description, entry:journal_entries!inner(id, entry_no, entry_date, description, source, status)")
    .eq("account_id", params.id)
    .in("entry.status", ["posted", "reversed"])
    .gte("entry.entry_date", from)
    .lte("entry.entry_date", to)
    .limit(5000);

  const rows = ((lines ?? []) as any[]).sort((a, b) =>
    a.entry.entry_date === b.entry.entry_date ? String(a.entry.entry_no).localeCompare(String(b.entry.entry_no)) : a.entry.entry_date < b.entry.entry_date ? -1 : 1
  );
  let running = opening;

  return (
    <div className="space-y-4">
      <div>
        <Link href={`/ledger?e=${entity.code}&from=${from}&to=${to}`} className="text-sm text-muted-foreground hover:underline">← Trial balance</Link>
        <h1 className="text-2xl font-semibold"><span className="font-mono">{account.number}</span> {account.name}</h1>
        <p className="text-sm text-muted-foreground">{formatDate(from)} – {formatDate(to)} · {entity.base_currency}</p>
      </div>
      <Card>
        <CardContent className="p-0">
          <Table>
            <THead>
              <TR><TH>Date</TH><TH>Entry</TH><TH>Text</TH><TH className="text-right">Debit</TH><TH className="text-right">Credit</TH><TH className="text-right">Balance</TH></TR>
            </THead>
            <TBody>
              <TR className="bg-muted/40"><TD colSpan={5}>Opening balance</TD><TD className="text-right tabular-nums">{formatCents(opening)}</TD></TR>
              {rows.map((l) => {
                running += Number(l.debit_cents) - Number(l.credit_cents);
                return (
                  <TR key={l.id}>
                    <TD className="whitespace-nowrap">{formatDate(l.entry.entry_date)}</TD>
                    <TD className="whitespace-nowrap font-mono text-xs">
                      <Link className="hover:underline" href={`/ledger/journal/${l.entry.id}?e=${entity.code}`}>{l.entry.entry_no}</Link>
                      {l.entry.status === "reversed" && <Badge variant="grey" className="ml-1">reversed</Badge>}
                    </TD>
                    <TD>
                      {l.description || l.entry.description}
                      <span className="ml-2 text-xs text-muted-foreground">{SOURCE_LABELS[l.entry.source]}</span>
                    </TD>
                    <TD className="text-right tabular-nums">{Number(l.debit_cents) ? formatCents(Number(l.debit_cents)) : ""}</TD>
                    <TD className="text-right tabular-nums">{Number(l.credit_cents) ? formatCents(Number(l.credit_cents)) : ""}</TD>
                    <TD className="text-right tabular-nums">{formatCents(running)}</TD>
                  </TR>
                );
              })}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
