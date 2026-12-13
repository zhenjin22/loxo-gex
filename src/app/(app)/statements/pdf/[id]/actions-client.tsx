"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { importCardStatement, prepareCardEntries, setLineAccount } from "@/lib/actions/card-statements";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { readStatement } from "../upload-client";

export function StatementActions({
  id,
  status,
  hasEntry,
}: {
  id: string;
  status: string;
  hasEntry: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  async function run(label: string, fn: () => Promise<string>) {
    setBusy(label);
    setMsg(null);
    try {
      setMsg(await fn());
    } catch (e: any) {
      setMsg(e.message);
    }
    setBusy(null);
    router.refresh();
  }

  const reread = () =>
    run("Reading…", async () => ((await readStatement(id, setBusy)) ? "Totals agree." : "Totals still disagree — check the lines against the PDF."));

  const doImport = () =>
    run("Importing…", async () => {
      const r = await importCardStatement(id, status === "mismatch" ? reason : undefined);
      if (r.error !== undefined) throw new Error(r.error);
      return `${r.lines} lines on ${r.cards} cards imported, given to their cardholders; ${r.auto_matched} receipts matched automatically; ${r.small_declared} lines under the small-amount limit need no receipt.`;
    });

  const doEntry = () =>
    run("Preparing entries…", async () => {
      const r = await prepareCardEntries(id);
      if (r.error !== undefined) throw new Error(r.error);
      if (!r.entries.length) return "Every charge on this statement is in a posted entry.";
      const missing = r.entries.reduce((s, e) => s + e.missing_receipts, 0);
      const changed = r.entries.filter((e) => e.changed).length;
      return (
        `${r.entries.length} draft entr${r.entries.length === 1 ? "y" : "ies"} (one per month of purchase), ${changed} new or changed.` +
        (missing ? ` ${missing} charge(s) still without receipt are booked without VAT; the month close updates the drafts once receipts are in.` : "")
      );
    });

  return (
    <div className="space-y-2 rounded-lg border bg-muted/30 p-3">
      <div className="flex flex-wrap items-center gap-2">
        {(status === "uploaded" || status === "failed" || status === "mismatch") && (
          <Button variant="outline" onClick={reread} disabled={!!busy}>
            Read again
          </Button>
        )}
        {(status === "read" || status === "mismatch") && (
          <>
            {status === "mismatch" && (
              <Input
                className="max-w-sm"
                placeholder="Reason to import although totals disagree"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
            <Button onClick={doImport} disabled={!!busy || (status === "mismatch" && !reason.trim())}>
              Import lines
            </Button>
          </>
        )}
        {status === "imported" && (
          <Button onClick={doEntry} disabled={!!busy}>
            {hasEntry ? "Update journal drafts" : "Prepare journal entries"}
          </Button>
        )}
        {busy && <span className="text-sm text-muted-foreground">{busy}</span>}
      </div>
      {msg && <p className="text-sm">{msg}</p>}
      {status === "imported" && (
        <p className="text-xs text-muted-foreground">
          Cardholders see their lines under Card lines and only need to upload receipts. A changed account is remembered
          for that merchant. Each charge is booked in the month it was made: Dr expense / Dr 1171 input VAT (receipts
          only) / Dr 6940 fees, Cr 2110 card liability. Charges of an earlier month are accrued at its end on 2300 and
          taken over by the statement entry (Dr 2300 / Cr 2110). The bank's LSV debit is Dr 2110 / Cr 1020.
        </p>
      )}
    </div>
  );
}

export function AccountPicker({
  lineId,
  value,
  source,
  accounts,
  locked,
}: {
  lineId: string;
  value: string;
  source: string | null;
  accounts: { number: string; name: string }[];
  locked: boolean;
}) {
  const router = useRouter();
  const [v, setV] = useState(value);
  const [note, setNote] = useState<string | null>(null);

  async function change(n: string) {
    setV(n);
    setNote("…");
    const r = await setLineAccount(lineId, n);
    if (r.error !== undefined) {
      setNote(r.error);
      setV(value);
    } else {
      setNote(r.also_updated ? `remembered · ${r.also_updated} more` : "remembered");
      router.refresh();
    }
  }

  return (
    <div>
      <Select className="h-8 w-[210px] text-xs" value={v} disabled={locked} onChange={(e) => change(e.target.value)}>
        {!accounts.some((a) => a.number === v) && <option value={v}>{v || "—"}</option>}
        {accounts.map((a) => (
          <option key={a.number} value={a.number}>
            {a.number} {a.name}
          </option>
        ))}
      </Select>
      <div className="text-[11px] text-muted-foreground">{note ?? source}</div>
    </div>
  );
}
