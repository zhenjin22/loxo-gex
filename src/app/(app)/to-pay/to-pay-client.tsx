"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { markPurchasesPaid } from "@/lib/actions/purchases";
import { approveClaim, markClaimsPaid } from "@/lib/actions/reimbursements";
import { claimTotalChfCents, isPayable, needsApproval, type ClaimStatus } from "@/lib/reimbursements";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DocLink, CopyButton } from "@/components/doc-link";
import { ClaimStatusBadge } from "@/components/ui/badge";
import { centsToInput, formatCents } from "@/lib/money";
import { formatDate, cn } from "@/lib/utils";
import { formatIban } from "@/lib/iban";
import { ChevronDown, ChevronRight, Download } from "lucide-react";

type Row = {
  id: string;
  vendor_name: string;
  invoice_number: string | null;
  invoice_date: string;
  due_date: string | null;
  currency: string;
  amount_gross_cents: number;
  payment_iban: string | null;
  payment_qr_reference: string | null;
  invoice_file_path: string | null;
  creator: { full_name: string } | null;
};

type ClaimLine = {
  id: string;
  expense_date: string;
  description: string;
  line_kind: "expense" | "mileage";
  distance_km: number | null;
  currency: string;
  amount_cents: number;
  fx_rate: number;
  amount_chf_cents: number;
  receipt_file_path: string | null;
};

type Claim = {
  id: string;
  claim_number: string;
  title: string;
  note_date: string;
  status: ClaimStatus;
  submitted_at: string | null;
  cost_center: { code: string } | null;
  claimant: { id: string; full_name: string; payment_iban: string | null } | null;
  lines: ClaimLine[];
};

export function ToPayClient({
  purchases,
  claims,
  thresholdCents,
  userId,
}: {
  purchases: Row[];
  claims: Claim[];
  thresholdCents: number;
  userId: string;
}) {
  const [tab, setTab] = useState<"invoices" | "expenses">("invoices");
  const payableClaims = claims.filter((c) =>
    isPayable(c.status, claimTotalChfCents(c.lines), thresholdCents)
  );

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">To pay</h1>
        <p className="text-sm text-muted-foreground">
          Everything waiting for a bank transfer — supplier invoices and employee expense claims.
        </p>
      </div>

      <div className="flex w-fit gap-1 rounded-md bg-muted p-1 text-sm">
        {(
          [
            ["invoices", `Supplier invoices (${purchases.length})`],
            ["expenses", `Employee expenses (${payableClaims.length}/${claims.length})`],
          ] as [typeof tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              "rounded px-3 py-1.5",
              tab === key ? "bg-background font-medium shadow-sm" : "text-muted-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "invoices" ? (
        <InvoicesTab purchases={purchases} />
      ) : (
        <ExpensesTab claims={claims} thresholdCents={thresholdCents} userId={userId} />
      )}
    </div>
  );
}

/* ---------------- supplier invoices ---------------- */

function InvoicesTab({ purchases }: { purchases: Row[] }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  async function pay(ids: string[]) {
    setBusy(true);
    const res = await markPurchasesPaid(ids);
    setBusy(false);
    if (res.error) alert(res.error);
    else {
      setSelected(new Set());
      router.refresh();
    }
  }

  const total = purchases.reduce((s, p) => s + p.amount_gross_cents, 0);

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {purchases.length} open invoice(s) · {formatCents(total, "CHF")} total
        </p>
        {selected.size > 0 && (
          <Button disabled={busy} onClick={() => pay([...selected])}>
            Mark {selected.size} as paid
          </Button>
        )}
      </div>

      <Table>
        <THead>
          <TR>
            <TH className="w-8">
              <input
                type="checkbox"
                checked={selected.size === purchases.length && purchases.length > 0}
                onChange={(e) =>
                  setSelected(e.target.checked ? new Set(purchases.map((p) => p.id)) : new Set())
                }
              />
            </TH>
            <TH className="w-6" />
            <TH>Vendor</TH>
            <TH>Due</TH>
            <TH className="text-right">Gross</TH>
            <TH className="hidden sm:table-cell">By</TH>
            <TH className="text-right">Action</TH>
          </TR>
        </THead>
        <TBody>
          {purchases.map((p) => {
            const overdue = p.due_date && p.due_date < today;
            const isOpen = expanded === p.id;
            return (
              <Fragment key={p.id}>
                <TR className={cn(overdue && "bg-red-50 hover:bg-red-100/70")}>
                  <TD>
                    <input type="checkbox" checked={selected.has(p.id)} onChange={() => toggle(p.id)} />
                  </TD>
                  <TD>
                    <button onClick={() => setExpanded(isOpen ? null : p.id)}>
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </TD>
                  <TD>
                    <span className="font-medium">{p.vendor_name}</span>
                    {p.invoice_number && (
                      <span className="ml-1 text-xs text-muted-foreground">#{p.invoice_number}</span>
                    )}
                  </TD>
                  <TD className={cn(overdue && "font-medium text-red-700")}>{formatDate(p.due_date)}</TD>
                  <TD className="text-right tabular-nums">
                    {formatCents(p.amount_gross_cents, p.currency)}
                  </TD>
                  <TD className="hidden sm:table-cell text-muted-foreground">{p.creator?.full_name}</TD>
                  <TD className="text-right">
                    <Button size="sm" variant="outline" disabled={busy} onClick={() => pay([p.id])}>
                      Mark paid
                    </Button>
                  </TD>
                </TR>
                {isOpen && (
                  <TR className="bg-muted/30 hover:bg-muted/30">
                    <TD colSpan={7}>
                      <div className="flex flex-wrap items-center gap-3 p-2">
                        {p.invoice_file_path ? (
                          <DocLink bucket="invoices" path={p.invoice_file_path} label="View invoice" />
                        ) : (
                          <span className="text-sm text-amber-700">No invoice file attached</span>
                        )}
                        {p.payment_iban && (
                          <span className="flex items-center gap-1 text-sm">
                            IBAN <CopyButton value={p.payment_iban} label={formatIban(p.payment_iban)} />
                          </span>
                        )}
                        {p.payment_qr_reference && (
                          <span className="flex items-center gap-1 text-sm">
                            QR ref <CopyButton value={p.payment_qr_reference} />
                          </span>
                        )}
                        {!p.payment_iban && !p.payment_qr_reference && (
                          <span className="text-sm text-muted-foreground">
                            No payment details captured
                          </span>
                        )}
                        <span className="text-sm text-muted-foreground">
                          Invoice date {formatDate(p.invoice_date)}
                        </span>
                      </div>
                    </TD>
                  </TR>
                )}
              </Fragment>
            );
          })}
          {purchases.length === 0 && (
            <TR>
              <TD colSpan={7} className="py-8 text-center text-muted-foreground">
                Nothing to pay. 🎉
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}

/* ---------------- employee expenses ---------------- */

function ExpensesTab({
  claims,
  thresholdCents,
  userId,
}: {
  claims: Claim[];
  thresholdCents: number;
  userId: string;
}) {
  const router = useRouter();
  // own Set: a shared one would mix purchase ids and claim ids
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = claims.map((c) => {
    const total = claimTotalChfCents(c.lines);
    return { c, total, payable: isPayable(c.status, total, thresholdCents) };
  });
  const payableRows = rows.filter((r) => r.payable);
  const payableTotal = payableRows.reduce((s, r) => s + r.total, 0);

  function toggle(id: string) {
    setSelected((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  }

  async function pay(ids: string[]) {
    setBusy(true);
    const res = await markClaimsPaid(ids);
    setBusy(false);
    if (res.error) return alert(res.error);
    if (res.skipped)
      alert(`${res.paid} claim(s) paid · ${res.skipped} skipped (approval still needed).`);
    setSelected(new Set());
    router.refresh();
  }

  async function approve(id: string) {
    setBusy(true);
    const res = await approveClaim(id);
    setBusy(false);
    if (res.error) alert(res.error);
    else router.refresh();
  }

  /** Payment list for the e-banking run — what to pay, to whom, with which reference. */
  function downloadPaymentList() {
    const cols = ["reference", "claimant", "iban", "amount_chf", "purpose", "note_date"];
    const esc = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
    const body = payableRows.map(({ c, total }) =>
      [
        c.claim_number,
        c.claimant?.full_name ?? "",
        c.claimant?.payment_iban ?? "",
        centsToInput(total),
        c.title || "Expense note",
        c.note_date,
      ]
        .map((v) => esc(String(v)))
        .join(";")
    );
    const csv = "﻿" + [cols.join(";"), ...body].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `payment-list_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {payableRows.length} payable · {formatCents(payableTotal, "CHF")} total ·{" "}
          {rows.length - payableRows.length} awaiting approval
        </p>
        <div className="flex gap-2">
          {payableRows.length > 0 && (
            <Button variant="outline" onClick={downloadPaymentList}>
              <Download className="h-4 w-4" /> Payment list (CSV)
            </Button>
          )}
          {selected.size > 0 && (
            <Button disabled={busy} onClick={() => pay([...selected])}>
              Mark {selected.size} as paid
            </Button>
          )}
        </div>
      </div>

      <Table>
        <THead>
          <TR>
            <TH className="w-8">
              <input
                type="checkbox"
                checked={selected.size === payableRows.length && payableRows.length > 0}
                onChange={(e) =>
                  setSelected(e.target.checked ? new Set(payableRows.map((r) => r.c.id)) : new Set())
                }
              />
            </TH>
            <TH className="w-6" />
            <TH>Claimant</TH>
            <TH className="hidden sm:table-cell">Reference</TH>
            <TH>Purpose</TH>
            <TH className="text-right">Total CHF</TH>
            <TH>Status</TH>
            <TH className="text-right">Action</TH>
          </TR>
        </THead>
        <TBody>
          {rows.map(({ c, total, payable }) => {
            const isOpen = expanded === c.id;
            const own = c.claimant?.id === userId;
            return (
              <Fragment key={c.id}>
                <TR>
                  <TD>
                    {payable ? (
                      <input
                        type="checkbox"
                        checked={selected.has(c.id)}
                        onChange={() => toggle(c.id)}
                      />
                    ) : null}
                  </TD>
                  <TD>
                    <button onClick={() => setExpanded(isOpen ? null : c.id)}>
                      {isOpen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                    </button>
                  </TD>
                  <TD>
                    <span className="font-medium">{c.claimant?.full_name}</span>
                    {!c.claimant?.payment_iban && (
                      <span className="ml-1 text-xs font-medium text-destructive">no IBAN</span>
                    )}
                  </TD>
                  <TD className="hidden sm:table-cell font-mono text-xs">{c.claim_number}</TD>
                  <TD>
                    <Link href={`/expenses/${c.id}`} className="hover:underline">
                      {c.title || <span className="text-muted-foreground">(untitled)</span>}
                    </Link>
                  </TD>
                  <TD className="text-right tabular-nums font-medium">
                    {formatCents(total, "CHF")}
                  </TD>
                  <TD>
                    <ClaimStatusBadge
                      status={c.status}
                      needsApproval={needsApproval(total, thresholdCents)}
                    />
                  </TD>
                  <TD className="text-right">
                    {payable ? (
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => pay([c.id])}>
                        Mark paid
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        disabled={busy || own}
                        title={own ? "You cannot approve your own claim" : undefined}
                        onClick={() => approve(c.id)}
                      >
                        Approve
                      </Button>
                    )}
                  </TD>
                </TR>
                {isOpen && (
                  <TR className="bg-muted/30 hover:bg-muted/30">
                    <TD colSpan={8}>
                      <div className="space-y-2 p-2">
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                          <CopyButton value={c.claimant?.full_name ?? ""} />
                          {c.claimant?.payment_iban ? (
                            <CopyButton
                              value={c.claimant.payment_iban}
                              label={formatIban(c.claimant.payment_iban)}
                            />
                          ) : (
                            <span className="text-destructive">
                              No payout IBAN on file — ask them to add it under My account.
                            </span>
                          )}
                          <CopyButton value={centsToInput(total)} label={formatCents(total, "CHF")} />
                          <CopyButton value={c.claim_number} />
                          {c.cost_center && (
                            <span className="text-muted-foreground">
                              project {c.cost_center.code}
                            </span>
                          )}
                        </div>
                        <div className="divide-y rounded-md border bg-background">
                          {c.lines.map((l) => (
                            <div
                              key={l.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-sm"
                            >
                              <span className="min-w-0">
                                <span className="text-muted-foreground">
                                  {formatDate(l.expense_date)}
                                </span>{" "}
                                {l.description}
                                {l.line_kind === "mileage" && (
                                  <span className="text-muted-foreground"> · {l.distance_km} km</span>
                                )}
                                {l.currency.trim() !== "CHF" && (
                                  <span className="text-muted-foreground">
                                    {" "}
                                    · {l.currency.trim()} {(l.amount_cents / 100).toFixed(2)} @{" "}
                                    {Number(l.fx_rate)}
                                  </span>
                                )}
                              </span>
                              <span className="flex items-center gap-2">
                                <span className="tabular-nums">
                                  {formatCents(l.amount_chf_cents, "CHF")}
                                </span>
                                {l.receipt_file_path && (
                                  <DocLink
                                    bucket="receipts"
                                    path={l.receipt_file_path}
                                    label="Receipt"
                                  />
                                )}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    </TD>
                  </TR>
                )}
              </Fragment>
            );
          })}
          {rows.length === 0 && (
            <TR>
              <TD colSpan={8} className="py-8 text-center text-muted-foreground">
                No expense claims waiting. 🎉
              </TD>
            </TR>
          )}
        </TBody>
      </Table>
    </div>
  );
}
