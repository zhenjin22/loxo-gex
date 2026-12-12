"use client";

import { isErr } from "@/lib/result";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createDraftEntry } from "@/lib/actions/ledger";
import { formatCents, parseAmountToCents } from "@/lib/money";
import { today, type Entity } from "@/lib/ledger";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

type Line = { account_id: string; debit: string; credit: string; description: string; project_id: string };
const empty = (): Line => ({ account_id: "", debit: "", credit: "", description: "", project_id: "" });

export function EntryForm({
  entity,
  accounts,
  projects,
}: {
  entity: Entity;
  accounts: { id: string; number: string; name: string }[];
  projects: { id: string; code: string; name: string }[];
}) {
  const router = useRouter();
  const [date, setDate] = useState(today());
  const [description, setDescription] = useState("");
  const [lines, setLines] = useState<Line[]>([empty(), empty()]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const cents = (s: string) => (s.trim() ? parseAmountToCents(s) : 0);
  const debit = lines.reduce((s, l) => s + (cents(l.debit) ?? 0), 0);
  const credit = lines.reduce((s, l) => s + (cents(l.credit) ?? 0), 0);
  const invalid = lines.some((l) => cents(l.debit) === null || cents(l.credit) === null);
  const set = (i: number, patch: Partial<Line>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));

  async function save() {
    setError(null);
    setBusy(true);
    const res = await createDraftEntry({
      entity_id: entity.id,
      entry_date: date,
      description,
      source: "manual",
      lines: lines.map((l) => ({
        account_id: l.account_id,
        debit_cents: cents(l.debit) ?? 0,
        credit_cents: cents(l.credit) ?? 0,
        description: l.description,
        project_id: l.project_id || null,
      })),
    });
    setBusy(false);
    if (isErr(res)) return setError(res.error);
    router.push(`/ledger/journal/${res.id}?e=${entity.code}`);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>New manual entry — {entity.name}</CardTitle>
        <CardDescription>
          Saved as a draft. Manual entries follow the four-eyes rule: someone other than you must review and post it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-[180px_1fr]">
          <div><Label htmlFor="d">Date</Label><Input id="d" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div><Label htmlFor="t">Description</Label><Textarea id="t" rows={1} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What and why — the reviewer reads this" /></div>
        </div>

        <div className="space-y-2">
          <div className="hidden grid-cols-[2fr_1fr_1fr_2fr_1.2fr_auto] gap-2 text-xs font-medium text-muted-foreground md:grid">
            <span>Account</span><span className="text-right">Debit</span><span className="text-right">Credit</span><span>Line text</span><span>Project</span><span />
          </div>
          {lines.map((l, i) => (
            <div key={i} className="grid gap-2 md:grid-cols-[2fr_1fr_1fr_2fr_1.2fr_auto]">
              <Select value={l.account_id} onChange={(e) => set(i, { account_id: e.target.value })}>
                <option value="">Account…</option>
                {accounts.map((a) => <option key={a.id} value={a.id}>{a.number} {a.name}</option>)}
              </Select>
              <Input className="text-right" inputMode="decimal" value={l.debit} placeholder="0.00" onChange={(e) => set(i, { debit: e.target.value, credit: e.target.value ? "" : l.credit })} />
              <Input className="text-right" inputMode="decimal" value={l.credit} placeholder="0.00" onChange={(e) => set(i, { credit: e.target.value, debit: e.target.value ? "" : l.debit })} />
              <Input value={l.description} onChange={(e) => set(i, { description: e.target.value })} />
              <Select value={l.project_id} onChange={(e) => set(i, { project_id: e.target.value })}>
                <option value="">—</option>
                {projects.map((p) => <option key={p.id} value={p.id}>{p.code}</option>)}
              </Select>
              <Button variant="ghost" size="icon" title="Remove line" disabled={lines.length <= 2} onClick={() => setLines(lines.filter((_, j) => j !== i))}>×</Button>
            </div>
          ))}
          <Button variant="outline" size="sm" onClick={() => setLines([...lines, empty()])}>Add line</Button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
          <div className="tabular-nums">
            Debit {formatCents(debit, entity.base_currency)} · Credit {formatCents(credit, entity.base_currency)} ·{" "}
            <span className={debit === credit && debit > 0 ? "text-green-700" : "text-destructive"}>
              {debit === credit && debit > 0 ? "balanced" : `difference ${formatCents(debit - credit)}`}
            </span>
          </div>
          <div className="flex items-center gap-3">
            {error && <span className="text-destructive">{error}</span>}
            <Button disabled={busy || invalid || debit !== credit || debit === 0 || !description.trim()} onClick={save}>
              {busy ? "Saving…" : "Save draft"}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  );
}
