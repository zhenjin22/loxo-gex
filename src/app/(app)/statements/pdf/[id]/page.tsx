import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { LineStatusBadge } from "@/components/ui/badge";
import { DocLink } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { cents, type Check, type ReadStatement } from "@/lib/card-statement";
import { ImportStatusBadge } from "../status-badge";
import { StatementActions, AccountPicker } from "./actions-client";
import { loadCardEntries } from "@/lib/card-entries";
import { CardEntrySlip } from "@/components/card-entry-slip";

// server actions on this page can read receipts again (VAT tables): allow the time
export const maxDuration = 300;

export default async function StatementPdfDetail({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if (!isFinance(profile as Profile)) redirect("/");

  const { data: imp } = await supabase
    .from("card_statement_imports")
    .select("*")
    .eq("id", params.id)
    .maybeSingle();
  if (!imp) notFound();

  const read = imp.extracted as ReadStatement | null;
  const checks = (imp.checks ?? []) as Check[];
  const imported = imp.status === "imported";

  const { data: accounts } = await supabase
    .from("accounts")
    .select("number, name")
    .eq("entity_id", imp.entity_id)
    .eq("active", true)
    .gte("number", "4000")
    .order("number");

  const { data: lines } = imported
    ? await supabase
        .from("statement_lines")
        .select(
          "id, txn_date, description, merchant_category, orig_currency, orig_amount_cents, fee_cents, amount_cents, account_number, account_source, status, receipt_file_path, justification, locked, journal_entry:journal_entries(status), statement:statements!inner(import_id, card:cards(last4, label)), spender:profiles!statement_lines_spender_id_fkey(full_name)"
        )
        .eq("statement.import_id", imp.id)
        .order("txn_date")
    : { data: null };

  const byCard = new Map<string, any[]>();
  for (const l of lines ?? []) {
    const k = (l as any).statement?.card?.label ?? "Card";
    byCard.set(k, [...(byCard.get(k) ?? []), l]);
  }
  const entries = imported ? await loadCardEntries(supabase, { importId: imp.id }) : [];
  const resolved = (lines ?? []).filter((l: any) => l.status !== "unmatched").length;
  const signedUrl = (await supabase.storage.from("statements").createSignedUrl(imp.file_path, 600)).data?.signedUrl;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">
            Card statement {read ? formatDate(imp.statement_date) : ""}
          </h1>
          <p className="text-sm text-muted-foreground">
            {imp.source_filename}
            {imp.card_account ? ` · account ${imp.card_account}` : ""}
            {signedUrl && (
              <>
                {" · "}
                <a href={signedUrl} target="_blank" className="text-primary hover:underline">
                  open PDF
                </a>
              </>
            )}
            {imported && ` · ${resolved}/${lines?.length ?? 0} lines with receipt or justification`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ImportStatusBadge status={imp.status} />
        </div>
      </div>

      <StatementActions
        id={imp.id}
        status={imp.status}
        hasEntry={entries.length > 0}
      />

      {entries.length > 0 && (
        <div className="space-y-3">
          <h2 className="text-lg font-semibold">Journal entries · one per month of purchase</h2>
          {entries.map((e) => (
            <CardEntrySlip key={e.id} entry={e} canPost />
          ))}
        </div>
      )}

      {checks.length > 0 && (
        <div className="rounded-lg border">
          <Table>
            <THead>
              <TR>
                <TH>Check</TH>
                <TH className="text-right">Printed</TH>
                <TH className="text-right">Sum of lines read</TH>
                <TH />
              </TR>
            </THead>
            <TBody>
              {checks.map((c) => (
                <TR key={c.label}>
                  <TD>{c.label}</TD>
                  <TD className="text-right tabular-nums">{formatCents(c.expected_cents, "CHF")}</TD>
                  <TD className="text-right tabular-nums">{formatCents(c.read_cents, "CHF")}</TD>
                  <TD className={c.ok ? "text-green-700" : "font-medium text-destructive"}>{c.ok ? "✓" : "differs"}</TD>
                </TR>
              ))}
            </TBody>
          </Table>
        </div>
      )}
      {imp.error && <pre className="whitespace-pre-wrap rounded-md bg-amber-50 p-3 text-xs text-amber-900">{imp.error}</pre>}

      {imported
        ? [...byCard.entries()].map(([card, ls]) => (
            <section key={card} className="space-y-2">
              <h2 className="font-semibold">
                {card} · {formatCents(ls.reduce((t: number, l: any) => t + l.amount_cents, 0), "CHF")}
              </h2>
              <Table>
                <THead>
                  <TR>
                    <TH>Date</TH>
                    <TH>Merchant</TH>
                    <TH className="text-right">Original</TH>
                    <TH className="text-right">CHF</TH>
                    <TH>Account</TH>
                    <TH>Receipt</TH>
                  </TR>
                </THead>
                <TBody>
                  {ls.map((l: any) => (
                    <TR key={l.id}>
                      <TD className="whitespace-nowrap">{formatDate(l.txn_date)}</TD>
                      <TD className="max-w-[320px]">
                        <div className="truncate">{l.description}</div>
                        <div className="truncate text-xs text-muted-foreground">{l.merchant_category}</div>
                      </TD>
                      <TD className="text-right tabular-nums text-muted-foreground">
                        {l.orig_currency ? formatCents(l.orig_amount_cents, l.orig_currency) : ""}
                      </TD>
                      <TD className="text-right tabular-nums">
                        {formatCents(l.amount_cents, "CHF")}
                        {l.fee_cents ? <div className="text-xs text-muted-foreground">incl. fee {formatCents(l.fee_cents, "CHF")}</div> : null}
                      </TD>
                      <TD>
                        <AccountPicker
                          lineId={l.id}
                          value={l.account_number ?? ""}
                          source={l.account_source}
                          accounts={accounts ?? []}
                          locked={l.locked || (l.journal_entry?.status ?? "draft") !== "draft"}
                        />
                      </TD>
                      <TD>
                        <div className="flex items-center gap-2">
                          <LineStatusBadge status={l.status} />
                          {l.receipt_file_path && <DocLink bucket="receipts" path={l.receipt_file_path} label="View" />}
                        </div>
                        {l.status === "no_receipt" && l.justification && (
                          <div className="max-w-[220px] truncate text-xs text-muted-foreground">{l.justification}</div>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </section>
          ))
        : read?.cards.map((c) => (
            <section key={c.last4} className="space-y-2">
              <h2 className="font-semibold">
                Card {c.last4} · {c.holder_name} · {formatCents(cents(c.card_total), "CHF")} · {c.lines.length} lines
              </h2>
              <Table>
                <THead>
                  <TR>
                    <TH>Date</TH>
                    <TH>Merchant</TH>
                    <TH className="text-right">Original</TH>
                    <TH className="text-right">Fee</TH>
                    <TH className="text-right">CHF</TH>
                  </TR>
                </THead>
                <TBody>
                  {c.lines.map((l, i) => (
                    <TR key={i}>
                      <TD className="whitespace-nowrap">{formatDate(l.txn_date)}</TD>
                      <TD className="max-w-[360px]">
                        <div className="truncate">{l.merchant}</div>
                        <div className="truncate text-xs text-muted-foreground">{l.category}</div>
                      </TD>
                      <TD className="text-right tabular-nums text-muted-foreground">
                        {l.orig_currency ? `${l.orig_currency} ${l.orig_amount?.toFixed(2)}` : ""}
                      </TD>
                      <TD className="text-right tabular-nums text-muted-foreground">{l.fee ? l.fee.toFixed(2) : ""}</TD>
                      <TD className="text-right tabular-nums">{formatCents(cents(l.amount), "CHF")}</TD>
                    </TR>
                  ))}
                </TBody>
              </Table>
            </section>
          ))}
    </div>
  );
}
