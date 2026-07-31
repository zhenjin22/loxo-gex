"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Papa from "papaparse";
import { importStatement, getSavedMapping, type ParsedLine } from "@/lib/actions/statements";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { currentPeriod } from "@/lib/utils";

type Mapping = {
  date: string;
  description: string;
  amount: string;
  currency: string; // column name or "" = fixed CHF
  debit_negative: boolean; // true: spend appears as negative in the CSV
};

const EMPTY: Mapping = { date: "", description: "", amount: "", currency: "", debit_negative: true };

function parseCsvDate(v: string): string | null {
  const s = v.trim();
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/); // ISO
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})/); // Swiss 31.12.2025
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/); // dd/mm/yyyy
  if (m) return `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return null;
}

export function ImportClient({ cards }: { cards: { id: string; label: string; last4: string }[] }) {
  const router = useRouter();
  const [cardId, setCardId] = useState("");
  const [period, setPeriod] = useState(currentPeriod());
  const [fileName, setFileName] = useState("");
  const [headers, setHeaders] = useState<string[]>([]);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Mapping>(EMPTY);
  const [skipDuplicates, setSkipDuplicates] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<string | null>(null);

  async function onCardChange(id: string) {
    setCardId(id);
    if (!id) return;
    // one-click next month: reuse the card's saved mapping
    const saved = (await getSavedMapping(id)) as Mapping | null;
    if (saved && typeof saved === "object" && "amount" in saved) setMapping({ ...EMPTY, ...saved });
  }

  function onFile(f: File | null) {
    if (!f) return;
    setFileName(f.name);
    setError(null);
    Papa.parse<Record<string, string>>(f, {
      header: true,
      skipEmptyLines: true,
      complete: (res) => {
        const hdrs = res.meta.fields ?? [];
        setHeaders(hdrs);
        setRows(res.data);
        // best-effort auto-map by common header names
        setMapping((m) => ({
          ...m,
          date: m.date && hdrs.includes(m.date) ? m.date : hdrs.find((h) => /date|datum/i.test(h)) ?? "",
          description:
            m.description && hdrs.includes(m.description)
              ? m.description
              : hdrs.find((h) => /desc|text|booking|merchant|detail/i.test(h)) ?? "",
          amount:
            m.amount && hdrs.includes(m.amount)
              ? m.amount
              : hdrs.find((h) => /amount|betrag|montant/i.test(h)) ?? "",
          currency:
            m.currency && hdrs.includes(m.currency)
              ? m.currency
              : hdrs.find((h) => /curr|währung|devise/i.test(h)) ?? "",
        }));
      },
      error: (err) => setError(`CSV parse error: ${err.message}`),
    });
  }

  const parsed: { lines: ParsedLine[]; errors: number } = useMemo(() => {
    if (!mapping.date || !mapping.amount) return { lines: [], errors: 0 };
    let errors = 0;
    const lines: ParsedLine[] = [];
    for (const r of rows) {
      const date = parseCsvDate(r[mapping.date] ?? "");
      const cents = parseAmountToCents((r[mapping.amount] ?? "").replace(/[^0-9.,'-]/g, ""));
      if (!date || cents == null) {
        errors++;
        continue;
      }
      // normalize: spend is stored positive
      const amount = mapping.debit_negative ? -cents : cents;
      lines.push({
        txn_date: date,
        description: (mapping.description ? r[mapping.description] : "") ?? "",
        amount_cents: amount,
        currency: (mapping.currency ? r[mapping.currency] : "CHF")?.trim().toUpperCase() || "CHF",
        raw: r,
      });
    }
    return { lines, errors };
  }, [rows, mapping]);

  async function onImport() {
    if (!cardId) return setError("Select a card");
    if (parsed.lines.length === 0) return setError("Nothing to import — check the column mapping");
    setBusy(true);
    setError(null);
    const res = await importStatement({
      card_id: cardId,
      period,
      source_filename: fileName,
      column_mapping: mapping,
      lines: parsed.lines,
      skip_duplicates: skipDuplicates,
    });
    setBusy(false);
    if (res.error) return setError(res.error);
    setResult(
      `Imported ${res.imported} line(s)` +
        (res.duplicates
          ? ` · ${res.duplicates} duplicate(s) ${skipDuplicates ? "skipped" : "imported anyway"}`
          : "") +
        (res.auto_matched
          ? ` · ${res.auto_matched} waiting receipt(s) matched automatically`
          : "")
    );
    setTimeout(() => router.push(`/statements/${res.statement_id}`), 900);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <h1 className="text-2xl font-semibold">Import statement</h1>

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Card</Label>
            <Select value={cardId} onChange={(e) => onCardChange(e.target.value)}>
              <option value="">Select…</option>
              {cards.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label} ····{c.last4}
                </option>
              ))}
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label>Period</Label>
            <Input type="month" value={period} onChange={(e) => setPeriod(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Bank CSV</Label>
            <Input type="file" accept=".csv,text/csv" onChange={(e) => onFile(e.target.files?.[0] ?? null)} />
          </div>
        </CardContent>
      </Card>

      {headers.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>Column mapping</CardTitle>
            <CardDescription>
              Saved per card — next month this is one click. Preview shows the first 5 rows.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              {(["date", "description", "amount", "currency"] as const).map((field) => (
                <div key={field} className="space-y-1.5">
                  <Label className="capitalize">
                    {field}
                    {field === "currency" && " (optional)"}
                  </Label>
                  <Select
                    value={mapping[field]}
                    onChange={(e) => setMapping({ ...mapping, [field]: e.target.value })}
                  >
                    <option value="">{field === "currency" ? "Fixed: CHF" : "—"}</option>
                    {headers.map((h) => (
                      <option key={h} value={h}>
                        {h}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap gap-6 text-sm">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={mapping.debit_negative}
                  onChange={(e) => setMapping({ ...mapping, debit_negative: e.target.checked })}
                />
                Debits are negative in this CSV (sign toggle)
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={skipDuplicates}
                  onChange={(e) => setSkipDuplicates(e.target.checked)}
                />
                Skip duplicates (same date + amount + description)
              </label>
            </div>

            <Table>
              <THead>
                <TR>
                  <TH>Date</TH>
                  <TH>Description</TH>
                  <TH className="text-right">Amount (normalized)</TH>
                  <TH>Currency</TH>
                </TR>
              </THead>
              <TBody>
                {parsed.lines.slice(0, 5).map((l, i) => (
                  <TR key={i}>
                    <TD>{l.txn_date}</TD>
                    <TD className="max-w-[280px] truncate">{l.description}</TD>
                    <TD className="text-right tabular-nums">{formatCents(l.amount_cents)}</TD>
                    <TD>{l.currency}</TD>
                  </TR>
                ))}
              </TBody>
            </Table>
            <p className="text-sm text-muted-foreground">
              {parsed.lines.length} parseable line(s)
              {parsed.errors > 0 && `, ${parsed.errors} row(s) skipped (bad date/amount)`}
            </p>

            {error && <p className="text-sm text-destructive">{error}</p>}
            {result && <p className="text-sm text-green-700">{result}</p>}
            <Button onClick={onImport} disabled={busy || !!result}>
              {busy ? "Importing…" : `Import ${parsed.lines.length} lines`}
            </Button>
          </CardContent>
        </Card>
      )}
      {headers.length === 0 && error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
