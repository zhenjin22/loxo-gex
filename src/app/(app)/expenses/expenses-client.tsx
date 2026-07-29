"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { createClaim } from "@/lib/actions/reimbursements";
import { claimTotalChfCents, needsApproval } from "@/lib/reimbursements";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { ClaimStatusBadge } from "@/components/ui/badge";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { Plus, Lock } from "lucide-react";

type Claim = {
  id: string;
  claim_number: string;
  title: string;
  note_date: string;
  status: string;
  locked: boolean;
  claimant: { full_name: string } | null;
  lines: { amount_chf_cents: number }[];
};

export function ExpensesClient({
  claims,
  finance,
  thresholdCents,
}: {
  claims: Claim[];
  finance: boolean;
  thresholdCents: number;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function newClaim() {
    setBusy(true);
    const res = await createClaim({
      title: "",
      note_date: new Date().toISOString().slice(0, 10),
      cost_center_id: null,
    });
    setBusy(false);
    if (res.error) return alert(res.error);
    router.push(`/expenses/${res.id}`);
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">
            {finance ? "All expense claims" : "My expense claims"}
          </h1>
          <p className="text-sm text-muted-foreground">
            One claim = one expense note = one bank transfer. Claims of{" "}
            {formatCents(thresholdCents, "CHF")} or more need an approval before payout.
          </p>
        </div>
        <Button onClick={newClaim} disabled={busy}>
          <Plus className="h-4 w-4" /> {busy ? "Creating…" : "New claim"}
        </Button>
      </div>

      <Table>
        <THead>
          <TR>
            <TH>Reference</TH>
            <TH>Purpose</TH>
            <TH className="hidden sm:table-cell">Note date</TH>
            {finance && <TH className="hidden md:table-cell">Claimant</TH>}
            <TH className="text-right">Lines</TH>
            <TH className="text-right">Total CHF</TH>
            <TH>Status</TH>
          </TR>
        </THead>
        <TBody>
          {claims.map((c) => {
            const total = claimTotalChfCents(c.lines);
            return (
              <TR key={c.id}>
                <TD>
                  <Link href={`/expenses/${c.id}`} className="font-mono text-xs hover:underline">
                    {c.claim_number}
                  </Link>
                  {c.locked && <Lock className="ml-1 inline h-3 w-3 text-muted-foreground" />}
                </TD>
                <TD>
                  <Link href={`/expenses/${c.id}`} className="font-medium hover:underline">
                    {c.title || <span className="text-muted-foreground">(untitled)</span>}
                  </Link>
                </TD>
                <TD className="hidden sm:table-cell">{formatDate(c.note_date)}</TD>
                {finance && (
                  <TD className="hidden md:table-cell text-muted-foreground">
                    {c.claimant?.full_name}
                  </TD>
                )}
                <TD className="text-right tabular-nums">{c.lines?.length ?? 0}</TD>
                <TD className="text-right tabular-nums">{formatCents(total, "CHF")}</TD>
                <TD>
                  <ClaimStatusBadge
                    status={c.status}
                    needsApproval={needsApproval(total, thresholdCents)}
                  />
                </TD>
              </TR>
            );
          })}
          {claims.length === 0 && (
            <TR>
              <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                No expense claims yet — start your first note.
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}
