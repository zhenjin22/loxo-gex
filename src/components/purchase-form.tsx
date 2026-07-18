"use client";

import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { createPurchase, updatePurchase, type PurchaseInput } from "@/lib/actions/purchases";
import { FilePick, uploadDocument } from "@/components/file-pick";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Card, CardContent } from "@/components/ui/card";
import { VAT_RATES, parseAmountToCents, centsToInput, computeVat, formatCents } from "@/lib/money";
import { isValidIban, isValidQrReference } from "@/lib/iban";

type Option = { id: string; name: string };

type Vendor = {
  id: string;
  name: string;
  payment_iban: string | null;
  payment_qr_reference: string | null;
  default_expense_type_id: string | null;
  default_cost_center_id: string | null;
  vat_default: number | null;
  currency: string | null;
};

export function PurchaseForm({
  expenseTypes,
  costCenters,
  assetThresholdCents,
  existing,
  prefill,
}: {
  expenseTypes: Option[];
  costCenters: Option[];
  assetThresholdCents: number;
  existing?: (Partial<PurchaseInput> & { id: string }) | null;
  /** "Repeat purchase": vendor/payment/defaults from a previous purchase — amounts, dates, invoice number and file start empty. */
  prefill?: Partial<PurchaseInput> | null;
}) {
  const router = useRouter();
  const base = existing ?? prefill ?? {};
  const [vendor, setVendor] = useState(base.vendor_name ?? "");
  const [invoiceNumber, setInvoiceNumber] = useState(base.invoice_number ?? "");
  const [invoiceDate, setInvoiceDate] = useState(
    base.invoice_date ?? new Date().toISOString().slice(0, 10)
  );
  const [dueDate, setDueDate] = useState(base.due_date ?? "");
  const [currency, setCurrency] = useState(base.currency ?? "CHF");
  const [grossStr, setGrossStr] = useState(centsToInput(base.amount_gross_cents));
  const [vatRate, setVatRate] = useState(base.vat_rate ?? 8.1);
  // net & VAT auto-computed live, both editable (manual edit sticks until gross/rate changes)
  const [netStr, setNetStr] = useState(centsToInput(base.amount_net_cents));
  const [vatStr, setVatStr] = useState(centsToInput(base.amount_vat_cents));
  const [category, setCategory] = useState<"tool" | "asset" | "general">(
    base.category ?? "general"
  );
  const [assetDesc, setAssetDesc] = useState(base.asset_description ?? "");
  const [assetLife, setAssetLife] = useState(
    base.asset_useful_life_years ? String(base.asset_useful_life_years) : ""
  );
  const [expenseTypeId, setExpenseTypeId] = useState(base.expense_type_id ?? "");
  const [costCenterId, setCostCenterId] = useState(base.cost_center_id ?? "");
  const [payMode, setPayMode] = useState<"iban" | "qr">(
    base.payment_qr_reference ? "qr" : "iban"
  );
  const [iban, setIban] = useState(base.payment_iban ?? "");
  const [qrRef, setQrRef] = useState(base.payment_qr_reference ?? "");
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // vendor autocomplete from the shared directory
  const [suggestions, setSuggestions] = useState<Vendor[]>([]);
  const searchTimer = useRef<ReturnType<typeof setTimeout>>();

  function onVendorInput(value: string) {
    setVendor(value);
    clearTimeout(searchTimer.current);
    if (value.trim().length < 2) {
      setSuggestions([]);
      return;
    }
    searchTimer.current = setTimeout(async () => {
      const { data } = await createClient()
        .from("vendors")
        .select("*")
        .ilike("name", `%${value.trim().replace(/[%_]/g, "\\$&")}%`)
        .eq("active", true)
        .order("last_used_at", { ascending: false })
        .limit(6);
      setSuggestions((data as Vendor[]) ?? []);
    }, 200);
  }

  function applyVendor(v: Vendor) {
    setVendor(v.name);
    setSuggestions([]);
    if (v.payment_qr_reference) {
      setPayMode("qr");
      setQrRef(v.payment_qr_reference);
      setIban("");
    } else if (v.payment_iban) {
      setPayMode("iban");
      setIban(v.payment_iban);
      setQrRef("");
    }
    if (v.default_expense_type_id) setExpenseTypeId(v.default_expense_type_id);
    if (v.default_cost_center_id) setCostCenterId(v.default_cost_center_id);
    if (v.currency) setCurrency(v.currency);
    if (v.vat_default != null) {
      const r = Number(v.vat_default);
      setVatRate(r);
      recompute(grossStr, r);
    }
  }

  const grossCents = parseAmountToCents(grossStr);

  function recompute(newGrossStr: string, newRate: number) {
    const g = parseAmountToCents(newGrossStr);
    if (g == null) {
      setNetStr("");
      setVatStr("");
      return;
    }
    const { net, vat } = computeVat(g, newRate);
    setNetStr(centsToInput(net));
    setVatStr(centsToInput(vat));
  }

  const assetFieldsRequired =
    category === "asset" && grossCents != null && grossCents >= assetThresholdCents;

  const ibanOk = !iban || isValidIban(iban);
  const qrOk = !qrRef || isValidQrReference(qrRef);

  const validation = useMemo(() => {
    if (!vendor.trim()) return "Vendor is required";
    if (grossCents == null || grossCents <= 0) return "Enter a valid gross amount";
    if (parseAmountToCents(netStr) == null || parseAmountToCents(vatStr) == null)
      return "Net and VAT amounts must be valid";
    if (assetFieldsRequired && (!assetDesc.trim() || !assetLife))
      return `Assets ≥ ${formatCents(assetThresholdCents, "CHF")} need a description and useful life`;
    if (!expenseTypeId) return "Choose an expense type";
    if (payMode === "iban" && iban && !ibanOk) return "IBAN checksum is invalid";
    if (payMode === "qr" && qrRef && !qrOk) return "QR reference must be 27 digits (valid check digit)";
    return null;
  }, [vendor, grossCents, netStr, vatStr, assetFieldsRequired, assetDesc, assetLife, expenseTypeId, payMode, iban, ibanOk, qrRef, qrOk, assetThresholdCents]);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (validation) {
      setError(validation);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      let filePath = existing?.invoice_file_path ?? null;
      if (file) {
        filePath = await uploadDocument(createClient(), "invoices", file);
      }
      const payload: PurchaseInput = {
        vendor_name: vendor.trim(),
        invoice_number: invoiceNumber.trim() || null,
        invoice_date: invoiceDate,
        due_date: dueDate || null,
        currency,
        amount_gross_cents: grossCents!,
        vat_rate: vatRate,
        amount_net_cents: parseAmountToCents(netStr)!,
        amount_vat_cents: parseAmountToCents(vatStr)!,
        category,
        asset_description: category === "asset" ? assetDesc.trim() || null : null,
        asset_useful_life_years: category === "asset" && assetLife ? Number(assetLife) : null,
        expense_type_id: expenseTypeId || null,
        cost_center_id: costCenterId || null,
        payment_iban: payMode === "iban" ? iban.replace(/\s/g, "") || null : null,
        payment_qr_reference: payMode === "qr" ? qrRef.replace(/\s/g, "") || null : null,
        invoice_file_path: filePath,
      };
      const res = existing
        ? await updatePurchase(existing.id, payload)
        : await createPurchase(payload);
      if (res.error) {
        setError(res.error);
        setSaving(false);
        return;
      }
      router.push("/purchases");
      router.refresh();
    } catch (err: any) {
      setError(err.message);
      setSaving(false);
    }
  }

  return (
    <Card>
      <CardContent className="pt-4 sm:pt-6">
        <form onSubmit={onSubmit} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="relative space-y-1.5 sm:col-span-2">
              <Label>Vendor *</Label>
              <Input
                value={vendor}
                onChange={(e) => onVendorInput(e.target.value)}
                onBlur={() => setTimeout(() => setSuggestions([]), 200)}
                placeholder="Digitec Galaxus AG"
                autoComplete="off"
              />
              {suggestions.length > 0 && (
                <ul className="absolute z-20 mt-1 w-full overflow-hidden rounded-md border bg-white shadow-md">
                  {suggestions.map((v) => (
                    <li key={v.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-left text-sm hover:bg-accent"
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyVendor(v);
                        }}
                      >
                        <span className="font-medium">{v.name}</span>
                        <span className="ml-2 text-xs text-muted-foreground">
                          {v.payment_qr_reference ? "QR" : v.payment_iban ? "IBAN" : ""}
                          {v.vat_default != null && ` · ${v.vat_default}%`}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="space-y-1.5">
              <Label>Invoice number</Label>
              <Input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Invoice date *</Label>
                <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Due date</Label>
                <Input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <div className="space-y-1.5">
              <Label>Gross amount *</Label>
              <Input
                inputMode="decimal"
                placeholder="1'234.50"
                value={grossStr}
                onChange={(e) => {
                  setGrossStr(e.target.value);
                  recompute(e.target.value, vatRate);
                }}
              />
            </div>
            <div className="space-y-1.5">
              <Label>Currency</Label>
              <Select value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="CHF">CHF</option>
                <option value="EUR">EUR</option>
              </Select>
            </div>
            <div className="space-y-1.5 col-span-2">
              <Label>VAT rate</Label>
              <Select
                value={String(vatRate)}
                onChange={(e) => {
                  const r = Number(e.target.value);
                  setVatRate(r);
                  recompute(grossStr, r);
                }}
              >
                {VAT_RATES.map((r) => (
                  <option key={r.value} value={r.value}>
                    {r.label}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5 col-span-2 sm:col-span-2">
              <Label>Net</Label>
              <Input inputMode="decimal" value={netStr} onChange={(e) => setNetStr(e.target.value)} />
            </div>
            <div className="space-y-1.5 col-span-2 sm:col-span-2">
              <Label>VAT</Label>
              <Input inputMode="decimal" value={vatStr} onChange={(e) => setVatStr(e.target.value)} />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select value={category} onChange={(e) => setCategory(e.target.value as any)}>
                <option value="general">General expense</option>
                <option value="tool">Tool</option>
                <option value="asset">Company asset</option>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Expense type *</Label>
              <Select value={expenseTypeId} onChange={(e) => setExpenseTypeId(e.target.value)}>
                <option value="">Select…</option>
                {expenseTypes.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Cost center</Label>
              <Select value={costCenterId} onChange={(e) => setCostCenterId(e.target.value)}>
                <option value="">—</option>
                {costCenters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          {category === "asset" && (
            <div className="grid gap-4 rounded-md border bg-muted/40 p-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>
                  Asset description {assetFieldsRequired && "*"}
                  {assetFieldsRequired && (
                    <span className="ml-1 font-normal text-muted-foreground">
                      (required ≥ {formatCents(assetThresholdCents, "CHF")})
                    </span>
                  )}
                </Label>
                <Textarea rows={2} value={assetDesc} onChange={(e) => setAssetDesc(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label>Useful life (years) {assetFieldsRequired && "*"}</Label>
                <Input
                  type="number"
                  min={1}
                  max={50}
                  value={assetLife}
                  onChange={(e) => setAssetLife(e.target.value)}
                />
              </div>
            </div>
          )}

          <div className="space-y-1.5">
            <Label>Payment</Label>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant={payMode === "iban" ? "default" : "outline"}
                onClick={() => setPayMode("iban")}
              >
                IBAN
              </Button>
              <Button
                type="button"
                size="sm"
                variant={payMode === "qr" ? "default" : "outline"}
                onClick={() => setPayMode("qr")}
              >
                Swiss QR reference
              </Button>
            </div>
            {payMode === "iban" ? (
              <div>
                <Input
                  placeholder="CH93 0076 2011 6238 5295 7"
                  value={iban}
                  onChange={(e) => setIban(e.target.value)}
                  className={iban && !ibanOk ? "border-destructive" : ""}
                />
                {iban && !ibanOk && (
                  <p className="mt-1 text-xs text-destructive">Invalid IBAN checksum</p>
                )}
              </div>
            ) : (
              <div>
                <Input
                  placeholder="27-digit QR reference"
                  inputMode="numeric"
                  value={qrRef}
                  onChange={(e) => setQrRef(e.target.value)}
                  className={qrRef && !qrOk ? "border-destructive" : ""}
                />
                {qrRef && !qrOk && (
                  <p className="mt-1 text-xs text-destructive">Must be 27 digits with a valid check digit</p>
                )}
              </div>
            )}
          </div>

          <div className="space-y-1.5">
            <Label>Invoice (PDF or photo)</Label>
            <FilePick file={file} onFile={setFile} />
            {existing?.invoice_file_path && !file && (
              <p className="text-xs text-muted-foreground">A file is already attached; choosing a new one replaces it.</p>
            )}
          </div>

          {error && <p className="text-sm text-destructive">{error}</p>}
          <div className="flex gap-2">
            <Button type="submit" disabled={saving}>
              {saving ? "Saving…" : existing ? "Save changes" : "Create purchase"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => router.back()}>
              Cancel
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
