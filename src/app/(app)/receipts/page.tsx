import { createClient, isFinance, type Profile } from "@/lib/supabase/server";
import { openLines, statementCoverage } from "@/lib/receipt-pipeline";
import { ReceiptsClient } from "./receipts-client";

export default async function ReceiptsPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [{ data: profile }, { data: receipts }, lines, coverage] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user!.id).single(),
    supabase
      .from("receipt_uploads")
      .select(
        "*, uploader:profiles!receipt_uploads_uploaded_by_fkey(full_name), suggested_type:expense_types(name)"
      )
      .order("uploaded_at", { ascending: false })
      .limit(400),
    openLines(supabase),
    statementCoverage(supabase),
  ]);

  return (
    <ReceiptsClient
      receipts={(receipts as any[]) ?? []}
      openLines={lines}
      coveredUntil={coverage.overall}
      finance={isFinance(profile as Profile)}
    />
  );
}
