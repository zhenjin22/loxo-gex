import Link from "next/link";
import { booksContext } from "@/lib/books";
import { formatDate } from "@/lib/utils";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { ClockifyUpload } from "./timesheet-client";

export default async function TimesheetsPage({ searchParams }: { searchParams: { e?: string } }) {
  const { supabase, entity, canWrite } = await booksContext(searchParams.e);
  if (!entity) return null;
  const { data } = await supabase
    .from("timesheet_imports")
    .select("id, filename, date_from, date_to, row_count, total_hours, imported_at, capitalisation_entry_id, entry:journal_entries(status, entry_no)")
    .eq("entity_id", entity.id)
    .order("date_from", { ascending: false });
  const imports = (data ?? []) as any[];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Timesheets — {entity.name}</h1>
        <p className="text-sm text-muted-foreground">
          Clockify hours drive two things in the books: the capitalisation of own development (Dr 1740 / Cr 3611)
          and the cost of each funded project for grant reports. Until the Clockify API key arrives, upload the Excel export.
        </p>
      </div>
      {canWrite && <ClockifyUpload entityId={entity.id} entityCode={entity.code} />}
      <Card>
        <CardHeader><CardTitle className="text-base">Imports</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Period</TH><TH>File</TH><TH className="text-right">Entries</TH><TH className="text-right">Hours</TH><TH>Capitalisation</TH></TR></THead>
            <TBody>
              {imports.length === 0 && <TR><TD colSpan={5} className="py-6 text-center text-muted-foreground">No timesheets imported yet.</TD></TR>}
              {imports.map((i) => (
                <TR key={i.id}>
                  <TD className="whitespace-nowrap"><Link className="underline" href={`/timesheets/${i.id}?e=${entity.code}`}>{formatDate(i.date_from)} – {formatDate(i.date_to)}</Link></TD>
                  <TD className="text-sm">{i.filename}</TD>
                  <TD className="text-right">{i.row_count}</TD>
                  <TD className="text-right tabular-nums">{Number(i.total_hours).toFixed(2)}</TD>
                  <TD>{i.entry ? <Badge variant={i.entry.status === "posted" ? "green" : "amber"}>{i.entry.entry_no ?? "draft"}</Badge> : <Badge variant="grey">not booked</Badge>}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
