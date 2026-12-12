"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";
import type { Entity } from "@/lib/ledger";

const TABS = [
  { href: "/ledger", label: "Trial balance" },
  { href: "/ledger/journal", label: "Journal" },
  { href: "/ledger/periods", label: "Periods" },
  { href: "/ledger/abaninja", label: "AbaNinja parallel run" },
  { href: "/timesheets", label: "Timesheets" },
];

/** Tabs for the books, plus the company switcher (kept in ?e=SA|GMBH). */
export function BooksNav({ entities }: { entities: Entity[] }) {
  const path = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const e = params.get("e") ?? entities[0]?.code ?? "";
  const active = (href: string) => (href === "/ledger" ? path === "/ledger" || path.startsWith("/ledger/account") : path.startsWith(href));

  return (
    <div className="mb-6 flex flex-wrap items-center gap-3 border-b pb-3">
      <nav className="flex flex-wrap gap-1 text-sm">
        {TABS.map((t) => (
          <Link
            key={t.href}
            href={`${t.href}?e=${e}`}
            className={cn(
              "rounded-md px-3 py-1.5 font-medium",
              active(t.href) ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-accent hover:text-foreground"
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>
      <div className="ml-auto flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">Company</span>
        <select
          className="h-8 rounded-md border bg-background px-2"
          value={e}
          onChange={(ev) => {
            const next = new URLSearchParams(params.toString());
            next.set("e", ev.target.value);
            router.push(`${path}?${next.toString()}`);
          }}
        >
          {entities.map((x) => (
            <option key={x.code} value={x.code}>
              {x.name} ({x.base_currency})
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}
