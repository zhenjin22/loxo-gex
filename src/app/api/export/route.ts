import { NextRequest, NextResponse } from "next/server";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { collectExport, toCsv, type ExportModule } from "@/lib/export";

const MODULES: ExportModule[] = ["purchase", "card", "expense", "combined"];

export const dynamic = "force-dynamic";

async function authorize() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  return isFinance(profile as Profile) ? profile : null;
}

export async function GET(req: NextRequest) {
  if (!(await authorize())) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const period = req.nextUrl.searchParams.get("period") ?? "";
  // must be validated, not cast: with inclusion gates an unknown value would
  // silently produce an empty export
  const rawModule = req.nextUrl.searchParams.get("module") ?? "combined";
  const module: ExportModule = (MODULES as string[]).includes(rawModule)
    ? (rawModule as ExportModule)
    : "combined";
  if (!/^\d{4}-\d{2}$/.test(period))
    return NextResponse.json({ error: "Invalid period" }, { status: 400 });

  const { rows } = await collectExport(period, module);
  const csv = toCsv(rows);
  return new NextResponse("\uFEFF" + csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${period}_${module}_abaninja.csv"`,
    },
  });
}
