import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { SpendCharts } from "./charts";
import { formatCents } from "@/lib/money";
import { formatDate } from "@/lib/utils";

export default async function DashboardPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  const p = profile as Profile;
  if (!isFinance(p)) redirect("/");

  const [
    { data: purchases },
    { data: lines },
    { data: threshold },
    { data: audit },
  ] = await Promise.all([
    supabase
      .from("purchases")
      .select(
        "id, vendor_name, invoice_date, amount_gross_cents, amount_net_cents, currency, category, asset_description, asset_useful_life_years, invoice_file_path, expense_type:expense_types(name), creator:profiles!purchases_created_by_fkey(full_name)"
      )
      .order("invoice_date", { ascending: false })
      .limit(1000),
    supabase
      .from("statement_lines")
      .select(
        "id, txn_date, description, amount_cents, currency, status, justification, expense_type:expense_types(name), spender:profiles!statement_lines_spender_id_fkey(full_name), statement:statements(card_id, period)"
      )
      .order("txn_date", { ascending: false })
      .limit(2000),
    supabase.from("settings").select("value").eq("key", "asset_cap_threshold_cents").maybeSingle(),
    p.role === "admin"
      ? supabase
          .from("audit_log")
          .select("id, action, entity, entity_id, at, actor:profiles!audit_log_actor_id_fkey(full_name)")
          .order("at", { ascending: false })
          .limit(40)
      : Promise.resolve({ data: null } as any),
  ]);

  const thresholdCents = Number(threshold?.value ?? 100000);
  const pu = (purchases as any[]) ?? [];
  const ln = (lines as any[]) ?? [];

  // --- missing documents ---
  const missingInvoices = pu.filter((x) => !x.invoice_file_path);
  const noReceiptLines = ln.filter((x) => x.status === "no_receipt");

  // --- possible duplicates ---
  const dupPurchases: [any, any][] = [];
  const sortedPu = [...pu].sort((a, b) => a.invoice_date.localeCompare(b.invoice_date));
  for (let i = 0; i < sortedPu.length; i++) {
    for (let j = i + 1; j < sortedPu.length; j++) {
      const a = sortedPu[i];
      const b = sortedPu[j];
      const days =
        (new Date(b.invoice_date).getTime() - new Date(a.invoice_date).getTime()) / 86400000;
      if (days > 7) break;
      if (
        a.vendor_name.trim().toLowerCase() === b.vendor_name.trim().toLowerCase() &&
        a.amount_gross_cents === b.amount_gross_cents
      )
        dupPurchases.push([a, b]);
    }
  }
  const dupLines: [any, any][] = [];
  const byKey = new Map<string, any[]>();
  for (const l of ln) {
    const key = `${l.txn_date}|${l.amount_cents}`;
    const arr = byKey.get(key) ?? [];
    for (const other of arr) {
      if (other.statement?.card_id !== l.statement?.card_id) dupLines.push([other, l]);
    }
    arr.push(l);
    byKey.set(key, arr);
  }

  // --- asset register ---
  const assets = pu.filter(
    (x) => x.category === "asset" && x.amount_gross_cents >= thresholdCents
  );

  // --- chart data ---
  const byType = new Map<string, number>();
  const byPerson = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const x of pu) {
    byType.set(x.expense_type?.name ?? "Unassigned", (byType.get(x.expense_type?.name ?? "Unassigned") ?? 0) + x.amount_gross_cents);
    byPerson.set(x.creator?.full_name ?? "?", (byPerson.get(x.creator?.full_name ?? "?") ?? 0) + x.amount_gross_cents);
    const m = x.invoice_date.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + x.amount_gross_cents);
  }
  for (const x of ln) {
    if (x.amount_cents <= 0) continue; // ignore credits/refunds in spend charts
    byType.set(x.expense_type?.name ?? "Unassigned", (byType.get(x.expense_type?.name ?? "Unassigned") ?? 0) + x.amount_cents);
    byPerson.set(x.spender?.full_name ?? "Unclaimed", (byPerson.get(x.spender?.full_name ?? "Unclaimed") ?? 0) + x.amount_cents);
    const m = x.txn_date.slice(0, 7);
    byMonth.set(m, (byMonth.get(m) ?? 0) + x.amount_cents);
  }
  const toChart = (m: Map<string, number>, sortByKey = false) =>
    [...m.entries()]
      .map(([name, cents]) => ({ name, chf: Math.round(cents / 100) }))
      .sort((a, b) => (sortByKey ? a.name.localeCompare(b.name) : b.chf - a.chf))
      .slice(0, 12);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Review dashboard</h1>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Missing documents</CardTitle>
            <CardDescription>
              {missingInvoices.length} purchase(s) without invoice · {noReceiptLines.length} card
              line(s) without receipt
            </CardDescription>
          </CardHeader>
          <CardContent className="max-h-72 space-y-1.5 overflow-y-auto text-sm">
            {missingInvoices.map((x) => (
              <div key={x.id} className="flex justify-between gap-2">
                <Link href={`/purchases/${x.id}`} className="min-w-0 truncate hover:underline">
                  {x.vendor_name} <span className="text-muted-foreground">({x.creator?.full_name})</span>
                </Link>
                <span className="tabular-nums">{formatCents(x.amount_gross_cents, x.currency)}</span>
              </div>
            ))}
            {noReceiptLines.map((x) => (
              <div key={x.id} className="flex justify-between gap-2 text-amber-800">
                <span className="min-w-0 truncate">
                  {formatDate(x.txn_date)} · {x.description} — “{x.justification}”
                </span>
                <span className="tabular-nums">{formatCents(x.amount_cents, x.currency)}</span>
              </div>
            ))}
            {missingInvoices.length === 0 && noReceiptLines.length === 0 && (
              <p className="text-muted-foreground">Everything documented. 🎉</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Possible duplicates</CardTitle>
            <CardDescription>
              same vendor+amount ≤ 7 days (purchases) · same amount+date across cards (lines)
            </CardDescription>
          </CardHeader>
          <CardContent className="max-h-72 space-y-1.5 overflow-y-auto text-sm">
            {dupPurchases.map(([a, b]) => (
              <div key={a.id + b.id}>
                <span className="font-medium">{a.vendor_name}</span> ·{" "}
                {formatCents(a.amount_gross_cents, a.currency)} on {formatDate(a.invoice_date)} and{" "}
                {formatDate(b.invoice_date)}
              </div>
            ))}
            {dupLines.map(([a, b]) => (
              <div key={a.id + b.id}>
                <span className="font-medium">{formatCents(a.amount_cents, a.currency)}</span> on{" "}
                {formatDate(a.txn_date)}: “{a.description}” vs “{b.description}” (different cards)
              </div>
            ))}
            {dupPurchases.length === 0 && dupLines.length === 0 && (
              <p className="text-muted-foreground">No suspicious pairs found.</p>
            )}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Fixed-asset register</CardTitle>
          <CardDescription>
            Asset purchases ≥ {formatCents(thresholdCents, "CHF")}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>Date</TH>
                <TH>Description</TH>
                <TH>Vendor</TH>
                <TH className="text-right">Gross</TH>
                <TH className="text-right">Useful life</TH>
              </TR>
            </THead>
            <TBody>
              {assets.map((x) => (
                <TR key={x.id}>
                  <TD>{formatDate(x.invoice_date)}</TD>
                  <TD>{x.asset_description ?? "—"}</TD>
                  <TD>{x.vendor_name}</TD>
                  <TD className="text-right tabular-nums">
                    {formatCents(x.amount_gross_cents, x.currency)}
                  </TD>
                  <TD className="text-right">{x.asset_useful_life_years ?? "—"} y</TD>
                </TR>
              ))}
              {assets.length === 0 && (
                <TR>
                  <TD colSpan={5} className="py-6 text-center text-muted-foreground">
                    No capitalizable assets recorded.
                  </TD>
                </TR>
              )}
            </TBody>
          </Table>
        </CardContent>
      </Card>

      <SpendCharts
        byType={toChart(byType)}
        byPerson={toChart(byPerson)}
        byMonth={toChart(byMonth, true)}
      />

      {audit && (
        <Card>
          <CardHeader>
            <CardTitle>Audit log</CardTitle>
            <CardDescription>Latest 40 mutations (admin)</CardDescription>
          </CardHeader>
          <CardContent>
            <Table>
              <THead>
                <TR>
                  <TH>When</TH>
                  <TH>Who</TH>
                  <TH>Action</TH>
                  <TH>Entity</TH>
                </TR>
              </THead>
              <TBody>
                {(audit as any[]).map((a) => (
                  <TR key={a.id}>
                    <TD className="whitespace-nowrap">{new Date(a.at).toLocaleString("de-CH")}</TD>
                    <TD>{a.actor?.full_name ?? "system"}</TD>
                    <TD>{a.action}</TD>
                    <TD className="text-muted-foreground">
                      {a.entity} <span className="font-mono text-xs">{a.entity_id?.slice(0, 8)}</span>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
