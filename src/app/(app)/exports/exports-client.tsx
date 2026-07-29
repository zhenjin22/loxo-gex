"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label, Select } from "@/components/ui/input";
import { Download, FolderArchive } from "lucide-react";
import { currentPeriod } from "@/lib/utils";
import type { ExportModule } from "@/lib/export";

export function ExportsClient({
  periods,
  counts,
}: {
  periods: string[];
  counts: Record<string, { purchases: number; lines: number; claim_lines: number }>;
}) {
  const list = periods.length > 0 ? periods : [currentPeriod()];
  const [period, setPeriod] = useState(list[0]);
  const [module, setModule] = useState<ExportModule>("combined");

  const c = counts[period] ?? { purchases: 0, lines: 0, claim_lines: 0 };
  const rowCount =
    module === "purchase"
      ? c.purchases
      : module === "card"
      ? c.lines
      : module === "expense"
      ? c.claim_lines
      : c.purchases + c.lines + c.claim_lines;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-4">
        <div className="space-y-1.5">
          <Label>Period</Label>
          <Select value={period} onChange={(e) => setPeriod(e.target.value)}>
            {list.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label>Module</Label>
          <Select value={module} onChange={(e) => setModule(e.target.value as any)}>
            <option value="combined">Combined</option>
            <option value="purchase">Purchases only</option>
            <option value="card">Card lines only</option>
            <option value="expense">Employee expenses only</option>
          </Select>
        </div>
      </div>
      <p className="text-sm">
        {period}: {c.purchases} closed purchase(s) · {c.lines} card line(s) · {c.claim_lines}{" "}
        expense-claim line(s) —{" "}
        <span className={rowCount === 0 ? "font-medium text-amber-700" : "font-medium"}>
          {rowCount} row(s)
        </span>{" "}
        in this export.
      </p>
      {rowCount === 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800">
          This export will be empty. Purchases and expense claims only appear after their month is
          closed on the Month close page; card lines appear once a statement is imported for the
          period.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <a href={`/api/export?period=${period}&module=${module}`}>
          <Button>
            <Download className="h-4 w-4" /> Download CSV
          </Button>
        </a>
        <a href={`/api/export/zip?period=${period}&module=${module}`}>
          <Button variant="outline">
            <FolderArchive className="h-4 w-4" /> Download documents ZIP
          </Button>
        </a>
      </div>
      <p className="text-xs text-muted-foreground">
        Purchases are included once their month is closed (accounting period stamped). Card lines
        export for any imported statement of the period.
      </p>
    </div>
  );
}
