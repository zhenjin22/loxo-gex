"use client";

import { isErr } from "@/lib/result";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { closeLedgerPeriod, reopenLedgerPeriod, verifyChain } from "@/lib/actions/ledger";
import type { Entity } from "@/lib/ledger";
import { formatDate } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";

type Row = { period: string; status: "open" | "closed"; closedAt: string | null; closedBy: string | null; note: string | null; drafts: number; posted: number };

export function PeriodsClient({ entity, year, rows, canWrite, isAdmin }: { entity: Entity; year: number; rows: Row[]; canWrite: boolean; isAdmin: boolean }) {
  const router = useRouter();
  const [msg, setMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  async function act(key: string, fn: () => Promise<{ error?: string }>, ok: string) {
    setBusy(key);
    const res = await fn();
    setBusy(null);
    setMsg(res.error ? { kind: "err", text: res.error } : { kind: "ok", text: ok });
    if (!res.error) router.refresh();
  }

  async function verify() {
    setBusy("verify");
    const res = await verifyChain(entity.id);
    setBusy(null);
    if (isErr(res)) return setMsg({ kind: "err", text: res.error });
    setMsg(res.problems.length === 0
      ? { kind: "ok", text: "Every posted entry still matches its fingerprint — the ledger has not been altered." }
      : { kind: "err", text: `${res.problems.length} problem(s): ` + res.problems.map((p) => `${p.entry_no} ${p.problem}`).join("; ") });
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <h1 className="text-2xl font-semibold">Periods — {entity.name}</h1>
          <Link className="text-sm text-muted-foreground hover:underline" href={`?e=${entity.code}&y=${year - 1}`}>← {year - 1}</Link>
          <Link className="text-sm text-muted-foreground hover:underline" href={`?e=${entity.code}&y=${year + 1}`}>{year + 1} →</Link>
        </div>
        <Button variant="outline" disabled={busy === "verify"} onClick={verify}>Verify ledger integrity</Button>
      </div>
      {msg && <p className={"text-sm " + (msg.kind === "ok" ? "text-green-700" : "text-destructive")}>{msg.text}</p>}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">{year}</CardTitle>
          <CardDescription>A closed period refuses new postings. Only an admin can reopen one, with a reason that stays in the audit log.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <THead><TR><TH>Period</TH><TH>Entries</TH><TH>Drafts</TH><TH>Status</TH><TH>Closed</TH><TH /></TR></THead>
            <TBody>
              {rows.map((r) => (
                <TR key={r.period}>
                  <TD className="font-mono">{r.period}</TD>
                  <TD>{r.posted}</TD>
                  <TD>{r.drafts ? <Badge variant="amber">{r.drafts}</Badge> : "—"}</TD>
                  <TD><Badge variant={r.status === "closed" ? "grey" : "green"}>{r.status}</Badge></TD>
                  <TD className="text-xs text-muted-foreground">{r.closedAt ? `${formatDate(r.closedAt)} · ${r.closedBy ?? ""}` : ""}{r.note ? ` · ${r.note}` : ""}</TD>
                  <TD className="text-right">
                    {canWrite && r.status === "open" && (
                      <Button size="sm" variant="outline" disabled={busy === r.period || r.drafts > 0}
                        title={r.drafts ? "Post or delete the drafts first" : ""}
                        onClick={() => act(r.period, () => closeLedgerPeriod(entity.id, r.period, ""), `${r.period} closed`)}>
                        Close
                      </Button>
                    )}
                    {isAdmin && r.status === "closed" && (
                      <Button size="sm" variant="ghost" disabled={busy === r.period}
                        onClick={() => {
                          const reason = window.prompt(`Why reopen ${r.period}?`);
                          if (reason) act(r.period, () => reopenLedgerPeriod(entity.id, r.period, reason), `${r.period} reopened`);
                        }}>
                        Reopen…
                      </Button>
                    )}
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
