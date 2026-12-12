import { booksContext } from "@/lib/books";
import { PeriodsClient } from "./periods-client";

export default async function PeriodsPage({ searchParams }: { searchParams: { e?: string; y?: string } }) {
  const { supabase, entity, canWrite, profile } = await booksContext(searchParams.e);
  if (!entity) return null;
  const year = Number(searchParams.y ?? new Date().getFullYear());
  const [{ data: periods }, { data: drafts }, { data: counts }] = await Promise.all([
    supabase.from("fiscal_periods").select("period, status, closed_at, note, closer:profiles!fiscal_periods_closed_by_fkey(full_name)")
      .eq("entity_id", entity.id).like("period", `${year}-%`),
    supabase.from("journal_entries").select("period").eq("entity_id", entity.id).eq("status", "draft").like("period", `${year}-%`),
    supabase.from("journal_entries").select("period").eq("entity_id", entity.id).neq("status", "draft").like("period", `${year}-%`),
  ]);
  const months = Array.from({ length: 12 }, (_, i) => `${year}-${String(i + 1).padStart(2, "0")}`);
  const rows = months.map((m) => {
    const p = (periods ?? []).find((x: any) => x.period === m) as any;
    return {
      period: m,
      status: (p?.status ?? "open") as "open" | "closed",
      closedAt: p?.closed_at ?? null,
      closedBy: p?.closer?.full_name ?? null,
      note: p?.note ?? null,
      drafts: (drafts ?? []).filter((d: any) => d.period === m).length,
      posted: (counts ?? []).filter((d: any) => d.period === m).length,
    };
  });
  return <PeriodsClient entity={entity} year={year} rows={rows} canWrite={canWrite} isAdmin={profile.role === "admin"} />;
}
