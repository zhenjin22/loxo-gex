"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  deleteClaim,
  deleteClaimLine,
  returnToDraft,
  submitClaim,
  unlockClaim,
  updateClaim,
} from "@/lib/actions/reimbursements";
import { claimTotalChfCents, needsApproval } from "@/lib/reimbursements";
import { LineDialog, type ExistingLine } from "./line-dialog";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { ClaimStatusBadge } from "@/components/ui/badge";
import { DocLink } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";
import { formatIban } from "@/lib/iban";
import { Car, Lock, Receipt, Trash2 } from "lucide-react";

type Line = ExistingLine & {
  amount_chf_cents: number;
  amount_vat_cents: number;
  mileage_rate_cents_per_km: number | null;
  expense_type: { name: string; account_code: string } | null;
};

type Claim = {
  id: string;
  claim_number: string;
  claimant_id: string;
  title: string;
  note_date: string;
  cost_center_id: string | null;
  status: string;
  submitted_at: string | null;
  approved_at: string | null;
  paid_at: string | null;
  payment_iban: string | null;
  finance_note: string | null;
  accounting_period: string | null;
  locked: boolean;
  claimant: { full_name: string; payment_iban: string | null } | null;
  approver: { full_name: string } | null;
};

export function ClaimClient({
  claim,
  lines,
  expenseTypes,
  costCenters,
  thresholdCents,
  mileageRateCents,
  userId,
  finance,
}: {
  claim: Claim;
  lines: Line[];
  expenseTypes: { id: string; name: string; vat_default: number }[];
  costCenters: { id: string; name: string }[];
  thresholdCents: number;
  mileageRateCents: number;
  userId: string;
  finance: boolean;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(claim.title);
  const [noteDate, setNoteDate] = useState(claim.note_date);
  const [costCenterId, setCostCenterId] = useState(claim.cost_center_id ?? "");
  const [dialog, setDialog] = useState<{ kind: "expense" | "mileage"; line: Line | null } | null>(
    null
  );
  const [sendBack, setSendBack] = useState(false);
  const [sendBackNote, setSendBackNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const total = useMemo(() => claimTotalChfCents(lines), [lines]);
  const willNeedApproval = needsApproval(total, thresholdCents);
  const editable = claim.status === "draft" && !claim.locked;
  const isMine = claim.claimant_id === userId;
  const iban = claim.payment_iban ?? claim.claimant?.payment_iban ?? null;

  async function run(fn: () => Promise<{ error?: string }>) {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (res.error) setError(res.error);
    else router.refresh();
  }

  async function saveHeader() {
    await run(() =>
      updateClaim(claim.id, { title, note_date: noteDate, cost_center_id: costCenterId || null })
    );
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      {/* ---------- header ---------- */}
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Expense note</h1>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono">{claim.claim_number}</span> ·{" "}
            {claim.claimant?.full_name}
            {claim.accounting_period && ` · period ${claim.accounting_period}`}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <ClaimStatusBadge status={claim.status} needsApproval={willNeedApproval} />
          {claim.locked && (
            <span className="inline-flex items-center gap-1 text-sm text-muted-foreground">
              <Lock className="h-4 w-4" /> Locked
            </span>
          )}
        </div>
      </div>

      {claim.finance_note && claim.status === "draft" && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          Sent back by finance: “{claim.finance_note}” — fix it and submit again.
        </p>
      )}

      <Card>
        <CardContent className="grid gap-4 pt-6 sm:grid-cols-3">
          <div className="space-y-1.5 sm:col-span-1">
            <Label>Purpose of the note</Label>
            <Input
              value={title}
              disabled={!editable}
              placeholder="Paris trip, week 30"
              onChange={(e) => setTitle(e.target.value)}
              onBlur={saveHeader}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Note date</Label>
            <Input
              type="date"
              value={noteDate}
              disabled={!editable}
              onChange={(e) => setNoteDate(e.target.value)}
              onBlur={saveHeader}
            />
            <p className="text-xs text-muted-foreground">Decides the accounting period.</p>
          </div>
          <div className="space-y-1.5">
            <Label>Chargeable project</Label>
            <Select
              value={costCenterId}
              disabled={!editable}
              onChange={(e) => {
                setCostCenterId(e.target.value);
                run(() =>
                  updateClaim(claim.id, {
                    title,
                    note_date: noteDate,
                    cost_center_id: e.target.value || null,
                  })
                );
              }}
            >
              <option value="">—</option>
              {costCenters.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        </CardContent>
      </Card>

      {/* ---------- lines ---------- */}
      <Card>
        <CardContent className="space-y-3 pt-6">
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Purpose / supplier</TH>
                <TH className="hidden md:table-cell">Type</TH>
                <TH className="hidden sm:table-cell text-right">Nominal</TH>
                <TH className="hidden sm:table-cell text-right">Rate</TH>
                <TH className="text-right">Total CHF</TH>
                <TH>Receipt</TH>
                {editable && <TH className="w-8" />}
              </TR>
            </THead>
            <TBody>
              {lines.map((l) => (
                <TR key={l.id}>
                  <TD className="whitespace-nowrap">{formatDate(l.expense_date)}</TD>
                  <TD>
                    <button
                      className="text-left font-medium hover:underline disabled:cursor-default disabled:no-underline"
                      disabled={!editable}
                      onClick={() => setDialog({ kind: l.line_kind, line: l })}
                    >
                      {l.description || "(no description)"}
                    </button>
                    {l.line_kind === "mileage" && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        · {l.distance_km} km @ {formatCents(l.mileage_rate_cents_per_km)}/km
                      </span>
                    )}
                  </TD>
                  <TD className="hidden md:table-cell text-muted-foreground">
                    {l.expense_type?.name ?? "—"}
                    {Number(l.vat_rate) > 0 && ` · ${l.vat_rate}%`}
                  </TD>
                  <TD className="hidden sm:table-cell text-right tabular-nums">
                    {l.currency.trim() === "CHF"
                      ? "—"
                      : formatCents(l.amount_cents, l.currency.trim())}
                  </TD>
                  <TD className="hidden sm:table-cell text-right tabular-nums text-muted-foreground">
                    {l.currency.trim() === "CHF" ? "—" : Number(l.fx_rate)}
                  </TD>
                  <TD className="text-right tabular-nums font-medium">
                    {formatCents(l.amount_chf_cents, "CHF")}
                  </TD>
                  <TD>
                    {l.receipt_file_path ? (
                      <DocLink bucket="receipts" path={l.receipt_file_path} label="View" />
                    ) : l.line_kind === "mileage" ? (
                      <span className="text-xs text-muted-foreground">n/a</span>
                    ) : (
                      <span className="text-xs text-amber-700" title={l.no_receipt_reason ?? ""}>
                        none
                      </span>
                    )}
                  </TD>
                  {editable && (
                    <TD>
                      <button
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => {
                          if (confirm("Delete this line?"))
                            run(() => deleteClaimLine(claim.id, l.id));
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </TD>
                  )}
                </TR>
              ))}
              {lines.length === 0 && (
                <TR>
                  <TD colSpan={8} className="py-6 text-center text-muted-foreground">
                    No lines yet — add the first expense.
                  </TD>
                </TR>
              )}
            </TBody>
          </Table>

          <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-3">
            <div className="flex gap-2">
              {editable && (
                <>
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "expense", line: null })}>
                    <Receipt className="h-4 w-4" /> Add expense
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "mileage", line: null })}>
                    <Car className="h-4 w-4" /> Add mileage
                  </Button>
                </>
              )}
            </div>
            <div className="text-right">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">Total</div>
              <div className="text-xl font-semibold tabular-nums">{formatCents(total, "CHF")}</div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ---------- status / actions ---------- */}
      {error && <p className="text-sm text-destructive">{error}</p>}

      {claim.status === "draft" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border bg-muted/40 p-4">
          <p className="text-sm text-muted-foreground">
            {willNeedApproval
              ? `${formatCents(total, "CHF")} is at or above the ${formatCents(thresholdCents, "CHF")} threshold — finance must approve it before payout.`
              : `Under ${formatCents(thresholdCents, "CHF")} — goes straight to the payout queue once submitted.`}
            {!iban && " No payout IBAN on file yet — add it under My account."}
          </p>
          <div className="flex gap-2">
            {isMine && lines.length === 0 && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={() => {
                  if (confirm("Delete this empty claim?"))
                    run(async () => {
                      const res = await deleteClaim(claim.id);
                      if (!res.error) router.push("/expenses");
                      return res;
                    });
                }}
              >
                Delete
              </Button>
            )}
            <Button disabled={busy} onClick={() => run(() => submitClaim(claim.id))}>
              {busy ? "Submitting…" : "Submit claim"}
            </Button>
          </div>
        </div>
      )}

      {claim.status !== "draft" && (
        <div className="space-y-2 rounded-md border bg-muted/40 p-4 text-sm">
          <p className="text-muted-foreground">
            Submitted {formatDate(claim.submitted_at)}
            {claim.approver && ` · approved by ${claim.approver.full_name} on ${formatDate(claim.approved_at)}`}
            {claim.paid_at && ` · paid ${formatDate(claim.paid_at)}`}
            {iban && ` · to ${formatIban(iban)}`}
          </p>
          {claim.status === "submitted" && (
            <p className="text-muted-foreground">
              You can no longer edit a submitted claim. Ask finance to send it back if something
              needs fixing.
            </p>
          )}
          {finance && ["submitted", "approved"].includes(claim.status) && (
            <Button size="sm" variant="outline" disabled={busy} onClick={() => setSendBack(true)}>
              Send back for correction
            </Button>
          )}
          {finance && claim.locked && (
            <Button
              size="sm"
              variant="destructive"
              disabled={busy}
              onClick={() => {
                if (confirm("Unlock this claim? The action is audit-logged."))
                  run(() => unlockClaim(claim.id));
              }}
            >
              Unlock
            </Button>
          )}
        </div>
      )}

      {dialog && (
        <LineDialog
          claimId={claim.id}
          kind={dialog.kind}
          line={dialog.line}
          expenseTypes={expenseTypes}
          costCenters={costCenters}
          mileageRateCents={mileageRateCents}
          defaultCostCenterId={costCenterId || null}
          onClose={() => setDialog(null)}
          onDone={() => {
            setDialog(null);
            router.refresh();
          }}
        />
      )}

      {sendBack && (
        <Dialog open onClose={() => setSendBack(false)} title="Send back for correction">
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label>What needs fixing? *</Label>
              <Textarea
                rows={3}
                placeholder="Hotel receipt is unreadable — please re-upload."
                value={sendBackNote}
                onChange={(e) => setSendBackNote(e.target.value)}
              />
            </div>
            <Button
              className="w-full"
              disabled={busy || !sendBackNote.trim()}
              onClick={async () => {
                await run(() => returnToDraft(claim.id, sendBackNote));
                setSendBack(false);
              }}
            >
              Send back to {claim.claimant?.full_name}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
