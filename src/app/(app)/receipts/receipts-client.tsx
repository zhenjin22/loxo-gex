"use client";

import { Fragment, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  dismissReceipt,
  linkReceipt,
  registerUploads,
  rematchNow,
  retryReceipt,
  unlinkReceipt,
  deleteReceipt,
  type UploadedFile,
} from "@/lib/actions/receipts";
import type { CandidateLine } from "@/lib/matching";
import { filesFromDrop } from "@/lib/file-drop";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Dialog } from "@/components/ui/dialog";
import { Input, Label, Textarea } from "@/components/ui/input";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { DocLink } from "@/components/doc-link";
import { formatCents } from "@/lib/money";
import { cn, formatDate } from "@/lib/utils";
import {
  ChevronDown,
  ChevronRight,
  FileUp,
  FolderUp,
  Link2,
  RefreshCw,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";

type Receipt = {
  id: string;
  original_filename: string;
  file_path: string;
  status: string;
  uploaded_at: string;
  extracted: any;
  suggested_type: { name: string } | null;
  matched_line_id: string | null;
  match_score: number | null;
  match_reason: string | null;
  candidates: { line_id: string; score: number; reason: string }[] | null;
  auto_matched: boolean;
  dismiss_reason: string | null;
  error: string | null;
  uploader: { full_name: string } | null;
};

const NEEDS_YOU = ["review", "unmatched", "failed"];
const IN_FLIGHT = ["pending", "processing", "waiting"];

function StatusBadge({ status }: { status: string }) {
  switch (status) {
    case "matched":
      return <Badge variant="green">Matched</Badge>;
    case "review":
      return <Badge variant="amber">Pick a line</Badge>;
    case "unmatched":
      return <Badge variant="destructive">Unmatched</Badge>;
    case "waiting":
      return <Badge variant="secondary">Waiting for statement</Badge>;
    case "failed":
      return <Badge variant="destructive">Unreadable</Badge>;
    case "dismissed":
      return <Badge variant="grey">Dismissed</Badge>;
    case "duplicate":
      return <Badge variant="grey">Duplicate</Badge>;
    case "processing":
      return <Badge variant="secondary">Reading…</Badge>;
    default:
      return <Badge variant="grey">Queued</Badge>;
  }
}

async function sha256(file: File) {
  const buf = await file.arrayBuffer();
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

export function ReceiptsClient({
  receipts,
  openLines,
  coveredUntil,
  finance,
}: {
  receipts: Receipt[];
  openLines: CandidateLine[];
  coveredUntil: string | null;
  finance: boolean;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<"todo" | "waiting" | "done" | "all">("todo");
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [dismissing, setDismissing] = useState<Receipt | null>(null);
  const [dismissReason, setDismissReason] = useState("");
  const [picking, setPicking] = useState<Receipt | null>(null);

  const lineById = useMemo(
    () => new Map(openLines.map((l) => [l.id, l])),
    [openLines]
  );

  const counts = {
    todo: receipts.filter((r) => NEEDS_YOU.includes(r.status)).length,
    waiting: receipts.filter((r) => IN_FLIGHT.includes(r.status)).length,
    done: receipts.filter((r) => ["matched", "dismissed", "duplicate"].includes(r.status)).length,
  };

  // "failed" is an unreadable file; "pending" is one stranded by an interrupted
  // batch. Both need the same thing: another read.
  const retryable = receipts.filter((r) => r.status === "failed" || r.status === "pending");

  const shown = receipts.filter((r) =>
    tab === "todo"
      ? NEEDS_YOU.includes(r.status)
      : tab === "waiting"
      ? IN_FLIGHT.includes(r.status)
      : tab === "done"
      ? ["matched", "dismissed", "duplicate"].includes(r.status)
      : true
  );

  /**
   * Read a batch of already-registered receipts, three at a time. Shared by the
   * upload path and "Retry all" — one file per request, so progress is real and
   * a failure stops that receipt rather than the batch.
   */
  async function processIds(ids: string[]) {
    if (ids.length === 0) return;
    setProgress({ done: 0, total: ids.length });
    // small pool: fast enough for a folder, gentle on the API
    const queue = [...ids];
    const workers = Array.from({ length: Math.min(3, queue.length) }, async () => {
      while (queue.length) {
        const id = queue.shift()!;
        try {
          await fetch("/api/receipts/process", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ receiptId: id }),
          });
        } catch {
          /* row is left pending and can be retried */
        }
        setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
      }
    });
    await Promise.all(workers);
  }

  /** Re-read everything unreadable or stranded, so a bad key costs one click. */
  async function retryAll() {
    if (retryable.length === 0) return;
    setBusy(true);
    setNote(null);
    await processIds(retryable.map((r) => r.id));
    setBusy(false);
    setProgress(null);
    setNote(`${retryable.length} receipt(s) re-read`);
    router.refresh();
  }

  /** Upload → register → read each one. Per-file so progress is real and resumable. */
  async function handleFiles(files: FileList | File[]) {
    // Folders bring .DS_Store and friends along; a directory itself arrives as
    // a zero-byte entry on browsers without the entries API.
    const list = Array.from(files).filter((f) => f.size > 0 && !f.name.startsWith("."));
    if (list.length === 0) return;
    setBusy(true);
    setNote(null);
    setProgress({ done: 0, total: list.length });

    const supabase = createClient();
    const uploaded: UploadedFile[] = [];

    for (const file of list) {
      try {
        const hash = await sha256(file);
        const ym = new Date().toISOString().slice(0, 7);
        const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
        const path = `${ym}/${hash.slice(0, 32)}.${ext}`;
        const { error } = await supabase.storage.from("receipts").upload(path, file, {
          contentType: file.type || "application/octet-stream",
          upsert: true,
        });
        if (error) throw new Error(error.message);
        uploaded.push({
          file_path: path,
          original_filename: file.name,
          file_hash: hash,
          mime_type: file.type || "",
        });
      } catch (e: any) {
        setNote(`${file.name}: ${e.message}`);
      }
      setProgress((p) => (p ? { ...p, done: p.done + 1 } : p));
    }

    const res = await registerUploads(uploaded);
    if (res.error) {
      setBusy(false);
      setProgress(null);
      return setNote(res.error);
    }

    const ids = res.ids ?? [];
    await processIds(ids);

    setBusy(false);
    setProgress(null);
    setNote(
      `${ids.length} receipt(s) read` +
        (res.duplicates ? ` · ${res.duplicates} already uploaded, skipped` : "")
    );
    router.refresh();
  }

  async function run(fn: () => Promise<{ error?: string }>) {
    setBusy(true);
    const res = await fn();
    setBusy(false);
    if (res.error) setNote(res.error);
    else router.refresh();
  }

  const ageDays = (iso: string) => Math.floor((Date.now() - Date.parse(iso)) / 86_400_000);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h1 className="text-2xl font-semibold">Receipt inbox</h1>
          <p className="text-sm text-muted-foreground">
            Drop a whole folder. Each receipt is read and matched to an open card line
            automatically.
            {coveredUntil && ` Statements currently cover transactions up to ${formatDate(coveredUntil)}.`}
          </p>
        </div>
        <div className="flex gap-2">
          {retryable.length > 0 && (
            <Button variant="outline" disabled={busy} onClick={retryAll}>
              <RotateCcw className="h-4 w-4" /> Retry all ({retryable.length})
            </Button>
          )}
          <Button
            variant="outline"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              const res = await rematchNow();
              setBusy(false);
              setNote(
                res.error
                  ? res.error
                  : `Re-checked ${res.considered ?? 0} receipt(s) · ${res.matched ?? 0} matched`
              );
              router.refresh();
            }}
          >
            <RefreshCw className="h-4 w-4" /> Re-check
          </Button>
          <Button disabled={busy} onClick={() => fileRef.current?.click()}>
            <FileUp className="h-4 w-4" /> Add receipts
          </Button>
        </div>
      </div>

      {/* drop zone */}
      <div
        className={cn(
          "rounded-lg border-2 border-dashed p-6 text-center text-sm text-muted-foreground",
          dragging && "border-primary bg-primary/5"
        )}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          // Reads the dropped entries synchronously, then walks any folders.
          void filesFromDrop(e.dataTransfer).then((files) => {
            if (files.length) handleFiles(files);
            else setNote("Nothing to read in that drop.");
          });
        }}
      >
        {progress ? (
          <div className="space-y-2">
            <div>
              Working… {progress.done}/{progress.total}
            </div>
            <div className="mx-auto h-2 w-64 rounded-full bg-muted">
              <div
                className="h-2 rounded-full bg-primary transition-all"
                style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }}
              />
            </div>
          </div>
        ) : (
          <>
            Drop PDFs or photos here — a whole folder at once is fine.
            <div className="mt-1 text-xs">JPEG, PNG, WebP or PDF. HEIC needs converting first.</div>
            <button
              type="button"
              className="mt-2 inline-flex items-center gap-1.5 text-sm text-primary"
              disabled={busy}
              onClick={() => folderRef.current?.click()}
            >
              <FolderUp className="h-4 w-4" /> Select a folder
            </button>
          </>
        )}
      </div>
      <input
        ref={fileRef}
        type="file"
        multiple
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />
      {/* webkitdirectory is non-standard but is what every browser implements */}
      <input
        ref={folderRef}
        type="file"
        multiple
        className="hidden"
        {...({ webkitdirectory: "", directory: "" } as any)}
        onChange={(e) => e.target.files && handleFiles(e.target.files)}
      />

      {note && <p className="text-sm text-muted-foreground">{note}</p>}

      <div className="flex w-fit gap-1 rounded-md bg-muted p-1 text-sm">
        {(
          [
            ["todo", `Needs you (${counts.todo})`],
            ["waiting", `In progress (${counts.waiting})`],
            ["done", `Done (${counts.done})`],
            ["all", "All"],
          ] as [typeof tab, string][]
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={cn(
              "rounded px-3 py-1.5",
              tab === key ? "bg-background font-medium shadow-sm" : "text-muted-foreground"
            )}
          >
            {label}
          </button>
        ))}
      </div>

      <Table>
        <THead>
          <TR>
            <TH className="w-6" />
            <TH>Merchant</TH>
            <TH className="hidden sm:table-cell">Date</TH>
            <TH className="text-right">Amount</TH>
            {finance && <TH className="hidden md:table-cell">Uploaded by</TH>}
            <TH>Status</TH>
            <TH className="text-right">Action</TH>
          </TR>
        </THead>
        <TBody>
          {shown.map((r) => {
            const isOpen = expanded === r.id;
            const ex = r.extracted ?? {};
            const age = ageDays(r.uploaded_at);
            const stale = age > 45 && !["matched", "dismissed", "duplicate"].includes(r.status);
            return (
              <Fragment key={r.id}>
                <TR className={cn(stale && "bg-amber-50")}>
                  <TD>
                    <button onClick={() => setExpanded(isOpen ? null : r.id)}>
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4" />
                      ) : (
                        <ChevronRight className="h-4 w-4" />
                      )}
                    </button>
                  </TD>
                  <TD>
                    <span className="font-medium">{ex.merchant || r.original_filename}</span>
                    {r.suggested_type && (
                      <span className="ml-1 text-xs text-muted-foreground">
                        · {r.suggested_type.name}
                      </span>
                    )}
                  </TD>
                  <TD className="hidden sm:table-cell">{ex.date ? formatDate(ex.date) : "—"}</TD>
                  <TD className="text-right tabular-nums">
                    {ex.total_cents != null ? formatCents(ex.total_cents, ex.currency) : "—"}
                  </TD>
                  {finance && (
                    <TD className="hidden md:table-cell text-muted-foreground">
                      {r.uploader?.full_name}
                    </TD>
                  )}
                  <TD>
                    <StatusBadge status={r.status} />
                    {stale && (
                      <span className="ml-1 text-xs text-amber-700">{age}d</span>
                    )}
                  </TD>
                  <TD className="text-right">
                    {r.status === "review" && (
                      <Button size="sm" variant="outline" onClick={() => setExpanded(r.id)}>
                        Choose
                      </Button>
                    )}
                    {(r.status === "unmatched" || r.status === "waiting") && (
                      <Button size="sm" variant="outline" onClick={() => setPicking(r)}>
                        <Link2 className="h-3.5 w-3.5" /> Link
                      </Button>
                    )}
                    {(r.status === "failed" || r.status === "pending") && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => run(() => retryReceipt(r.id))}
                      >
                        Retry
                      </Button>
                    )}
                    {r.status === "matched" && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => run(() => unlinkReceipt(r.id))}
                      >
                        Unlink
                      </Button>
                    )}
                  </TD>
                </TR>

                {isOpen && (
                  <TR className="bg-muted/30 hover:bg-muted/30">
                    <TD colSpan={finance ? 7 : 6}>
                      <div className="space-y-3 p-2">
                        <div className="flex flex-wrap items-center gap-3 text-sm">
                          <DocLink bucket="receipts" path={r.file_path} label="View receipt" />
                          <span className="text-muted-foreground">{r.original_filename}</span>
                          {ex.card_last4 && (
                            <span className="text-muted-foreground">card ····{ex.card_last4}</span>
                          )}
                          {ex.vat_rate != null && (
                            <span className="text-muted-foreground">VAT {ex.vat_rate}%</span>
                          )}
                          {r.match_reason && (
                            <span className="text-muted-foreground">· {r.match_reason}</span>
                          )}
                        </div>

                        {r.error && <p className="text-sm text-destructive">{r.error}</p>}
                        {r.dismiss_reason && (
                          <p className="text-sm text-muted-foreground">
                            Dismissed: “{r.dismiss_reason}”
                          </p>
                        )}

                        {r.status === "waiting" && (
                          <p className="text-sm text-muted-foreground">
                            This purchase is later than the last imported transaction, so its
                            statement hasn&apos;t arrived yet. It will attach itself automatically
                            when finance imports the next one — nothing to do.
                          </p>
                        )}

                        {r.status === "review" && (r.candidates ?? []).length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                              Which transaction is this?
                            </div>
                            {(r.candidates ?? []).map((c) => {
                              const l = lineById.get(c.line_id);
                              if (!l) return null;
                              return (
                                <div
                                  key={c.line_id}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-background px-3 py-2 text-sm"
                                >
                                  <span className="min-w-0">
                                    <span className="text-muted-foreground">
                                      {formatDate(l.txn_date)}
                                    </span>{" "}
                                    {l.description}
                                    <span className="ml-1 text-xs text-muted-foreground">
                                      {l.card_label} · {c.reason}
                                    </span>
                                  </span>
                                  <span className="flex items-center gap-2">
                                    <span className="tabular-nums">
                                      {formatCents(l.amount_cents, l.currency)}
                                    </span>
                                    <Button
                                      size="sm"
                                      disabled={busy}
                                      onClick={() => run(() => linkReceipt(r.id, c.line_id))}
                                    >
                                      This one
                                    </Button>
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        <div className="flex flex-wrap gap-2 pt-1">
                          {!["matched", "dismissed"].includes(r.status) && (
                            <>
                              <Button size="sm" variant="outline" onClick={() => setPicking(r)}>
                                <Link2 className="h-3.5 w-3.5" /> Link to another line
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() => {
                                  setDismissing(r);
                                  setDismissReason("");
                                }}
                              >
                                <X className="h-3.5 w-3.5" /> Not a card expense
                              </Button>
                            </>
                          )}
                          {r.status !== "matched" && (
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={busy}
                              onClick={() => {
                                if (confirm("Delete this upload?")) run(() => deleteReceipt(r.id));
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </Button>
                          )}
                        </div>
                      </div>
                    </TD>
                  </TR>
                )}
              </Fragment>
            );
          })}
          {shown.length === 0 && (
            <TR>
              <TD colSpan={finance ? 7 : 6} className="py-8 text-center text-muted-foreground">
                {tab === "todo" ? "Nothing needs you. 🎉" : "Nothing here."}
              </TD>
            </TR>
          )}
        </TBody>
      </Table>

      {/* manual link picker */}
      {picking && (
        <LinkPicker
          receipt={picking}
          lines={openLines}
          onClose={() => setPicking(null)}
          onPick={async (lineId) => {
            await run(() => linkReceipt(picking.id, lineId));
            setPicking(null);
          }}
        />
      )}

      {dismissing && (
        <Dialog open onClose={() => setDismissing(null)} title="Not a card expense">
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {dismissing.extracted?.merchant || dismissing.original_filename}
            </p>
            <div className="space-y-1.5">
              <Label>Why? *</Label>
              <Textarea
                rows={2}
                placeholder="Paid privately / belongs to an expense claim / supplier invoice"
                value={dismissReason}
                onChange={(e) => setDismissReason(e.target.value)}
              />
            </div>
            <Button
              className="w-full"
              disabled={busy || !dismissReason.trim()}
              onClick={async () => {
                await run(() => dismissReceipt(dismissing.id, dismissReason));
                setDismissing(null);
              }}
            >
              Dismiss
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}

function LinkPicker({
  receipt,
  lines,
  onClose,
  onPick,
}: {
  receipt: Receipt;
  lines: CandidateLine[];
  onClose: () => void;
  onPick: (lineId: string) => void;
}) {
  const [q, setQ] = useState("");
  const filtered = lines
    .filter((l) => {
      if (!q.trim()) return true;
      const needle = q.toLowerCase();
      return (
        l.description.toLowerCase().includes(needle) ||
        (l.amount_cents / 100).toFixed(2).includes(needle) ||
        l.txn_date.includes(needle)
      );
    })
    .slice(0, 40);

  return (
    <Dialog open onClose={onClose} title="Link to a card line" className="sm:max-w-2xl">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {receipt.extracted?.merchant || receipt.original_filename}
          {receipt.extracted?.total_cents != null &&
            ` · ${formatCents(receipt.extracted.total_cents, receipt.extracted.currency)}`}
          {receipt.extracted?.date && ` · ${formatDate(receipt.extracted.date)}`}
        </p>
        <Input
          placeholder="Search by description, amount or date…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <div className="max-h-80 space-y-1.5 overflow-y-auto">
          {filtered.map((l) => (
            <button
              key={l.id}
              className="flex w-full items-center justify-between gap-2 rounded-md border p-2.5 text-left text-sm hover:bg-accent"
              onClick={() => onPick(l.id)}
            >
              <span className="min-w-0">
                <span className="block truncate font-medium">{l.description}</span>
                <span className="text-xs text-muted-foreground">
                  {formatDate(l.txn_date)} · {l.card_label}
                </span>
              </span>
              <span className="tabular-nums">{formatCents(l.amount_cents, l.currency)}</span>
            </button>
          ))}
          {filtered.length === 0 && (
            <p className="py-6 text-center text-sm text-muted-foreground">
              No open card lines match.
            </p>
          )}
        </div>
      </div>
    </Dialog>
  );
}
