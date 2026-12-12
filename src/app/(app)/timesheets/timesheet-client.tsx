"use client";

import { isErr } from "@/lib/result";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createCapitalisationEntry, importClockify, saveCostRate, saveProjectAllocation } from "@/lib/actions/imports";
import { centsToInput, parseAmountToCents } from "@/lib/money";
import type { Allocation } from "@/lib/parsers/clockify";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import Link from "next/link";

export function ClockifyUpload({ entityId, entityCode }: { entityId: string; entityCode: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null);
  async function submit(form: FormData) {
    setBusy(true);
    setMsg(null);
    form.set("entity_id", entityId);
    const res = await importClockify(form);
    setBusy(false);
    if (isErr(res)) return setMsg({ ok: false, text: res.error });
    setMsg({ ok: true, text: `Imported ${res.entries} entries (${res.hours} h).` + (res.newMappings ? ` Learned ${res.newMappings} project treatment(s) from the file.` : ""), warnings: res.warnings });
    router.push(`/timesheets/${res.id}?e=${entityCode}`);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Upload a Clockify export</CardTitle>
        <CardDescription>Clockify → Reports → Detailed → Export → Excel. One file per month or quarter.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={submit} className="flex flex-wrap items-end gap-3">
          <div><Label htmlFor="cf">Excel file (.xlsx)</Label><Input id="cf" name="file" type="file" accept=".xlsx" required /></div>
          <Button type="submit" disabled={busy}>{busy ? "Reading…" : "Import"}</Button>
        </form>
        {msg && (
          <div className={"mt-3 text-sm " + (msg.ok ? "text-green-700" : "text-destructive")}>
            {msg.text}
            {msg.warnings?.length ? <ul className="mt-1 list-disc pl-5 text-amber-700">{msg.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export function AllocationSelect({ entityId, project, value }: { entityId: string; project: string; value: Allocation | "" }) {
  const router = useRouter();
  const [v, setV] = useState(value);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-2">
      <Select
        className={"h-8 w-64 " + (v ? "" : "border-amber-500")}
        value={v}
        onChange={async (e) => {
          const next = e.target.value as Allocation;
          setV(next);
          const res = await saveProjectAllocation(entityId, project, next);
          if (res.error) setError(res.error);
          else router.refresh();
        }}
      >
        <option value="" disabled>Choose…</option>
        <option value="internal_development">Internal development (capitalised)</option>
        <option value="external_project">External project / grant</option>
        <option value="management">Company management</option>
        <option value="other">Other (not capitalised)</option>
      </Select>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </div>
  );
}

export function RateEditor({ entityId, email, name, validFrom, cents, fallback }: {
  entityId: string; email: string; name: string; validFrom: string; cents: number | null; fallback: number | null;
}) {
  const router = useRouter();
  const [v, setV] = useState(centsToInput(cents));
  const [state, setState] = useState<"idle" | "saving" | "error">("idle");
  return (
    <div className="flex items-center gap-2">
      <Input className="h-8 w-28 text-right" inputMode="decimal" value={v} placeholder={fallback ? centsToInput(fallback) : "0.00"} onChange={(e) => setV(e.target.value)} />
      <Button
        size="sm"
        variant="outline"
        disabled={state === "saving" || v === centsToInput(cents)}
        onClick={async () => {
          const c = parseAmountToCents(v);
          if (!c) return setState("error");
          setState("saving");
          const res = await saveCostRate({ entity_id: entityId, user_email: email, display_name: name, valid_from: validFrom, hourly_cost_cents: c });
          setState(res.error ? "error" : "idle");
          if (!res.error) router.refresh();
        }}
      >
        Save
      </Button>
      {cents == null && fallback != null && <span className="text-xs text-amber-700">average used</span>}
      {state === "error" && <span className="text-xs text-destructive">invalid</span>}
    </div>
  );
}

export function BookCapitalisation({ importId, entityCode, defaultDate, existing, blocked }: {
  importId: string; entityCode: string; defaultDate: string; existing: { id: string; label: string } | null; blocked: string | null;
}) {
  const router = useRouter();
  const [date, setDate] = useState(defaultDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (existing) {
    return <p className="text-sm">Booked as <Link className="underline" href={`/ledger/journal/${existing.id}?e=${entityCode}`}>{existing.label}</Link>.</p>;
  }
  return (
    <div className="flex flex-wrap items-end gap-3 border-t pt-4">
      <div><Label htmlFor="cd">Entry date</Label><Input id="cd" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <Button
        disabled={busy || !!blocked}
        title={blocked ?? ""}
        onClick={async () => {
          setBusy(true);
          const res = await createCapitalisationEntry(importId, date);
          setBusy(false);
          if (isErr(res)) return setError(res.error);
          router.push(`/ledger/journal/${res.id}?e=${entityCode}`);
        }}
      >
        Draft capitalisation entry
      </Button>
      <span className="text-xs text-muted-foreground">{blocked ?? "Saved as a draft; a second finance person reviews and posts it."}</span>
      {error && <span className="text-sm text-destructive">{error}</span>}
    </div>
  );
}
