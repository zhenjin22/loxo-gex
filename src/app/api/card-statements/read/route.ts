import { NextRequest, NextResponse } from "next/server";
import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { readStatementPdf } from "@/lib/statement-pdf";
import { checkStatement, periodOf, type Check } from "@/lib/card-statement";

// One statement per request. A scanned 6-page statement takes the model a
// minute or two to read; the browser calls again (with more care) if the
// totals do not agree the first time.
export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  if (!isFinance(profile as Profile)) return NextResponse.json({ error: "Finance role required" }, { status: 403 });

  let id: string | undefined;
  try {
    ({ id } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!id) return NextResponse.json({ error: "id is required" }, { status: 400 });

  const { data: imp } = await supabase.from("card_statement_imports").select("*").eq("id", id).single();
  if (!imp) return NextResponse.json({ error: "Statement not found" }, { status: 404 });
  if (imp.status === "imported") return NextResponse.json({ error: "Already imported" }, { status: 409 });

  const { data: file, error: dlErr } = await supabase.storage.from("statements").download(imp.file_path);
  if (dlErr || !file) return NextResponse.json({ error: dlErr?.message ?? "File not found" }, { status: 404 });
  const bytes = Buffer.from(await file.arrayBuffer());

  const previousFailures = ((imp.checks ?? []) as Check[]).filter((c) => !c.ok);
  const read = await readStatementPdf({
    bytes,
    filename: imp.source_filename,
    previousFailures: imp.status === "mismatch" ? previousFailures : undefined,
  });

  if (!read.ok) {
    await supabase
      .from("card_statement_imports")
      .update({ status: "failed", error: read.error, attempts: imp.attempts + 1 })
      .eq("id", id);
    return NextResponse.json({ error: read.error }, { status: 422 });
  }

  const s = read.data;
  const result = checkStatement(s);
  const total = s.cards.reduce((t, c) => t + Math.round(c.card_total * 100), 0);
  const { error } = await supabase
    .from("card_statement_imports")
    .update({
      extracted: s,
      extraction_model: read.model,
      attempts: imp.attempts + 1,
      checks: result.checks,
      statement_date: s.statement_date || imp.statement_date,
      period: s.statement_date ? periodOf(s.statement_date) : imp.period,
      card_account: s.card_account,
      previous_balance_cents: Math.round(s.previous_balance * 100),
      payments_cents: Math.round(s.payments * 100),
      total_cents: total,
      status: result.ok ? "read" : "mismatch",
      error: result.warnings.length ? result.warnings.join("\n") : null,
    })
    .eq("id", id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json({ ok: result.ok, checks: result.checks, warnings: result.warnings, attempts: imp.attempts + 1 });
}
