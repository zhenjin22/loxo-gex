import { cn } from "@/lib/utils";

/** LOXO chevron mark (inline SVG approximation of the brand logo). */
export function LoxoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 44 28" className={className} aria-hidden="true">
      <polygon points="0,0 9,0 21,14 9,28 0,28 12,14" fill="#1BF07F" />
      <polygon points="15,0 40,0 40,28 15,28 27,14" fill="#0E1E42" />
    </svg>
  );
}

export function LoxoWordmark({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2", className)}>
      <LoxoMark className="h-5 w-auto shrink-0" />
      <span className="text-lg font-extrabold tracking-tight text-[#0E1E42]">
        LOXO <span className="text-[#0AAAAC]">GEX</span>
      </span>
    </span>
  );
}
