// Pure helpers shared by server pages, server actions and client components.
// No "use server" — these must be importable from both sides.

export type ClaimStatus = "draft" | "submitted" | "approved" | "paid" | "closed";
export type ClaimLineKind = "expense" | "mileage";

export const DEFAULT_THRESHOLD_CENTS = 20000; // CHF 200
export const DEFAULT_MILEAGE_RATE_CENTS = 70; // CHF 0.70 / km

export const claimTotalChfCents = (lines: { amount_chf_cents: number }[] | null | undefined) =>
  (lines ?? []).reduce((sum, l) => sum + (l.amount_chf_cents ?? 0), 0);

/** At or above the threshold an explicit approval click is required. */
export const needsApproval = (totalCents: number, thresholdCents: number) =>
  totalCents >= thresholdCents;

/** The single definition of "finance may transfer this money now". */
export const isPayable = (status: ClaimStatus, totalCents: number, thresholdCents: number) =>
  status === "approved" || (status === "submitted" && !needsApproval(totalCents, thresholdCents));

export const chfFromOriginal = (amountCents: number, fxRate: number) =>
  Math.round(amountCents * fxRate);

export const mileageAmountCents = (km: number, rateCentsPerKm: number) =>
  Math.round(km * rateCentsPerKm);
