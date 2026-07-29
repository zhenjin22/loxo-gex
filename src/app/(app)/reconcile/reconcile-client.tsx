"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  claimLine,
  assignLine,
  reconcileLine,
  markNoReceipt,
  suggestLines,
  unlockLine,
} from "@/lib/actions/lines";
import { FilePick, uploadDocument } from "@/components/file-pick";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Dialog } from "@/components/ui/dialog";
import { LineStatusBadge } from "@/components/ui/badge";
import { DocLink } from "@/components/doc-link";
import { formatCents, parseAmountToCents, VAT_RATES } from "@/lib/money";
import { formatDate, cn } from "@/lib/utils";
import { Lock, Receipt } from "lucide-react";

type ExpenseType = { id: string; name: string; vat_default: number };
type Line = {
  id: string;
  txn_date: string;
  description: string;
  amount_cents: number;
  currency: string;
  status: string;
  spender_id: string | null;
  locked: boolean;
  receipt_file_path: string | null;
  justification: string | null;
  statement: {
    id: string;
    period: string;
    status: string;
    card: { label: string; last4: string; holder_id: string | null } | null;
  } | null;
};

export function ReconcileClient({
  lines,
  expenseTypes,
  costCenters,
  people,
  userId,
  finance,
  myCardIds,
}: {
  lines: Line[];
  expenseTypes: ExpenseType[];
  costCenters: { id: string; name: string }[];
  people: { id: string; full_name: string }[];
  userId: string;
  finance: boolean;
  myCardIds: string[];
}) {
  const router = useRouter();
  const [tab, setTab] = useState<"mine" | "unclaimed" | "all">("mine");
  const [reconciling, setReconciling] = useState<Line | null>(null);
  const [presetFile, setPresetFile] = useState<File | null>(null);
  const [noReceiptFor, setNoReceiptFor] = useState<Line | null>(null);
  const [receiptFirst, setReceiptFirst] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  const mine = lines.filter((l) => l.spender_id === userId);
  const unclaimed = lines.filter((l) => l.spender_id === null);
  const shown = tab === "mine" ? mine : tab === "unclaimed" ? unclaimed : lines;

  const nameOf = (id: string | null) => people.find((p) => p.id === id)?.full_name ?? "—";

  const canAssign = (l: Line) =>
    finance || (l.statement?.card?.holder_id === userId);

  async function doClaim(l: Line) {
    setBusy(l.id);
    const res = await claimLine(l.id);
    setBusy(null);
    if (res.error) alert(res.error);
    else router.refresh();
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Card lines</h1>
          <p className="text-sm text-muted-foreground">
            {finance
              ? "All cards. Assign a line to the person who actually spent it if they should upload the receipt."
              : "Lines on the card you hold. Assign one to a colleague if they should upload the receipt themselves."}
          </p>
        </div>
        <Button variant="outline" onClick={() => setReceiptFirst(true)}>
          <Receipt className="h-4 w-4" /> I have a receipt
        </Button>
      </div>

      <div className="flex gap-1 rounded-md bg-muted p-1 text-sm w-fit">
        {(
          [
            ["mine", `Mine (${mine.filter((l) => l.status === "unmatched").length})`],
            ["unclaimed", `Unassigned (${unclaimed.length})`],
            ...(finance ? [["all", "All"] as const] : []),
          ] as [string, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key as any)}
            className={cn(
              "rounded px-3 py-1.5",
              tab === key ? "bg-background shadow-sm font-medium" : "text-muted-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {shown.length === 0 && (
          <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
            No lines here.
          </p>
        )}
        {shown.map((l) => (
          <div key={l.id} className="rounded-md border p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="font-medium truncate">{l.description || "(no description)"}</div>
                <div className="text-xs text-muted-foreground">
                  {formatDate(l.txn_date)} · {l.statement?.card?.label} ····
                  {l.statement?.card?.last4} · {l.statement?.period}
                  {tab !== "mine" && l.spender_id && ` · ${nameOf(l.spender_id)}`}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="tabular-nums font-medium">
                  {formatCents(l.amount_cents, l.currency)}
                </span>
                <LineStatusBadge status={l.status} />
                {l.locked && <Lock className="h-3.5 w-3.5 text-muted-foreground" />}
              </div>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              {l.spender_id === null && !l.locked && (
                <Button size="sm" disabled={busy === l.id} onClick={() => doClaim(l)}>
                  This was me
                </Button>
              )}
              {!l.locked && (l.spender_id === userId || finance) && l.status !== "matched" && (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setPresetFile(null);
                      setReconciling(l);
                    }}
                  >
                    Reconcile
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setNoReceiptFor(l)}>
                    No receipt
                  </Button>
                </>
              )}
              {l.receipt_file_path && (
                <DocLink bucket="receipts" path={l.receipt_file_path} label="Receipt" />
              )}
              {l.status === "no_receipt" && l.justification && (
                <span className="text-xs text-amber-700">“{l.justification}”</span>
              )}
              {canAssign(l) && !l.locked && (
                <Select
                  className="h-8 w-auto text-xs"
                  value={l.spender_id ?? ""}
                  onChange={async (e) => {
                    const res = await assignLine(l.id, e.target.value || null);
                    if (res.error) alert(res.error);
                    else router.refresh();
                  }}
                >
                  <option value="">Assign to…</option>
                  {people.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.full_name}
                    </option>
                  ))}
                </Select>
              )}
              {finance && l.locked && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    if (!confirm("Unlock this line? Audit-logged.")) return;
                    const res = await unlockLine(l.id);
                    if (res.error) alert(res.error);
                    else router.refresh();
                  }}
                >
                  Unlock
                </Button>
              )}
            </div>
          </div>
        ))}
      </div>

      {reconciling && (
        <ReconcileDialog
          line={reconciling}
          expenseTypes={expenseTypes}
          costCenters={costCenters}
          presetFile={presetFile}
          onClose={() => setReconciling(null)}
          onDone={() => {
            setReconciling(null);
            router.refresh();
          }}
        />
      )}
      {noReceiptFor && (
        <NoReceiptDialog
          line={noReceiptFor}
          expenseTypes={expenseTypes}
          costCenters={costCenters}
          onClose={() => setNoReceiptFor(null)}
          onDone={() => {
            setNoReceiptFor(null);
            router.refresh();
          }}
        />
      )}
      {receiptFirst && (
        <ReceiptFirstDialog
          onClose={() => setReceiptFirst(false)}
          onPick={(line, file) => {
            setReceiptFirst(false);
            setPresetFile(file);
            setReconciling(line);
          }}
        />
      )}
    </div>
  );
}

function ReconcileDialog({
  line,
  expenseTypes,
  costCenters,
  onClose,
  onDone,
  presetFile,
}: {
  line: Line;
  expenseTypes: ExpenseType[];
  costCenters: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
  presetFile?: File | null;
}) {
  const [file, setFile] = useState<File | null>(presetFile ?? null);
  const [expenseTypeId, setExpenseTypeId] = useState("");
  const [costCenterId, setCostCenterId] = useState("");
  const [vatRate, setVatRate] = useState<number>(8.1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit() {
    if (!file && !line.receipt_file_path) return setError("Add a receipt (or use “No receipt”)");
    if (!expenseTypeId) return setError("Choose an expense type");
    setBusy(true);
    setError(null);
    try {
      const path = file
        ? await uploadDocument(createClient(), "receipts", file)
        : line.receipt_file_path!;
      const res = await reconcileLine(line.id, {
        receipt_file_path: path,
        expense_type_id: expenseTypeId,
        cost_center_id: costCenterId || null,
        vat_rate: vatRate,
      });
      if (res.error) setError(res.error);
      else onDone();
    } catch (e: any) {
      setError(e.message);
    }
    setBusy(false);
  }

  return (
    <Dialog open onClose={onClose} title="Reconcile line">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {formatDate(line.txn_date)} · {line.description} ·{" "}
          <span className="font-medium text-foreground">
            {formatCents(line.amount_cents, line.currency)}
          </span>
        </p>
        <div className="space-y-1.5">
          <Label>Receipt</Label>
          <FilePick file={file} onFile={setFile} />
        </div>
        <div className="space-y-1.5">
          <Label>Expense type *</Label>
          <Select
            value={expenseTypeId}
            onChange={(e) => {
              setExpenseTypeId(e.target.value);
              const et = expenseTypes.find((t) => t.id === e.target.value);
              if (et) setVatRate(Number(et.vat_default)); // pre-fill from expense type default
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
        <div className="grid grid-cols-2 gap-4">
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
          <div className="space-y-1.5">
            <Label>VAT rate</Label>
            <Select value={String(vatRate)} onChange={(e) => setVatRate(Number(e.target.value))}>
              {VAT_RATES.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </Select>
          </div>
        </div>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button className="w-full" disabled={busy} onClick={submit}>
          {busy ? "Saving…" : "Save — matched"}
        </Button>
      </div>
    </Dialog>
  );
}

function NoReceiptDialog({
  line,
  expenseTypes,
  costCenters,
  onClose,
  onDone,
}: {
  line: Line;
  expenseTypes: ExpenseType[];
  costCenters: { id: string; name: string }[];
  onClose: () => void;
  onDone: () => void;
}) {
  const [justification, setJustification] = useState("");
  const [expenseTypeId, setExpenseTypeId] = useState("");
  const [costCenterId, setCostCenterId] = useState("");
  const [vatRate, setVatRate] = useState<number>(8.1);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <Dialog open onClose={onClose} title="No receipt">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          {formatDate(line.txn_date)} · {line.description} ·{" "}
          {formatCents(line.amount_cents, line.currency)}
        </p>
        <div className="space-y-1.5">
          <Label>Why is there no receipt? *</Label>
          <Textarea
            rows={2}
            placeholder="e.g. parking meter, receipt lost"
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label>Expense type</Label>
            <Select
              value={expenseTypeId}
              onChange={(e) => {
                setExpenseTypeId(e.target.value);
                const et = expenseTypes.find((t) => t.id === e.target.value);
                if (et) setVatRate(Number(et.vat_default));
              }}
            >
              <option value="">—</option>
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
        {error && <p className="text-sm text-destructive">{error}</p>}
        <Button
          className="w-full"
          variant="secondary"
          disabled={busy}
          onClick={async () => {
            if (!justification.trim()) return setError("A short justification is required");
            setBusy(true);
            const res = await markNoReceipt(line.id, {
              justification: justification.trim(),
              expense_type_id: expenseTypeId || null,
              cost_center_id: costCenterId || null,
              vat_rate: expenseTypeId ? vatRate : null,
            });
            setBusy(false);
            if (res.error) setError(res.error);
            else onDone();
          }}
        >
          {busy ? "Saving…" : "Save without receipt"}
        </Button>
      </div>
    </Dialog>
  );
}

/** Receipt-first: upload → enter amount & date → suggested lines (± CHF 0.05, ± 5 days) → one tap to link. */
function ReceiptFirstDialog({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (line: Line, file: File) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [suggestions, setSuggestions] = useState<any[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function search() {
    const cents = parseAmountToCents(amount);
    if (cents == null) return setError("Enter the receipt amount");
    setBusy(true);
    setError(null);
    const res = await suggestLines(cents, date);
    setBusy(false);
    if (res.error) return setError(res.error);
    setSuggestions(res.lines ?? []);
  }

  return (
    <Dialog open onClose={onClose} title="Find the card line for a receipt">
      <div className="space-y-4">
        <FilePick file={file} onFile={setFile} />
        <div className="grid grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <Label>Amount on receipt</Label>
            <Input inputMode="decimal" placeholder="49.90" value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label>Receipt date</Label>
            <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>
        <Button className="w-full" variant="outline" disabled={busy} onClick={search}>
          {busy ? "Searching…" : "Find matching lines"}
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {suggestions && (
          <div className="space-y-2">
            {suggestions.length === 0 && (
              <p className="text-sm text-muted-foreground">
                No unmatched lines within ±CHF 0.05 and ±5 days. The transaction may not be imported yet.
              </p>
            )}
            {suggestions.map((s) => (
              <button
                key={s.id}
                className="flex w-full items-center justify-between rounded-md border p-2.5 text-left text-sm hover:bg-accent"
                onClick={() => {
                  if (!file) {
                    setError("Add the receipt file first");
                    return;
                  }
                  onPick({ ...s, receipt_file_path: null } as Line, file);
                }}
              >
                <span className="min-w-0">
                  <span className="block truncate font-medium">{s.description}</span>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(s.txn_date)} · {s.statement?.card?.label}
                  </span>
                </span>
                <span className="tabular-nums">{formatCents(s.amount_cents, s.currency)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </Dialog>
  );
}
