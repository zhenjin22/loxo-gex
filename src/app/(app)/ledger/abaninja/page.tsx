import Link from "next/link";
import { booksContext } from "@/lib/books";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { AbaUpload, OpeningButton } from "./aba-client";

export default async function AbaNinjaPage({ searchParams }: { searchParams: { e?: string; imp?: string; asof?: string; all?: string } }) {
  const { supabase, entity, canWrite } = await booksContext(searchParams.e);
  if (!entity) return null;

  const { data: imports } = await supabase
    .from("aba_imports").select("id, filename, date_from, date_to, account_count, line_count, imported_at")
    .eq("entity_id", entity.id).order("imported_at", { ascending: false });
  const list = (imports ?? []) as any[];
  const imp = list.find((i) => i.id === searchParams.imp) ?? list[0];

  let rows: { number: string; name: string; aba: number; app: number; diff: number }[] = [];
  let asOf = searchParams.asof ?? imp?.date_to ?? "";
  let openingDraft: string | null = null;
  if (imp) {
    const yearStart = `${asOf.slice(0, 4)}-01-01`;
    const [{ data: aba }, { data: tb }, { data: opening }] = await Promise.all([
      supabase.rpc("aba_balances", { p_import: imp.id, p_as_of: asOf }),
      supabase.rpc("trial_balance", { p_entity: entity.id, p_from: yearStart, p_to: asOf }),
      supabase.from("journal_entries").select("id, status").eq("source", "opening").eq("source_ref", `aba:${imp.id}`).maybeSingle(),
    ]);
    openingDraft = opening?.id ?? null;
    const app = new Map(((tb ?? []) as any[]).map((r) => [r.number, { name: r.name, v: Number(r.closing_cents) }]));
    const seen = new Set<string>();
    for (const a of (aba ?? []) as any[]) {
      seen.add(a.number);
      const v = app.get(a.number)?.v ?? 0;
      rows.push({ number: a.number, name: a.name, aba: Number(a.balance_cents), app: v, diff: v - Number(a.balance_cents) });
    }
    for (const [number, x] of app) if (!seen.has(number)) rows.push({ number, name: x.name, aba: 0, app: x.v, diff: x.v });
    rows.sort((a, b) => a.number.localeCompare(b.number));
  }
  const diffs = rows.filter((r) => r.diff !== 0);
  const shown = searchParams.all ? rows : diffs;
  const cur = entity.base_currency;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">AbaNinja parallel run — {entity.name}</h1>
        <p className="text-sm text-muted-foreground">
          AbaNinja stays the books of record until the app has matched it for three consecutive months.
          Load AbaNinja&apos;s <em>Extraits de compte</em> export (all accounts, one sheet each) and compare balances account by account.
        </p>
      </div>

      {canWrite && <AbaUpload entityId={entity.id} />}

      {list.length > 0 && (
        <Card>
          <CardHeader><CardTitle className="text-base">Imports</CardTitle></CardHeader>
          <CardContent className="p-0">
            <Table>
              <THead><TR><TH>File</TH><TH>Covers</TH><TH>Accounts</TH><TH>Lines</TH><TH>Imported</TH><TH /></TR></THead>
              <TBody>
                {list.map((i) => (
                  <TR key={i.id} className={i.id === imp?.id ? "bg-muted/40" : ""}>
                    <TD>{i.filename}</TD>
                    <TD className="whitespace-nowrap">{formatDate(i.date_from)} – {formatDate(i.date_to)}</TD>
                    <TD>{i.account_count}</TD><TD>{i.line_count}</TD>
                    <TD className="text-xs text-muted-foreground">{formatDate(i.imported_at)}</TD>
                    <TD><Link className="text-sm underline" href={`?e=${entity.code}&imp=${i.id}`}>Compare</Link></TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}

      {imp && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div>
                <CardTitle className="text-base">App vs AbaNinja at {formatDate(asOf)}</CardTitle>
                <CardDescription>
                  {diffs.length === 0
                    ? "No differences — the app's ledger matches AbaNinja on every account."
                    : `${diffs.length} account(s) differ. Until the app's own processes (invoices, bank, payroll) are live, differences are expected; each one should end up explained.`}
                </CardDescription>
              </div>
              <form className="flex items-end gap-2">
                <input type="hidden" name="e" value={entity.code} />
                <input type="hidden" name="imp" value={imp.id} />
                <div><Label htmlFor="asof">As of</Label><Input id="asof" type="date" name="asof" defaultValue={asOf} /></div>
                <label className="flex items-center gap-1 pb-2 text-sm"><input type="checkbox" name="all" value="1" defaultChecked={!!searchParams.all} /> all accounts</label>
                <Button type="submit" variant="outline">Compare</Button>
              </form>
            </div>
            {canWrite && (
              <div className="pt-2">
                {openingDraft ? (
                  <Link className="text-sm underline" href={`/ledger/journal/${openingDraft}?e=${entity.code}`}>Opening-balance entry from this import</Link>
                ) : (
                  <OpeningButton importId={imp.id} entityCode={entity.code} defaultDate={imp.date_from} />
                )}
              </div>
            )}
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <THead><TR><TH>Account</TH><TH>Name</TH><TH className="text-right">AbaNinja</TH><TH className="text-right">App</TH><TH className="text-right">Difference</TH></TR></THead>
              <TBody>
                {shown.map((r) => (
                  <TR key={r.number}>
                    <TD className="font-mono">{r.number}</TD>
                    <TD>{r.name}</TD>
                    <TD className="text-right tabular-nums">{formatCents(r.aba)}</TD>
                    <TD className="text-right tabular-nums">{formatCents(r.app)}</TD>
                    <TD className="text-right tabular-nums">{r.diff === 0 ? <Badge variant="green">match</Badge> : <span className="text-destructive">{formatCents(r.diff)}</span>}</TD>
                  </TR>
                ))}
                {shown.length === 0 && <TR><TD colSpan={5} className="py-6 text-center text-muted-foreground">Nothing to show.</TD></TR>}
                <TR className="font-semibold">
                  <TD colSpan={2}>Total ({cur})</TD>
                  <TD className="text-right tabular-nums">{formatCents(rows.reduce((s, r) => s + r.aba, 0))}</TD>
                  <TD className="text-right tabular-nums">{formatCents(rows.reduce((s, r) => s + r.app, 0))}</TD>
                  <TD className="text-right tabular-nums">{formatCents(rows.reduce((s, r) => s + Math.abs(r.diff), 0))} abs.</TD>
                </TR>
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
