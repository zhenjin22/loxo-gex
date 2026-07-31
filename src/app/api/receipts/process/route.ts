import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { processReceipt } from "@/lib/receipt-pipeline";

// One receipt per request: a batch of 30 would blow any serverless limit, and
// per-file requests give the UI real progress and a natural resume point.
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  let receiptId: string | undefined;
  try {
    ({ receiptId } = await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid body" }, { status: 400 });
  }
  if (!receiptId) return NextResponse.json({ error: "receiptId is required" }, { status: 400 });

  // RLS scopes everything below to what this user may see, so a cardholder can
  // only ever match against their own card's lines.
  const result = await processReceipt(supabase, receiptId, user.id);
  return NextResponse.json(result, { status: result.error ? 422 : 200 });
}
