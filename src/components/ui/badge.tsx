import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "default" | "secondary" | "destructive" | "outline" | "green" | "amber" | "grey";

const variants: Record<Variant, string> = {
  default: "border-transparent bg-primary text-primary-foreground",
  secondary: "border-transparent bg-secondary text-secondary-foreground",
  destructive: "border-transparent bg-destructive text-destructive-foreground",
  outline: "text-foreground",
  green: "border-transparent bg-green-100 text-green-800",
  amber: "border-transparent bg-amber-100 text-amber-800",
  grey: "border-transparent bg-gray-100 text-gray-600",
};

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: Variant }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium whitespace-nowrap",
        variants[variant],
        className
      )}
      {...props}
    />
  );
}

export function LineStatusBadge({ status }: { status: string }) {
  if (status === "matched") return <Badge variant="green">Matched</Badge>;
  if (status === "no_receipt") return <Badge variant="amber">No receipt</Badge>;
  return <Badge variant="grey">Unmatched</Badge>;
}

export function ClaimStatusBadge({
  status,
  needsApproval,
}: {
  status: string;
  needsApproval?: boolean;
}) {
  if (status === "submitted")
    return <Badge variant="amber">{needsApproval ? "Needs approval" : "To pay"}</Badge>;
  if (status === "approved") return <Badge variant="default">Approved</Badge>;
  if (status === "paid") return <Badge variant="green">Paid</Badge>;
  if (status === "closed") return <Badge variant="secondary">Closed</Badge>;
  return <Badge variant="grey">Draft</Badge>;
}

export function PurchaseStatusBadge({ status }: { status: string }) {
  if (status === "paid") return <Badge variant="green">Paid</Badge>;
  if (status === "closed") return <Badge variant="secondary">Closed</Badge>;
  return <Badge variant="grey">Open</Badge>;
}
