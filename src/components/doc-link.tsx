"use client";

import { useState } from "react";
import { Check, Copy, ExternalLink } from "lucide-react";
import { getSignedUrl } from "@/lib/actions/purchases";
import { Button } from "@/components/ui/button";

/** Opens a private storage document via a fresh signed URL. */
export function DocLink({
  bucket,
  path,
  label = "View document",
}: {
  bucket: "invoices" | "receipts";
  path: string;
  label?: string;
}) {
  const [loading, setLoading] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={loading}
      onClick={async () => {
        setLoading(true);
        const res = await getSignedUrl(bucket, path);
        setLoading(false);
        if (res.url) window.open(res.url, "_blank");
        else alert(res.error);
      }}
    >
      <ExternalLink className="h-3.5 w-3.5" /> {loading ? "Loading…" : label}
    </Button>
  );
}

export function CopyButton({ value, label }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-mono hover:bg-accent"
      onClick={async () => {
        await navigator.clipboard.writeText(value);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      }}
      title="Copy"
    >
      <span className="max-w-[220px] truncate">{label ?? value}</span>
      {copied ? <Check className="h-3 w-3 text-green-600" /> : <Copy className="h-3 w-3" />}
    </button>
  );
}
