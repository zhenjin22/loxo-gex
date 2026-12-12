import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import { Upload } from "lucide-react";

export default async function StatementsPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const { data: statements } = await supabase
    .from("statements")
    .select("id, period, status, source_filename, imported_at, card:cards(label, last4), lines:statement_lines(status)")
    .order("period", { ascending: false });

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold">Card statements</h1>
        <div className="flex gap-2">
          <Link href="/statements/pdf">
            <Button>
              <Upload className="h-4 w-4" /> Statement PDF
            </Button>
          </Link>
          <Link href="/statements/import">
            <Button variant="outline">Import CSV</Button>
          </Link>
        </div>
      </div>
      <Table>
        <THead>
          <TR>
            <TH>Period</TH>
            <TH>Card</TH>
            <TH className="text-right">Lines</TH>
            <TH className="text-right">Matched</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {(statements ?? []).map((s: any) => {
            const total = s.lines?.length ?? 0;
            const done = (s.lines ?? []).filter((l: any) => l.status !== "unmatched").length;
            return (
              <TR key={s.id}>
                <TD className="font-medium">
                  <Link href={`/statements/${s.id}`} className="hover:underline">
                    {s.period}
                  </Link>
                </TD>
                <TD>
                  {s.card?.label} <span className="text-muted-foreground">····{s.card?.last4}</span>
                </TD>
                <TD className="text-right tabular-nums">{total}</TD>
                <TD className="text-right tabular-nums">
                  {done}/{total}
                </TD>
                <TD>
                  {s.status === "closed" ? (
                    <Badge variant="secondary">Closed</Badge>
                  ) : (
                    <Badge variant="grey">Open</Badge>
                  )}
                </TD>
              </TR>
            );
          })}
          {(statements ?? []).length === 0 && (
            <TR>
              <TD colSpan={5} className="py-8 text-center text-muted-foreground">
                No statements imported yet.
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}
