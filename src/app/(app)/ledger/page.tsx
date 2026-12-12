import { Fragment } from "react";
import Link from "next/link";
import { booksContext } from "@/lib/books";
import { formatCents } from "@/lib/money";
import { today, yearStart } from "@/lib/ledger";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

type Row = {
  account_id: string; number: string; name: string; class: string;
  opening_cents: number; debit_cents: number; credit_cents: number; closing_cents: number;
};

const CLASS_TITLES: Record<string, string> = {
  asset: "Assets", liability: "Liabilities", equity: "Equity", pl: "Income statement", closing: "Closing accounts",
};

export default async function TrialBalancePage({ searchParams }: { searchParams: { e?: string; from?: string; to?: string } }) {
  const { supabase, entity } = await booksContext(searchParams.e);
  if (!entity) return <p className="text-muted-foreground">No company set up yet. Run supabase/seed_loxo.sql.</p>;
  const from = searchParams.from ?? yearStart();
  const to = searchParams.to ?? today();

  const { data, error } = await supabase.rpc("trial_balance", { p_entity: entity.id, p_from: from, p_to: to });
  const rows = ((data ?? []) as Row[]).map((r) => ({ ...r, opening_cents: Number(r.opening_cents), debit_cents: Number(r.debit_cents), credit_cents: Number(r.credit_cents), closing_cents: Number(r.closing_cents) }));
  const totals = rows.reduce(
    (t, r) => ({ debit: t.debit + r.debit_cents, credit: t.credit + r.credit_cents, closing: t.closing + r.closing_cents }),
    { debit: 0, credit: 0, closing: 0 }
  );
  const result = -rows.filter((r) => r.class === "pl").reduce((s, r) => s + r.closing_cents, 0);
  const groups = ["asset", "liability", "equity", "pl", "closing"].map((c) => ({ c, rows: rows.filter((r) => r.class === c) })).filter((g) => g.rows.length);
  const cur = entity.base_currency;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Trial balance — {entity.name}</h1>
          <p className="text-sm text-muted-foreground">
            Posted entries only. Amounts in {cur}; debit positive, credit negative.
            {entity.books_of_record !== "app" && (
              <> Books of record are still kept in {entity.books_of_record === "abaninja" ? "AbaNinja" : "DATEV"} — this is the parallel ledger.</>
            )}
          </p>
        </div>
        <form className="flex items-end gap-2">
          <input type="hidden" name="e" value={entity.code} />
          <div><Label htmlFor="from">From</Label><Input id="from" type="date" name="from" defaultValue={from} /></div>
          <div><Label htmlFor="to">To</Label><Input id="to" type="date" name="to" defaultValue={to} /></div>
          <Button type="submit" variant="outline">Show</Button>
        </form>
      </div>

      {error && <p className="text-sm text-destructive">{error.message}</p>}

      <div className="grid gap-4 sm:grid-cols-3">
        <Card><CardHeader><CardDescription>Debits in period</CardDescription><CardTitle>{formatCents(totals.debit, cur)}</CardTitle></CardHeader></Card>
        <Card><CardHeader><CardDescription>Credits in period</CardDescription><CardTitle>{formatCents(totals.credit, cur)}</CardTitle></CardHeader></Card>
        <Card>
          <CardHeader>
            <CardDescription>Result year to date ({result >= 0 ? "profit" : "loss"})</CardDescription>
            <CardTitle className={result < 0 ? "text-destructive" : ""}>{formatCents(result, cur)}</CardTitle>
          </CardHeader>
        </Card>
      </div>

      {rows.length === 0 ? (
        <Card><CardContent className="py-10 text-center text-sm text-muted-foreground">
          No posted entries in this range. Start with <Link className="underline" href={`/ledger/abaninja?e=${entity.code}`}>the AbaNinja import</Link> to load the chart and opening balances.
        </CardContent></Card>
      ) : (
        <Card>
          <CardContent className="p-0">
            <Table>
              <THead>
                <TR>
                  <TH className="w-20">Account</TH><TH>Name</TH>
                  <TH className="text-right">Opening</TH><TH className="text-right">Debit</TH>
                  <TH className="text-right">Credit</TH><TH className="text-right">Closing</TH>
                </TR>
              </THead>
              <TBody>
                {groups.map((g) => (
                  <Fragment key={g.c}>
                    <TR className="bg-muted/40"><TD colSpan={6} className="font-semibold">{CLASS_TITLES[g.c]}</TD></TR>
                    {g.rows.map((r) => (
                      <TR key={r.account_id}>
                        <TD className="font-mono">
                          <Link className="underline-offset-2 hover:underline" href={`/ledger/account/${r.account_id}?e=${entity.code}&from=${from}&to=${to}`}>{r.number}</Link>
                        </TD>
                        <TD>{r.name}</TD>
                        <TD className="text-right tabular-nums">{formatCents(r.opening_cents)}</TD>
                        <TD className="text-right tabular-nums">{r.debit_cents ? formatCents(r.debit_cents) : ""}</TD>
                        <TD className="text-right tabular-nums">{r.credit_cents ? formatCents(r.credit_cents) : ""}</TD>
                        <TD className="text-right font-medium tabular-nums">{formatCents(r.closing_cents)}</TD>
                      </TR>
                    ))}
                  </Fragment>
                ))}
                <TR className="border-t-2 font-semibold">
                  <TD colSpan={3}>Total</TD>
                  <TD className="text-right tabular-nums">{formatCents(totals.debit)}</TD>
                  <TD className="text-right tabular-nums">{formatCents(totals.credit)}</TD>
                  <TD className={"text-right tabular-nums " + (totals.closing !== 0 ? "text-destructive" : "")}>{formatCents(totals.closing)}</TD>
                </TR>
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
