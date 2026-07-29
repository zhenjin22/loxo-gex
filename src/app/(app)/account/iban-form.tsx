"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { saveMyPaymentIban } from "@/lib/actions/reimbursements";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { isValidIban, formatIban } from "@/lib/iban";

export function IbanForm({ iban }: { iban: string }) {
  const router = useRouter();
  const [value, setValue] = useState(iban ? formatIban(iban) : "");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  const stripped = value.replace(/\s/g, "").toUpperCase();
  const ok = !stripped || isValidIban(stripped);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="payout-iban">Payout IBAN</Label>
        <Input
          id="payout-iban"
          placeholder="CH93 0076 2011 6238 5295 7"
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setDone(false);
            setError(null);
          }}
          className={value && !ok ? "border-destructive" : ""}
        />
        {value && !ok && <p className="text-xs text-destructive">Invalid IBAN checksum</p>}
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {done && <p className="text-sm text-green-700">Payout account saved.</p>}
      <Button
        disabled={busy || !ok}
        onClick={async () => {
          setBusy(true);
          setError(null);
          const res = await saveMyPaymentIban(stripped);
          setBusy(false);
          if (res.error) setError(res.error);
          else {
            setDone(true);
            setValue(stripped ? formatIban(stripped) : "");
            router.refresh();
          }
        }}
      >
        {busy ? "Saving…" : "Save payout account"}
      </Button>
    </div>
  );
}
