import { Badge } from "@/components/ui/badge";

export function ImportStatusBadge({ status }: { status: string }) {
  if (status === "imported") return <Badge variant="green">Imported</Badge>;
  if (status === "read") return <Badge variant="default">Totals agree</Badge>;
  if (status === "mismatch") return <Badge variant="amber">Totals disagree</Badge>;
  if (status === "failed") return <Badge variant="destructive">Read failed</Badge>;
  return <Badge variant="grey">Uploaded</Badge>;
}
