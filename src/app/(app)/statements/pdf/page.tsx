import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { UploadStatement } from "./upload-client";
import { ImportStatusBadge } from "./status-badge";

export default async function StatementPdfPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const { data: imports } = await supabase
    .from("card_statement_imports")
    .select("id, statement_date, period, source_filename, total_cents, status, uploaded_at, journal_entry:journal_entries(status, entry_no)")
    .order("statement_date", { ascending: false });

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Card statement PDFs</h1>
        <p className="text-sm text-muted-foreground">
          Upload the bank&apos;s monthly statement. The app reads every line, checks the totals, gives each line to its
          cardholder, matches the receipts already uploaded and prepares the journal entry.
        </p>
      </div>
      <UploadStatement />
      <Table>
        <THead>
          <TR>
            <TH>Statement</TH>
            <TH>File</TH>
            <TH className="text-right">New charges</TH>
            <TH>Status</TH>
            <TH>Journal</TH>
          </TR>
        </THead>
        <TBody>
          {(imports ?? []).map((i: any) => (
            <TR key={i.id}>
              <TD>
                <Link href={`/statements/pdf/${i.id}`} className="text-primary hover:underline">
                  {i.status === "uploaded" || i.status === "failed" ? formatDate(i.uploaded_at) : formatDate(i.statement_date)}
                </Link>
              </TD>
              <TD className="max-w-[280px] truncate text-muted-foreground">{i.source_filename}</TD>
              <TD className="text-right tabular-nums">{i.total_cents != null ? formatCents(i.total_cents, "CHF") : "—"}</TD>
              <TD>
                <ImportStatusBadge status={i.status} />
              </TD>
              <TD className="text-muted-foreground">
                {i.journal_entry ? (i.journal_entry.status === "posted" ? i.journal_entry.entry_no : "Draft") : "—"}
              </TD>
            </TR>
          ))}
          {(imports ?? []).length === 0 && (
            <TR>
              <TD colSpan={5} className="text-center text-muted-foreground">
                No statement uploaded yet.
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}
