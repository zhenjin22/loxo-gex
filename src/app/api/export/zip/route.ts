import { NextRequest, NextResponse } from "next/server";
import JSZip from "jszip";
import { createClient, createAdminClient, isFinance, type Profile } from "@/lib/supabase/server";
import { collectExport, type ExportModule } from "@/lib/export";

const MODULES: ExportModule[] = ["purchase", "card", "expense", "combined"];

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  if (!isFinance(profile as Profile))
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  const period = req.nextUrl.searchParams.get("period") ?? "";
  const rawModule = req.nextUrl.searchParams.get("module") ?? "combined";
  const module: ExportModule = (MODULES as string[]).includes(rawModule)
    ? (rawModule as ExportModule)
    : "combined";
  if (!/^\d{4}-\d{2}$/.test(period))
    return NextResponse.json({ error: "Invalid period" }, { status: 400 });

  const { docs } = await collectExport(period, module);
  const admin = createAdminClient();
  const zip = new JSZip();
  const usedNames = new Set<string>();

  for (const doc of docs) {
    const { data, error } = await admin.storage.from(doc.bucket).download(doc.path);
    if (error || !data) continue;
    let name = doc.zipName;
    let i = 2;
    while (usedNames.has(name)) {
      const dot = doc.zipName.lastIndexOf(".");
      name = `${doc.zipName.slice(0, dot)}_${i}${doc.zipName.slice(dot)}`;
      i++;
    }
    usedNames.add(name);
    zip.file(name, Buffer.from(await data.arrayBuffer()));
  }

  const buf = await zip.generateAsync({ type: "nodebuffer" });
  return new NextResponse(buf as any, {
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${period}_${module}_documents.zip"`,
    },
  });
}
