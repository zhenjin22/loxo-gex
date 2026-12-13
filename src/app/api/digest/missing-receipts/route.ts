import { NextRequest, NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/server";
import { buildMissingReceiptsDigest, weekOf } from "@/lib/digest";

// Weekly missing-receipts digest as an RSS feed, for a standard Power
// Automate flow ("When a feed item is published" → send an email from
// invoice@loxo.ch). One item per week, published Monday 06:00 UTC; no item
// when nothing is missing. ?format=html shows the same content in a browser.
export const dynamic = "force-dynamic";

const xml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function GET(req: NextRequest) {
  const token = req.nextUrl.searchParams.get("token") ?? "";
  const admin = createAdminClient();
  const { data: secret } = await admin.from("app_secrets").select("value").eq("key", "digest_token").maybeSingle();
  const expected = Buffer.from(secret?.value ?? "");
  const given = Buffer.from(token);
  if (!secret?.value || expected.length !== given.length || !timingSafeEqual(expected, given)) {
    return new NextResponse("Not found", { status: 404 });
  }

  const appUrl = req.nextUrl.origin;
  const digest = await buildMissingReceiptsDigest(admin, appUrl);

  if (req.nextUrl.searchParams.get("format") === "html") {
    return new NextResponse(`<!doctype html><meta charset="utf-8"><body style="font-family:sans-serif">${digest.html}</body>`, {
      headers: { "Content-Type": "text/html; charset=utf-8" },
    });
  }

  const { monday, label } = weekOf();
  const item =
    digest.lines + digest.receipts > 0
      ? `<item>
  <title>${xml(`Missing card receipts ${label}: ${digest.lines} lines, CHF ${(digest.cents / 100).toFixed(2)}`)}</title>
  <link>${appUrl}/reconcile</link>
  <guid isPermaLink="false">loxo-missing-receipts-${label}</guid>
  <pubDate>${monday.toUTCString()}</pubDate>
  <description>${xml(digest.html)}</description>
</item>`
      : "";
  const body = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"><channel>
<title>LOXO missing receipts</title>
<link>${appUrl}</link>
<description>Weekly list of card payments without receipt</description>
${item}
</channel></rss>`;
  return new NextResponse(body, { headers: { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "no-store" } });
}
