import Link from "next/link";
import { notFound } from "next/navigation";
import { booksContext } from "@/lib/books";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { SOURCE_LABELS } from "@/lib/ledger";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { EntryActions } from "./entry-actions";

export default async function EntryPage({ params, searchParams }: { params: { id: string }; searchParams: { e?: string } }) {
  const { supabase, canWrite, user } = await booksContext(searchParams.e);
  const { data: e } = await supabase
    .from("journal_entries")
    .select(`*, entity:entities(code, name, base_currency),
      creator:profiles!journal_entries_created_by_fkey(full_name),
      poster:profiles!journal_entries_posted_by_fkey(full_name),
      lines:journal_lines(id, line_no, debit_cents, credit_cents, description, vat_code, account:accounts(id, number, name), project:projects(code))`)
    .eq("id", params.id)
    .single();
  if (!e) notFound();
  const { data: fourEyes } = await supabase.from("settings").select("value").eq("key", "four_eyes_sources").single();
  const needsSecond = ((fourEyes?.value as string[]) ?? []).includes(e.source);
  const ownDraft = e.created_by === user.id;
  const lines = [...(e.lines as any[])].sort((a, b) => a.line_no - b.line_no);
  const total = lines.reduce((s, l) => s + Number(l.debit_cents), 0);
  const related = e.reversal_of ?? e.reversed_by;
  const entity = e.entity as any;

  return (
    <div className="space-y-4">
      <Link href={`/ledger/journal?e=${entity.code}`} className="text-sm text-muted-foreground hover:underline">← Journal</Link>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle>{e.entry_no ?? "Draft entry"} · {formatDate(e.entry_date)}</CardTitle>
              <CardDescription className="mt-1">{e.description}</CardDescription>
            </div>
            <Badge variant={e.status === "draft" ? "amber" : e.status === "posted" ? "green" : "grey"}>{e.status}</Badge>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
            <div><dt className="inline text-muted-foreground">Company: </dt><dd className="inline">{entity.name}</dd></div>
            <div><dt className="inline text-muted-foreground">Source: </dt><dd className="inline">{SOURCE_LABELS[e.source]}{e.source_ref ? ` (${e.source_ref})` : ""}</dd></div>
            <div><dt className="inline text-muted-foreground">Prepared by: </dt><dd className="inline">{(e.creator as any)?.full_name ?? "—"} · {formatDate(e.created_at)}</dd></div>
            <div><dt className="inline text-muted-foreground">Posted by: </dt><dd className="inline">{(e.poster as any)?.full_name ?? "—"}{e.posted_at ? ` · ${formatDate(e.posted_at)}` : ""}</dd></div>
            {e.reversal_reason && <div className="sm:col-span-2"><dt className="inline text-muted-foreground">Reversal reason: </dt><dd className="inline">{e.reversal_reason}</dd></div>}
            {related && <div><dt className="inline text-muted-foreground">Linked entry: </dt><dd className="inline"><Link className="underline" href={`/ledger/journal/${related}?e=${entity.code}`}>open</Link></dd></div>}
            {e.hash && <div className="sm:col-span-2"><dt className="inline text-muted-foreground">Fingerprint: </dt><dd className="inline break-all font-mono text-xs">{e.hash}</dd></div>}
          </dl>

          <Table>
            <THead><TR><TH>Account</TH><TH>Text</TH><TH>Project</TH><TH className="text-right">Debit</TH><TH className="text-right">Credit</TH></TR></THead>
            <TBody>
              {lines.map((l) => (
                <TR key={l.id}>
                  <TD><span className="font-mono">{l.account.number}</span> {l.account.name}</TD>
                  <TD>{l.description}</TD>
                  <TD className="text-xs">{l.project?.code ?? ""}</TD>
                  <TD className="text-right tabular-nums">{Number(l.debit_cents) ? formatCents(Number(l.debit_cents)) : ""}</TD>
                  <TD className="text-right tabular-nums">{Number(l.credit_cents) ? formatCents(Number(l.credit_cents)) : ""}</TD>
                </TR>
              ))}
              <TR className="font-semibold"><TD colSpan={3}>Total {entity.base_currency}</TD><TD className="text-right tabular-nums">{formatCents(total)}</TD><TD className="text-right tabular-nums">{formatCents(total)}</TD></TR>
            </TBody>
          </Table>

          {canWrite && (
            <EntryActions
              id={e.id}
              entityCode={entity.code}
              status={e.status}
              blockedByFourEyes={e.status === "draft" && needsSecond && ownDraft}
            />
          )}
        </CardContent>
      </Card>
    </div>
  );
}
