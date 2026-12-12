"use client";

import { isErr } from "@/lib/result";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { importAbaNinja, createOpeningFromAbaNinja } from "@/lib/actions/imports";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function AbaUpload({ entityId }: { entityId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; warnings?: string[] } | null>(null);

  async function submit(form: FormData) {
    setBusy(true);
    setMsg(null);
    form.set("entity_id", entityId);
    const res = await importAbaNinja(form);
    setBusy(false);
    if (isErr(res)) return setMsg({ ok: false, text: res.error });
    setMsg({
      ok: true,
      text: `Imported ${res.accounts} accounts and ${res.lines} lines.` + (res.newAccounts ? ` ${res.newAccounts} account(s) added to the chart.` : ""),
      warnings: res.warnings,
    });
    router.refresh();
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Import an AbaNinja export</CardTitle>
        <CardDescription>AbaNinja → Comptabilité → Extraits de compte → all accounts → Excel. The same file is never imported twice.</CardDescription>
      </CardHeader>
      <CardContent>
        <form action={submit} className="flex flex-wrap items-end gap-3">
          <div><Label htmlFor="f">Excel file (.xlsx)</Label><Input id="f" name="file" type="file" accept=".xlsx" required /></div>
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

export function OpeningButton({ importId, entityCode, defaultDate }: { importId: string; entityCode: string; defaultDate: string }) {
  const router = useRouter();
  const [date, setDate] = useState(defaultDate);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div><Label htmlFor="od">Opening balance date</Label><Input id="od" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
      <Button
        variant="outline"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          const res = await createOpeningFromAbaNinja(importId, date);
          setBusy(false);
          if (isErr(res)) return setError(res.error);
          router.push(`/ledger/journal/${res.id}?e=${entityCode}`);
        }}
      >
        Draft opening-balance entry from AbaNinja
      </Button>
      {error && <span className="text-sm text-destructive">{error}</span>}
    </div>
  );
}
