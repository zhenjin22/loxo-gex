"use client";

import { useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { saveClaimLine, type ClaimLineInput } from "@/lib/actions/reimbursements";
import { chfFromOriginal, mileageAmountCents } from "@/lib/reimbursements";
import { FilePick, uploadDocument } from "@/components/file-pick";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { VAT_RATES, centsToInput, formatCents, parseAmountToCents } from "@/lib/money";

const CURRENCIES = ["CHF", "EUR", "USD", "GBP"];

export type ExistingLine = {
  id: string;
  line_kind: "expense" | "mileage";
  expense_date: string;
  description: string;
  expense_type_id: string | null;
  cost_center_id: string | null;
  currency: string;
  amount_cents: number;
  fx_rate: number;
  vat_rate: number;
  distance_km: number | null;
  receipt_file_path: string | null;
  no_receipt_reason: string | null;
};

export function LineDialog({
  claimId,
  kind,
  line,
  expenseTypes,
  costCenters,
  mileageRateCents,
  defaultCostCenterId,
  onClose,
  onDone,
}: {
  claimId: string;
  kind: "expense" | "mileage";
  line: ExistingLine | null;
  expenseTypes: { id: string; name: string; vat_default: number }[];
  costCenters: { id: string; name: string }[];
  mileageRateCents: number;
  defaultCostCenterId: string | null;
  onClose: () => void;
  onDone: () => void;
}) {
  const isMileage = kind === "mileage";
  const [expenseDate, setExpenseDate] = useState(
    line?.expense_date ?? new Date().toISOString().slice(0, 10)
  );
  const [description, setDescription] = useState(line?.description ?? "");
  const [expenseTypeId, setExpenseTypeId] = useState(line?.expense_type_id ?? "");
  const [costCenterId, setCostCenterId] = useState(line?.cost_center_id ?? defaultCostCenterId ?? "");
  const [currency, setCurrency] = useState(line?.currency?.trim() ?? "CHF");
  const [amountStr, setAmountStr] = useState(centsToInput(line?.amount_cents));
  const [fxStr, setFxStr] = useState(line ? String(Number(line.fx_rate)) : "1");
  const [vatRate, setVatRate] = useState<number>(line ? Number(line.vat_rate) : 0);
  const [kmStr, setKmStr] = useState(line?.distance_km != null ? String(line.distance_km) : "");
  const [file, setFile] = useState<File | null>(null);
  const [noReceiptReason, setNoReceiptReason] = useState(line?.no_receipt_reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const foreign = !isMileage && currency !== "CHF";
  const amountCents = parseAmountToCents(amountStr);
  const fx = foreign ? Number(fxStr.replace(",", ".")) : 1;
  const km = Number(kmStr.replace(",", "."));

  const chfCents = isMileage
    ? km > 0
      ? mileageAmountCents(km, mileageRateCents)
      : null
    : amountCents != null && fx > 0
    ? chfFromOriginal(amountCents, fx)
    : null;

  const validation = useMemo(() => {
    if (!description.trim())
      return isMileage ? "Enter the route and purpose" : "Enter the purpose and supplier";
    if (!expenseTypeId) return "Choose an expense type";
    if (isMileage) {
      if (!(km > 0)) return "Enter the distance in km";
    } else {
      if (amountCents == null || amountCents <= 0) return "Enter a valid amount";
      if (foreign && !(fx > 0)) return "Enter a valid exchange rate";
      if (!file && !line?.receipt_file_path && !noReceiptReason.trim())
        return "Attach a receipt, or say why there is none";
    }
    return null;
  }, [
    description,
    expenseTypeId,
    isMileage,
    km,
    amountCents,
    foreign,
    fx,
    file,
    line,
    noReceiptReason,
  ]);

  async function submit() {
    if (validation) return setError(validation);
    setBusy(true);
    setError(null);
    try {
      let receiptPath = line?.receipt_file_path ?? null;
      if (!isMileage && file) {
        receiptPath = await uploadDocument(createClient(), "receipts", file);
      }
      const payload: ClaimLineInput = {
        line_kind: kind,
        expense_date: expenseDate,
        description: description.trim(),
        expense_type_id: expenseTypeId || null,
        cost_center_id: costCenterId || null,
        currency: isMileage ? "CHF" : currency,
        amount_cents: amountCents ?? 0,
        fx_rate: fx,
        vat_rate: foreign ? vatRate : isMileage ? 0 : vatRate,
        distance_km: isMileage ? km : null,
        receipt_file_path: isMileage ? null : receiptPath,
        no_receipt_reason: !isMileage && !receiptPath ? noReceiptReason.trim() || null : null,
      };
      const res = await saveClaimLine(claimId, line?.id ?? null, payload);
      if (res.error) setError(res.error);
      else onDone();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <Dialog
      open
      onClose={onClose}
      title={`${line ? "Edit" : "Add"} ${isMileage ? "mileage" : "expense"} line`}
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label>Date of expense *</Label>
            <Input
              type="date"
              value={expenseDate}
              onChange={(e) => setExpenseDate(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label>Expense type *</Label>
            <Select
              value={expenseTypeId}
              onChange={(e) => {
                setExpenseTypeId(e.target.value);
                const et = expenseTypes.find((t) => t.id === e.target.value);
                if (et && !isMileage && !foreign) setVatRate(Number(et.vat_default));
              }}
            >
              <option value="">Select…</option>
              {expenseTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label>{isMileage ? "Route and purpose *" : "Purpose, with the name of supplier *"}</Label>
          <Input
            placeholder={
              isMileage ? "Bern → Zurich, client visit Müller AG" : "Hotel Bern, 2 nights, client visit"
            }
            value={description}
            onChange={(e) => setDescription(e.target.value)}
          />
          {isMileage && (
            <p className="text-xs text-muted-foreground">
              There is no receipt for mileage — the route and purpose are the record.
            </p>
          )}
        </div>

        {isMileage ? (
          <div className="space-y-1.5">
            <Label>Distance (km) *</Label>
            <Input
              inputMode="decimal"
              placeholder="80"
              value={kmStr}
              onChange={(e) => setKmStr(e.target.value)}
            />
            <p className="text-sm">
              {km > 0 ? (
                <>
                  {km} km × {formatCents(mileageRateCents)}/km ={" "}
                  <span className="font-semibold">{formatCents(chfCents, "CHF")}</span>
                </>
              ) : (
                <span className="text-muted-foreground">
                  Rate {formatCents(mileageRateCents)}/km
                </span>
              )}
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label>Currency</Label>
                <Select
                  value={currency}
                  onChange={(e) => {
                    setCurrency(e.target.value);
                    if (e.target.value !== "CHF") {
                      setVatRate(0); // foreign VAT is not reclaimable in CH
                    } else {
                      setFxStr("1");
                    }
                  }}
                >
                  {CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Amount *</Label>
                <Input
                  inputMode="decimal"
                  placeholder="180.00"
                  value={amountStr}
                  onChange={(e) => setAmountStr(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label>{foreign ? "Exchange rate *" : "Rate"}</Label>
                <Input
                  inputMode="decimal"
                  value={foreign ? fxStr : "1"}
                  disabled={!foreign}
                  onChange={(e) => setFxStr(e.target.value)}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md bg-muted/50 px-3 py-2 text-sm">
              <span className="text-muted-foreground">Reimbursed</span>
              <span className="font-semibold tabular-nums">{formatCents(chfCents, "CHF")}</span>
            </div>

            <div className="space-y-1.5">
              <Label>VAT (TVA)</Label>
              <Select value={String(vatRate)} onChange={(e) => setVatRate(Number(e.target.value))}>
                {VAT_RATES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
              {foreign && (
                <p className="text-xs text-amber-700">
                  Foreign VAT is generally not reclaimable in Switzerland — leave at 0% unless the
                  supplier is Swiss and billed in {currency}.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label>Receipt</Label>
              <FilePick file={file} onFile={setFile} />
              {line?.receipt_file_path && !file && (
                <p className="text-xs text-muted-foreground">
                  A receipt is already attached; choosing a new one replaces it.
                </p>
              )}
              {!file && !line?.receipt_file_path && (
                <Textarea
                  rows={2}
                  placeholder="No receipt? Say why (e.g. parking meter, receipt lost)"
                  value={noReceiptReason}
                  onChange={(e) => setNoReceiptReason(e.target.value)}
                />
              )}
            </div>
          </>
        )}

        <div className="space-y-1.5">
          <Label>Cost center</Label>
          <Select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)}>
            <option value="">— (claim default)</option>
            {costCenters.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>

        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy} onClick={submit}>
          {busy ? "Saving…" : line ? "Save line" : "Add line"}
        </Button>
      </div>
    </Dialog>
  );
}
