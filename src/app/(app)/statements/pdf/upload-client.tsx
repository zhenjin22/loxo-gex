"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { registerStatementPdf } from "@/lib/actions/card-statements";
import { Button } from "@/components/ui/button";
import { Upload } from "lucide-react";

async function sha256(file: File) {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/** Reads a registered statement; reads once more, with more care, if the totals disagree. */
export async function readStatement(id: string, onStep: (s: string) => void) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    onStep(attempt === 1 ? "Reading the statement (1–3 minutes)…" : "Totals did not agree — reading again more carefully…");
    const res = await fetch("/api/card-statements/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id }),
    });
    const body = await res.json().catch(() => ({ error: `HTTP ${res.status}` }));
    if (!res.ok) throw new Error(body.error ?? `HTTP ${res.status}`);
    if (body.ok) return true;
  }
  return false;
}

export function UploadStatement() {
  const router = useRouter();
  const [step, setStep] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function onFile(file: File | null) {
    if (!file) return;
    setError(null);
    try {
      if (!file.name.toLowerCase().endsWith(".pdf")) throw new Error("Choose the statement PDF");
      setStep("Uploading…");
      const hash = await sha256(file);
      const path = `${new Date().getFullYear()}/${hash}.pdf`;
      const supabase = createClient();
      const { error: upErr } = await supabase.storage
        .from("statements")
        .upload(path, file, { contentType: "application/pdf", upsert: false });
      if (upErr && !/exists|duplicate/i.test(upErr.message)) throw new Error(upErr.message);

      const reg = await registerStatementPdf({ file_path: path, filename: file.name, sha256: hash, size: file.size });
      if (reg.error !== undefined) throw new Error(reg.error);
      if (!reg.existing) await readStatement(reg.id, setStep);
      router.push(`/statements/pdf/${reg.id}`);
    } catch (e: any) {
      setError(e.message);
      setStep(null);
      router.refresh();
    }
  }

  return (
    <div className="space-y-2">
      <label className="flex cursor-pointer flex-col items-center gap-2 rounded-lg border-2 border-dashed p-8 text-center hover:bg-accent">
        <Upload className="h-6 w-6 text-muted-foreground" />
        <span className="font-medium">{step ?? "Drop or choose the monthly statement PDF"}</span>
        <span className="text-sm text-muted-foreground">
          The whole PDF as received from the bank, all cardholders. Every card total and the statement total are checked
          before anything is imported.
        </span>
        <input
          type="file"
          accept="application/pdf"
          className="hidden"
          disabled={!!step}
          onChange={(e) => onFile(e.target.files?.[0] ?? null)}
        />
      </label>
      {error && <p className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
