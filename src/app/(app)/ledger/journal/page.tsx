import Link from "next/link";
import { booksContext } from "@/lib/books";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { SOURCE_LABELS } from "@/lib/ledger";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

const STATUS: Record<string, "amber" | "green" | "grey"> = { draft: "amber", posted: "green", reversed: "grey" };

export default async function JournalPage({ searchParams }: { searchParams: { e?: string; status?: string } }) {
  const { supabase, entity, canWrite, user } = await booksContext(searchParams.e);
  if (!entity) return null;
  const status = searchParams.status ?? "all";

  let q = supabase
    .from("journal_entries")
    .select("id, entry_no, entry_date, description, source, status, created_by, created_at, creator:profiles!journal_entries_created_by_fkey(full_name), lines:journal_lines(debit_cents)")
    .eq("entity_id", entity.id)
    .order("entry_date", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(300);
  if (status !== "all") q = q.eq("status", status);
  const { data } = await q;
  const entries = (data ?? []) as any[];

  const { data: drafts } = await supabase
    .from("journal_entries")
    .select("id, created_by, source")
    .eq("entity_id", entity.id)
    .eq("status", "draft");
  const { data: fourEyes } = await supabase.from("settings").select("value").eq("key", "four_eyes_sources").single();
  const needsOther = new Set<string>((fourEyes?.value as string[]) ?? []);
  const waitingForMe = (drafts ?? []).filter((d: any) => d.created_by !== user.id || !needsOther.has(d.source)).length;
  const waitingForOthers = (drafts ?? []).length - waitingForMe;

  const tab = (s: string, label: string) => (
    <Link href={`/ledger/journal?e=${entity.code}&status=${s}`}
      className={"rounded-full px-3 py-1 text-sm " + (status === s ? "bg-secondary font-medium" : "text-muted-foreground hover:bg-accent")}>
      {label}
    </Link>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Journal — {entity.name}</h1>
        {canWrite && (
          <Link href={`/ledger/journal/new?e=${entity.code}`} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            New manual entry
          </Link>
        )}
      </div>

      {canWrite && (drafts?.length ?? 0) > 0 && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Card>
            <CardHeader>
              <CardDescription>Drafts you can review and post</CardDescription>
              <CardTitle>{waitingForMe}</CardTitle>
            </CardHeader>
          </Card>
          <Card>
            <CardHeader>
              <CardDescription>Your drafts waiting for a second person (four-eyes)</CardDescription>
              <CardTitle>{waitingForOthers}</CardTitle>
            </CardHeader>
          </Card>
        </div>
      )}

      <div className="flex gap-1">
        {tab("all", "All")}{tab("draft", "Drafts")}{tab("posted", "Posted")}{tab("reversed", "Reversed")}
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <THead>
              <TR><TH>Date</TH><TH>No.</TH><TH>Description</TH><TH>Source</TH><TH>Prepared by</TH><TH className="text-right">Amount</TH><TH>Status</TH></TR>
            </THead>
            <TBody>
              {entries.length === 0 && (
                <TR><TD colSpan={7} className="py-8 text-center text-muted-foreground">No entries.</TD></TR>
              )}
              {entries.map((e) => (
                <TR key={e.id}>
                  <TD className="whitespace-nowrap">{formatDate(e.entry_date)}</TD>
                  <TD className="whitespace-nowrap font-mono text-xs">{e.entry_no ?? "—"}</TD>
                  <TD><Link className="hover:underline" href={`/ledger/journal/${e.id}?e=${entity.code}`}>{e.description}</Link></TD>
                  <TD className="text-xs text-muted-foreground">{SOURCE_LABELS[e.source] ?? e.source}</TD>
                  <TD className="text-xs">{e.creator?.full_name ?? "—"}</TD>
                  <TD className="text-right tabular-nums">{formatCents(e.lines.reduce((s: number, l: any) => s + Number(l.debit_cents), 0))}</TD>
                  <TD><Badge variant={STATUS[e.status]}>{e.status}</Badge></TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
