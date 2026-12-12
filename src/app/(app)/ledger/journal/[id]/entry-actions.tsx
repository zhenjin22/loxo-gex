"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { deleteDraft, postEntry, reverseEntry } from "@/lib/actions/ledger";
import { today } from "@/lib/ledger";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export function EntryActions({
  id, entityCode, status, blockedByFourEyes,
}: { id: string; entityCode: string; status: string; blockedByFourEyes: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reversing, setReversing] = useState(false);
  const [date, setDate] = useState(today());
  const [reason, setReason] = useState("");

  async function run(fn: () => Promise<{ error?: string }>, after?: () => void) {
    setBusy(true);
    setError(null);
    const res = await fn();
    setBusy(false);
    if (res.error) return setError(res.error);
    after ? after() : router.refresh();
  }

  if (status === "draft") {
    return (
      <div className="flex flex-wrap items-center gap-3 border-t pt-4">
        {blockedByFourEyes ? (
          <p className="text-sm text-muted-foreground">You prepared this entry; another finance person must review and post it.</p>
        ) : (
          <Button disabled={busy} onClick={() => run(() => postEntry(id))}>Review done — post</Button>
        )}
        <Button variant="outline" disabled={busy} onClick={() => run(() => deleteDraft(id), () => router.push(`/ledger/journal?e=${entityCode}`))}>
          Delete draft
        </Button>
        {error && <span className="text-sm text-destructive">{error}</span>}
      </div>
    );
  }

  if (status !== "posted") return null;
  return (
    <div className="space-y-3 border-t pt-4">
      {!reversing ? (
        <Button variant="outline" onClick={() => setReversing(true)}>Reverse this entry…</Button>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div><Label htmlFor="rd">Reversal date</Label><Input id="rd" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <div className="min-w-64 flex-1"><Label htmlFor="rr">Reason (kept in the audit trail)</Label><Input id="rr" value={reason} onChange={(e) => setReason(e.target.value)} /></div>
          <Button variant="destructive" disabled={busy || !reason.trim()} onClick={() => run(() => reverseEntry(id, date, reason))}>Post reversal</Button>
          <Button variant="ghost" onClick={() => setReversing(false)}>Cancel</Button>
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
