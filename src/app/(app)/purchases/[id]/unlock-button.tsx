"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { unlockPurchase } from "@/lib/actions/purchases";
import { Button } from "@/components/ui/button";

export function UnlockPurchaseButton({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <Button
      variant="destructive"
      size="sm"
      disabled={busy}
      onClick={async () => {
        if (!confirm("Unlock this purchase? The action is audit-logged.")) return;
        setBusy(true);
        const res = await unlockPurchase(id);
        setBusy(false);
        if (res.error) alert(res.error);
        else router.refresh();
      }}
    >
      Unlock
    </Button>
  );
}
