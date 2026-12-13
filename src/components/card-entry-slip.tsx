"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { postCardEntry } from "@/lib/actions/card-statements";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import type { CardEntryView } from "@/lib/card-entries";

const amt = (c: number) => (c / 100).toFixed(2);

function downloadCsv(e: CardEntryView) {
  const text = e.description.replace(/;/g, ",");
  const rows = [
    ["Date", "Account", "Account name", "VAT code", "Net", "Input VAT", "Debit", "Credit", "Text"],
    ...e.slip.map((r) => [
      formatDate(e.entry_date),
      r.account_number,
      r.name,
      r.vat_code ?? "",
      r.gross_cents > 0 ? amt(r.net_cents) : "",
      r.vat_cents ? amt(r.vat_cents) : "",
      r.gross_cents > 0 ? amt(r.gross_cents) : "",
      r.gross_cents < 0 ? amt(-r.gross_cents) : "",
      text,
    ]),
  ];
  const csv = "﻿" + rows.map((r) => r.map((c) => (/[;"\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c)).join(";")).join("\r\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  a.download = `card-entry-${e.entry_date}${e.entry_no ? "-" + e.entry_no : ""}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/**
 * One card entry summed by account and VAT rate: what Marylène keys into
 * AbaNinja. Posting here records AbaNinja's document number.
 */
export function CardEntrySlip({ entry, canPost }: { entry: CardEntryView; canPost: boolean }) {
  const router = useRouter();
  const [ref, setRef] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const debits = entry.slip.filter((r) => r.gross_cents > 0);
  const credits = entry.slip.filter((r) => r.gross_cents < 0);
  const vat = entry.slip.reduce((s, r) => s + r.vat_cents, 0);

  async function post() {
    setBusy(true);
    setMsg(null);
    const r = await postCardEntry(entry.id, ref);
    setBusy(false);
    if (r.error !== undefined) setMsg(r.error);
    else router.refresh();
  }

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="font-medium">
            {formatDate(entry.entry_date)} · {entry.description}
          </div>
          <div className="text-xs text-muted-foreground">
            {debits.length + credits.length} lines to key · total {formatCents(entry.debit_cents, "CHF")}
            {vat ? ` · input VAT ${formatCents(vat, "CHF")}` : " · no input VAT"}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {entry.status === "posted" ? (
            <Badge variant="green">
              Posted {entry.entry_no}
              {entry.external_ref ? ` · AbaNinja ${entry.external_ref}` : ""}
            </Badge>
          ) : (
            <Badge variant="amber">Draft · to key in AbaNinja</Badge>
          )}
          <Button variant="outline" size="sm" onClick={() => downloadCsv(entry)}>
            CSV
          </Button>
          <Link href={`/ledger/journal/${entry.id}`} className="text-sm text-primary hover:underline">
            Detail →
          </Link>
        </div>
      </div>

      <Table>
        <THead>
          <TR>
            <TH>Account</TH>
            <TH>VAT code</TH>
            <TH className="text-right">Net</TH>
            <TH className="text-right">Input VAT</TH>
            <TH className="text-right">Debit</TH>
            <TH className="text-right">Credit</TH>
          </TR>
        </THead>
        <TBody>
          {[...debits, ...credits].map((r) => (
            <TR key={`${r.account_number}|${r.vat_code ?? ""}`}>
              <TD>
                <span className="tabular-nums">{r.account_number}</span> <span className="text-muted-foreground">{r.name}</span>
                {r.lines > 1 && <span className="text-xs text-muted-foreground"> · {r.lines} charges</span>}
              </TD>
              <TD>{r.vat_code ?? ""}</TD>
              <TD className="text-right tabular-nums">{r.gross_cents > 0 ? formatCents(r.net_cents) : ""}</TD>
              <TD className="text-right tabular-nums">{r.vat_cents ? formatCents(r.vat_cents) : ""}</TD>
              <TD className="text-right tabular-nums">{r.gross_cents > 0 ? formatCents(r.gross_cents) : ""}</TD>
              <TD className="text-right tabular-nums">{r.gross_cents < 0 ? formatCents(-r.gross_cents) : ""}</TD>
            </TR>
          ))}
          <TR>
            <TD className="font-medium">Total</TD>
            <TD />
            <TD />
            <TD className="text-right tabular-nums">{vat ? formatCents(vat) : ""}</TD>
            <TD className="text-right font-medium tabular-nums">{formatCents(entry.debit_cents)}</TD>
            <TD className="text-right font-medium tabular-nums">{formatCents(entry.credit_cents)}</TD>
          </TR>
        </TBody>
      </Table>

      {entry.status === "draft" && canPost && (
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="max-w-[220px]"
            placeholder="AbaNinja document no."
            value={ref}
            onChange={(e) => setRef(e.target.value)}
          />
          <Button size="sm" onClick={post} disabled={busy || !ref.trim()}>
            {busy ? "Posting…" : "Keyed in AbaNinja: post"}
          </Button>
          <span className="text-xs text-muted-foreground">
            Debit is the gross per account. Where AbaNinja works the VAT out of the gross it can differ by a few centimes:
            the Input VAT here is the sum of the receipts and is the figure to keep.
          </span>
        </div>
      )}
      {msg && <p className="text-sm text-destructive">{msg}</p>}
    </div>
  );
}
