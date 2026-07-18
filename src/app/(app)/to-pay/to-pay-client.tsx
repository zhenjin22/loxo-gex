"use client";

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { markPurchasesPaid } from "@/lib/actions/purchases";
import { Button } from "@/components/ui/button";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DocLink, CopyButton } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { formatDate, cn } from "@/lib/utils";
import { formatIban } from "@/lib/iban";
import { ChevronDown, ChevronRight } from "lucide-react";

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

export function ToPayClient({ purchases }: { purchases: Row[] }) {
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
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">To pay</h1>
          <p className="text-sm text-muted-foreground">
            {purchases.length} open invoice(s) · {formatCents(total, "CHF")} total
          </p>
        </div>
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
                          <span className="text-sm text-muted-foreground">No payment details captured</span>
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
