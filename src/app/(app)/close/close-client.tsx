"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { closeMonth, reopenMonth } from "@/lib/actions/close";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { CopyButton } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { CardEntrySlip } from "@/components/card-entry-slip";
import type { CardEntryView } from "@/lib/card-entries";

type Line = {
  id: string;
  status: string;
  amount_cents: number;
  description: string;
  txn_date: string;
  locked: boolean;
  spender: { id: string; full_name: string } | null;
};

type CloseRow = {
  period: string;
  closed_at: string;
  unmatched_lines: number;
  override_reason: string | null;
  card_entries: string[];
  closer: { full_name: string } | null;
} | null;

type Purchase = {
  id: string;
  vendor_name: string;
  amount_gross_cents: number;
  currency: string;
  status: string;
  locked: boolean;
};

type Claim = {
  id: string;
  claim_number: string;
  title: string;
  status: string;
  locked: boolean;
  claimant: { full_name: string } | null;
  lines: { amount_chf_cents: number }[];
};

type StrayReceipt = {
  id: string;
  original_filename: string;
  status: string;
  extracted: any;
};

export function CloseClient({
  period,
  lines,
  cardApplies,
  coveredBy,
  entries,
  closeRow,
  purchases,
  claims,
  strayReceipts,
}: {
  period: string;
  lines: Line[];
  cardApplies: boolean;
  coveredBy: string | null;
  entries: CardEntryView[];
  closeRow: CloseRow;
  purchases: Purchase[];
  claims: Claim[];
  strayReceipts: StrayReceipt[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");

  const allLines = lines;
  const unmatched = allLines.filter((l) => l.status === "unmatched");
  const openPurchases = purchases.filter((p) => p.status === "open");
  const unpaidClaims = claims.filter((c) => c.status !== "paid" && c.status !== "closed");
  const allClosed = !!closeRow;
  const drafts = entries.filter((e) => e.status === "draft");
  const posted = entries.filter((e) => e.status === "posted");

  // completion per spender across the period + stragglers
  const bySpender = useMemo(() => {
    const map = new Map<string, { name: string; total: number; done: number }>();
    for (const l of allLines) {
      const key = l.spender?.id ?? "unclaimed";
      const name = l.spender?.full_name ?? "Unclaimed";
      const e = map.get(key) ?? { name, total: 0, done: 0 };
      e.total++;
      if (l.status !== "unmatched") e.done++;
      map.set(key, e);
    }
    return [...map.values()].sort((a, b) => a.done / a.total - b.done / b.total);
  }, [allLines]);

  const nudgeList = bySpender
    .filter((s) => s.done < s.total)
    .map((s) => `${s.name}: ${s.total - s.done} line(s) missing`)
    .join("\n");

  async function doClose() {
    setBusy(true);
    setError(null);
    const res = await closeMonth(period, reason.trim() || undefined);
    setBusy(false);
    if (res.error) setError(res.error);
    router.refresh();
  }

  const step = (ok: boolean, text: React.ReactNode) => (
    <li className="flex gap-2 text-sm">
      <span className={ok ? "text-green-600" : "text-amber-600"}>{ok ? "✓" : "○"}</span>
      <span>{text}</span>
    </li>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Month close</h1>
          <p className="text-sm text-muted-foreground">
            Card charges count in the month they were made. Closing brings the month&apos;s card entries up to date with
            the receipts, needs them posted (keyed in AbaNinja), then locks the charges, purchases and expense claims.
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>Period</Label>
          <Input
            type="month"
            value={period}
            onChange={(e) => router.push(`/close?period=${e.target.value}`)}
          />
        </div>
      </div>

      {cardApplies && (
        <Card>
          <CardHeader>
            <CardTitle>Card: {period}</CardTitle>
            <CardDescription>
              {allClosed
                ? `Closed ${formatDate(closeRow!.closed_at)} by ${closeRow!.closer?.full_name ?? "?"}` +
                  (closeRow!.card_entries.length ? ` · entries ${closeRow!.card_entries.join(", ")}` : "") +
                  (closeRow!.override_reason ? ` · ${closeRow!.unmatched_lines} without receipt: ${closeRow!.override_reason}` : "")
                : "What the close needs, in order"}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <ul className="space-y-1">
              {step(
                !!coveredBy,
                coveredBy
                  ? `Statement of ${formatDate(coveredBy)} imported: it carries the charges up to the last day of the month.`
                  : "Waiting for next month's card statement: it carries the charges of the last days of this month."
              )}
              {step(unmatched.length === 0, unmatched.length ? `${unmatched.length} charge(s) without receipt (list below).` : "Every charge has a receipt or a reason.")}
              {step(
                entries.length > 0 && drafts.length === 0,
                entries.length === 0
                  ? "Entries: prepared by the close."
                  : drafts.length
                    ? `${drafts.length} entr${drafts.length === 1 ? "y" : "ies"} to key into AbaNinja and post (Marylène).`
                    : `${posted.length} entr${posted.length === 1 ? "y" : "ies"} posted.`
              )}
            </ul>
            {entries.map((e) => (
              <CardEntrySlip key={e.id} entry={e} canPost={!allClosed} />
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Completion by person</CardTitle>
            <CardDescription>
              {allLines.length - unmatched.length}/{allLines.length} card charges of {period} reconciled
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {bySpender.length === 0 && (
              <p className="text-sm text-muted-foreground">No card charges for {period}.</p>
            )}
            {bySpender.map((s) => {
              const pct = Math.round((s.done / s.total) * 100);
              return (
                <div key={s.name} className="space-y-1">
                  <div className="flex justify-between text-sm">
                    <span>{s.name}</span>
                    <span className="tabular-nums text-muted-foreground">
                      {s.done}/{s.total} · {pct}%
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-muted">
                    <div
                      className={pct === 100 ? "h-2 rounded-full bg-green-500" : "h-2 rounded-full bg-amber-500"}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
            {nudgeList && (
              <div className="pt-2">
                <CopyButton value={nudgeList} label="Copy nudge list" />
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Stragglers</CardTitle>
            <CardDescription>{unmatched.length} unmatched line(s)</CardDescription>
          </CardHeader>
          <CardContent className="max-h-72 space-y-1.5 overflow-y-auto">
            {unmatched.map((l) => (
              <div key={l.id} className="flex justify-between gap-2 text-sm">
                <span className="min-w-0 truncate">
                  {formatDate(l.txn_date)} · {l.description}
                  <span className="text-muted-foreground"> — {l.spender?.full_name ?? "unclaimed"}</span>
                </span>
                <span className="tabular-nums">{formatCents(l.amount_cents)}</span>
              </div>
            ))}
            {unmatched.length === 0 && allLines.length > 0 && (
              <p className="text-sm text-green-700">All charges reconciled.</p>
            )}
            {openPurchases.length > 0 && (
              <p className="pt-2 text-sm text-amber-700">
                Note: {openPurchases.length} purchase(s) of {period} are still unpaid; they will be
                locked but stay “open” until paid after unlock.
              </p>
            )}
            {strayReceipts.length > 0 && (
              <p className="pt-2 text-sm text-amber-700">
                {strayReceipts.length} uploaded receipt(s) never found a card line — see the
                Receipts inbox. Closing does not resolve them.
              </p>
            )}
            {unpaidClaims.length > 0 && (
              <p className="pt-2 text-sm text-amber-700">
                Note: {unpaidClaims.length} expense claim(s) of {period} are not yet paid; they will
                be locked and stamped, and flip to “closed” automatically when finance marks them
                paid.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <div className="flex flex-wrap gap-2">
        {allClosed ? (
          <>
            <Badge variant="secondary" className="self-center">
              {period} is closed
            </Badge>
            <Button
              variant="destructive"
              disabled={busy}
              onClick={async () => {
                const why = prompt(`Reopen ${period}? Charges, purchases and claims are unlocked; posted entries stay posted. Reason:`);
                if (!why?.trim()) return;
                setBusy(true);
                const res = await reopenMonth(period, why);
                setBusy(false);
                if (res.error) setError(res.error);
                else router.refresh();
              }}
            >
              Reopen month
            </Button>
          </>
        ) : (
          <>
            {unmatched.length > 0 && (
              <Input
                className="max-w-md"
                placeholder={`Reason to close with ${unmatched.length} charge(s) without receipt`}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            )}
            <Button disabled={busy} onClick={doClose}>
              {busy ? "Working…" : drafts.length || entries.length === 0 ? `Prepare entries and close ${period}` : `Close ${period}`}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
