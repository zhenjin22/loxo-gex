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

type Stmt = {
  id: string;
  status: string;
  card: { label: string; last4: string } | null;
  lines: {
    id: string;
    status: string;
    amount_cents: number;
    description: string;
    txn_date: string;
    spender: { id: string; full_name: string } | null;
  }[];
};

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
  statements,
  purchases,
  claims,
  strayReceipts,
}: {
  period: string;
  statements: Stmt[];
  purchases: Purchase[];
  claims: Claim[];
  strayReceipts: StrayReceipt[];
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const allLines = statements.flatMap((s) => s.lines);
  const unmatched = allLines.filter((l) => l.status === "unmatched");
  const openPurchases = purchases.filter((p) => p.status === "open");
  const unpaidClaims = claims.filter((c) => c.status !== "paid" && c.status !== "closed");
  const allClosed = statements.length > 0 && statements.every((s) => s.status === "closed");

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

  async function doClose(override: boolean) {
    if (
      override &&
      !confirm(`Close ${period} with ${unmatched.length} unmatched line(s)? They will be locked as-is.`)
    )
      return;
    setBusy(true);
    setError(null);
    const res = await closeMonth(period, override);
    setBusy(false);
    if (res.error) setError(res.error);
    else router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Month close</h1>
          <p className="text-sm text-muted-foreground">
            Locks all card lines and purchases of the period and stamps the accounting period.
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

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Completion by person</CardTitle>
            <CardDescription>
              {allLines.length - unmatched.length}/{allLines.length} lines reconciled ·{" "}
              {statements.length} statement(s)
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {bySpender.length === 0 && (
              <p className="text-sm text-muted-foreground">No statements imported for {period}.</p>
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
              <p className="text-sm text-green-700">All lines reconciled — ready to close.</p>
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
                if (!confirm(`Reopen ${period}? Unlocks all rows (audit-logged).`)) return;
                setBusy(true);
                const res = await reopenMonth(period);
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
            <Button disabled={busy || unmatched.length > 0} onClick={() => doClose(false)}>
              {busy ? "Closing…" : `Close ${period}`}
            </Button>
            {unmatched.length > 0 && (
              <Button variant="destructive" disabled={busy} onClick={() => doClose(true)}>
                Close anyway ({unmatched.length} unmatched)
              </Button>
            )}
          </>
        )}
      </div>
    </div>
  );
}
