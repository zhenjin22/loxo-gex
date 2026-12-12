import Link from "next/link";
import { booksContext } from "@/lib/books";
import { loadCapitalisation } from "@/lib/timesheets";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { lastDayOfMonth } from "@/lib/ledger";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { AllocationSelect, BookCapitalisation, RateEditor } from "../timesheet-client";

const LABEL: Record<string, string> = {
  internal_development: "Internal development (capitalised)",
  external_project: "External projects / grants",
  management: "Company management",
  other: "Other",
  unmapped: "Not mapped yet",
};

export default async function TimesheetImportPage({ params, searchParams }: { params: { id: string }; searchParams: { e?: string } }) {
  const { supabase, canWrite } = await booksContext(searchParams.e);
  const { imp, mapping, result } = await loadCapitalisation(supabase, params.id);
  const { data: entity } = await supabase.from("entities").select("id, code, base_currency").eq("id", imp.entity_id).single();
  const { data: byProject } = await supabase.rpc("timesheet_hours_by_project", { p_import: params.id });
  const projects = ((byProject ?? []) as { project: string; client: string | null; hours: number }[]);
  const { data: entry } = imp.capitalisation_entry_id
    ? await supabase.from("journal_entries").select("id, status, entry_no").eq("id", imp.capitalisation_entry_id).single()
    : { data: null };
  const cur = entity!.base_currency;

  return (
    <div className="space-y-4">
      <div>
        <Link href={`/timesheets?e=${entity!.code}`} className="text-sm text-muted-foreground hover:underline">← Timesheets</Link>
        <h1 className="text-2xl font-semibold">Clockify {formatDate(imp.date_from)} – {formatDate(imp.date_to)}</h1>
        <p className="text-sm text-muted-foreground">{imp.filename} · {imp.row_count} entries · {Number(imp.total_hours).toFixed(2)} h</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        {(["internal_development", "external_project", "unmapped"] as const).map((k) => (
          <Card key={k}><CardHeader><CardDescription>{LABEL[k]}</CardDescription><CardTitle>{result.byAllocation[k].toFixed(2)} h</CardTitle></CardHeader></Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Capitalisation of own development</CardTitle>
          <CardDescription>
            Hours on internal-development projects × each person&apos;s hourly cost. People without a rate on file are valued at the
            average rate{result.averageRateCents ? ` (${formatCents(result.averageRateCents, cur)}/h)` : ""} and flagged.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Table>
            <THead><TR><TH>Person</TH><TH className="text-right">Hours</TH><TH>Hourly cost</TH><TH className="text-right">Amount</TH></TR></THead>
            <TBody>
              {result.people.map((p) => (
                <TR key={p.user_email}>
                  <TD>{p.user_name}<div className="text-xs text-muted-foreground">{p.user_email}</div></TD>
                  <TD className="text-right tabular-nums">{p.hours.toFixed(2)}</TD>
                  <TD>
                    {canWrite ? (
                      <RateEditor entityId={imp.entity_id} email={p.user_email} name={p.user_name} validFrom={imp.date_from}
                        cents={p.rate_source === "own" ? p.rate_cents : null} fallback={p.rate_source === "average" ? p.rate_cents : null} />
                    ) : p.rate_cents ? formatCents(p.rate_cents) : "—"}
                  </TD>
                  <TD className="text-right tabular-nums">{p.amount_cents ? formatCents(p.amount_cents) : "—"}</TD>
                </TR>
              ))}
              <TR className="font-semibold">
                <TD>Total</TD><TD className="text-right tabular-nums">{result.totalHours.toFixed(2)}</TD><TD />
                <TD className="text-right tabular-nums">{formatCents(result.totalCents, cur)}</TD>
              </TR>
            </TBody>
          </Table>
          {canWrite && (
            <BookCapitalisation
              importId={imp.id}
              entityCode={entity!.code}
              defaultDate={lastDayOfMonth((imp.date_to ?? imp.date_from).slice(0, 7))}
              existing={entry ? { id: entry.id, label: entry.entry_no ?? "draft" } : null}
              blocked={result.unmappedProjects.length > 0 ? "Map every project first" : result.totalCents <= 0 ? "Enter hourly costs first" : null}
            />
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Projects</CardTitle>
          <CardDescription>How each Clockify project is treated. The choice is remembered for future imports.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Clockify project</TH><TH>Client</TH><TH className="text-right">Hours</TH><TH>Treatment</TH></TR></THead>
            <TBody>
              {projects.map((p) => (
                <TR key={p.project}>
                  <TD>{p.project}</TD>
                  <TD className="text-sm text-muted-foreground">{p.client ?? ""}</TD>
                  <TD className="text-right tabular-nums">{Number(p.hours).toFixed(2)}</TD>
                  <TD>
                    {canWrite
                      ? <AllocationSelect entityId={imp.entity_id} project={p.project} value={mapping.get(p.project) ?? ""} />
                      : LABEL[mapping.get(p.project) ?? "unmapped"]}
                  </TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
