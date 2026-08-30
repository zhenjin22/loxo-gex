"use client";

import { useRef, useState } from "react";
import { Camera, FileUp } from "lucide-react";
import { cn } from "@/lib/utils";
import { dropHasDirectory } from "@/lib/file-drop";

/**
 * Drag-drop + tap-to-browse + mobile camera capture file picker.
 * Selection only — the parent uploads via uploadDocument().
 */
export function FilePick({
  file,
  onFile,
  className,
}: {
  file: File | null;
  onFile: (f: File | null) => void;
  className?: string;
}) {
  const browseRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <div className={className}>
      <div
        className={cn(
          "flex flex-col items-center justify-center gap-1 rounded-md border-2 border-dashed p-4 text-center text-sm text-muted-foreground cursor-pointer",
          dragging && "border-primary bg-primary/5"
        )}
        onClick={() => browseRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          // A dropped folder arrives as a zero-byte entry named after the
          // folder — accepting it silently uploads nothing.
          if (dropHasDirectory(e.dataTransfer)) {
            return setError("That is a folder. Drop a single file here.");
          }
          const f = e.dataTransfer.files?.[0];
          if (f) {
            setError(null);
            onFile(f);
          }
        }}
      >
        <FileUp className="h-5 w-5" />
        {file ? (
          <span className="font-medium text-foreground break-all">{file.name}</span>
        ) : (
          <span>Drop PDF/image here or tap to browse</span>
        )}
      </div>
      {error && <p className="mt-2 text-sm text-destructive">{error}</p>}
      <button
        type="button"
        className="mt-2 inline-flex items-center gap-1.5 text-sm text-primary sm:hidden"
        onClick={() => cameraRef.current?.click()}
      >
        <Camera className="h-4 w-4" /> Take photo
      </button>
      <input
        ref={browseRef}
        type="file"
        accept="application/pdf,image/*"
        className="hidden"
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
      <input
        ref={cameraRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => onFile(e.target.files?.[0] ?? null)}
      />
    </div>
  );
}

/** Uploads to `<bucket>/YYYY-MM/<random>.<ext>` and returns the storage path. */
export async function uploadDocument(
  supabase: ReturnType<typeof import("@/lib/supabase/client").createClient>,
  bucket: "invoices" | "receipts",
  file: File
): Promise<string> {
  const ym = new Date().toISOString().slice(0, 7);
  const ext = (file.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
  const path = `${ym}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    contentType: file.type || "application/octet-stream",
  });
  if (error) throw new Error(`Upload failed: ${error.message}`);
  return path;
}
