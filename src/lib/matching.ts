// Receipt → card line matching. Pure functions, no I/O, no LLM calls:
// re-running the matcher after a statement import is free and instant.
//
// Amount is a GATE, not a score. A line only becomes a candidate if the money
// lines up; everything else only ranks candidates that already passed. A
// receipt attached to the wrong transaction is worse than one left unmatched —
// it corrupts the evidence trail silently — so ambiguity always goes to review.

export type ExtractedReceipt = {
  merchant: string | null;
  date: string | null; // YYYY-MM-DD
  total_cents: number | null;
  currency: string | null;
  vat_rate: number | null;
  vat_cents: number | null;
  /** The receipt's VAT table, one row per rate (Migros: 2.6% food, 8.1% the rest). */
  vat_lines?: { rate: number; vat_cents: number; gross_cents: number | null }[];
  card_last4: string | null;
  doc_type: "receipt" | "invoice" | "other" | null;
  confidence: number | null; // 0..1, the model's own read confidence
};

export type CandidateLine = {
  id: string;
  txn_date: string;
  description: string;
  amount_cents: number;
  currency: string;
  card_last4: string | null;
  card_label: string | null;
  // From the issuer's PDF: what the merchant actually charged, before conversion.
  orig_currency?: string | null;
  orig_amount_cents?: number | null;
};

export type ScoredCandidate = {
  line_id: string;
  score: number;
  reason: string;
  cross_currency: boolean;
};

export type MatchOutcome = {
  decision: "matched" | "review" | "none";
  candidates: ScoredCandidate[];
  reason: string;
};

// ---------- tunables (one place, so real statements can retune them) ----------
export const AMOUNT_EXACT_CENTS = 2; // ±0.02 — rounding only
export const AMOUNT_NEAR_RATIO = 0.02; // ±2% — tips, service charges
export const DATE_EARLY_DAYS = 1; // receipt may post the day before (timezones)
export const DATE_LATE_DAYS = 7; // cards commonly post several days later
export const AUTO_MATCH_MIN = 85; // below this a human decides
export const RUNNER_UP_MAX = 70; // a close second forces review
export const REVIEW_MIN = 50;

const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

/** Bank descriptions are noisy: "SUMUP *CAFE ZURICH", "AMZN Mktp DE*1A2B3". */
const STOPWORDS = new Set([
  "sumup", "paypal", "pp", "sq", "stripe", "amzn", "mktp", "the", "and", "gmbh",
  "sa", "ag", "sarl", "ltd", "inc", "bv", "srl", "co", "com", "card", "payment",
]);

export function tokens(s: string | null | undefined): string[] {
  if (!s) return [];
  return s
    .toLowerCase()
    .replace(/[^a-z0-9äöüéèàç ]+/gi, " ")
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
}

/** Jaccard-ish overlap, weighted toward the shorter (receipt) side. */
export function merchantOverlap(merchant: string | null, description: string): number {
  const a = tokens(merchant);
  const b = tokens(description);
  if (a.length === 0 || b.length === 0) return 0;
  const setB = new Set(b);
  const hits = a.filter((t) => setB.has(t) || b.some((x) => x.startsWith(t) || t.startsWith(x)));
  return hits.length / a.length;
}

/**
 * Score one line against one receipt. Returns null when the line is not a
 * plausible candidate at all (amount gate failed, or the card is wrong).
 */
export function scoreLine(r: ExtractedReceipt, l: CandidateLine): ScoredCandidate | null {
  if (r.total_cents == null || r.total_cents <= 0) return null;

  // A receipt printing a card number that isn't this card is decisive.
  if (r.card_last4 && l.card_last4 && r.card_last4 !== l.card_last4) return null;

  const receiptCur = (r.currency ?? "CHF").toUpperCase();
  // A foreign charge carries its original amount: a USD receipt is compared
  // with the USD the merchant charged, not with the converted CHF.
  const origCur = (l.orig_currency ?? "").trim().toUpperCase();
  const useOrig = !!origCur && origCur === receiptCur && l.orig_amount_cents != null;
  const lineCur = useOrig ? origCur : (l.currency ?? "CHF").trim().toUpperCase();
  const crossCurrency = receiptCur !== lineCur;

  const lineAmount = Math.abs(useOrig ? l.orig_amount_cents! : l.amount_cents);
  const diff = Math.abs(lineAmount - r.total_cents);
  const why: string[] = [];
  let score = 0;

  if (!crossCurrency) {
    if (diff <= AMOUNT_EXACT_CENTS) {
      score += 60;
      why.push("exact amount");
    } else if (diff <= Math.round(r.total_cents * AMOUNT_NEAR_RATIO)) {
      score += 32;
      why.push("amount within 2%");
    } else {
      return null; // amount gate
    }
  } else {
    // The card charged CHF for a foreign receipt; the amounts cannot line up.
    // Such a line is only ever a review suggestion, never an auto-match.
    score += 18;
    why.push(`${receiptCur} receipt vs ${lineCur} charge`);
  }

  // Date: a card posts on or after the purchase.
  if (r.date) {
    const lag = daysBetween(l.txn_date, r.date);
    if (lag >= 0 && lag <= 3) {
      score += 25;
      why.push(lag === 0 ? "same day" : `posted +${lag}d`);
    } else if (lag >= -DATE_EARLY_DAYS && lag <= DATE_LATE_DAYS) {
      score += 14;
      why.push(`posted ${lag >= 0 ? "+" : ""}${lag}d`);
    } else if (lag > DATE_LATE_DAYS && lag <= 30) {
      score += 2;
      why.push(`posted +${lag}d (late)`);
    } else {
      return null; // wrong side of the calendar entirely
    }
  }

  // Merchant name against the bank description.
  const overlap = merchantOverlap(r.merchant, l.description);
  if (overlap >= 0.6) {
    score += 15;
    why.push("merchant matches");
  } else if (overlap >= 0.3) {
    score += 8;
    why.push("merchant partly matches");
  }

  if (r.card_last4 && l.card_last4 && r.card_last4 === l.card_last4) {
    score += 10;
    why.push(`card ····${l.card_last4}`);
  }

  return { line_id: l.id, score, reason: why.join(" · "), cross_currency: crossCurrency };
}

/**
 * Rank every candidate and decide. Auto-match only when one candidate is
 * strong AND no runner-up is close AND the currencies agree.
 */
export function matchReceipt(r: ExtractedReceipt, lines: CandidateLine[]): MatchOutcome {
  const scored = lines
    .map((l) => scoreLine(r, l))
    .filter((c): c is ScoredCandidate => c !== null)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { decision: "none", candidates: [], reason: "No open line with this amount" };
  }

  const [top, runnerUp] = scored;

  if (top.score >= AUTO_MATCH_MIN && !top.cross_currency) {
    if (runnerUp && runnerUp.score > RUNNER_UP_MAX) {
      return {
        decision: "review",
        candidates: scored.slice(0, 5),
        reason: "Two lines fit equally well — pick the right one",
      };
    }
    return { decision: "matched", candidates: scored.slice(0, 5), reason: top.reason };
  }

  if (top.score >= REVIEW_MIN) {
    return { decision: "review", candidates: scored.slice(0, 5), reason: top.reason };
  }

  return { decision: "none", candidates: [], reason: "No convincing line" };
}

/**
 * The statement-cutoff rule. A receipt dated beyond the last transaction we
 * hold for its card hasn't failed to match — its statement simply hasn't been
 * imported yet. Coverage is derived from imported lines, so nothing needs
 * configuring and a changed bank cycle corrects itself.
 */
export function isWaitingForStatement(
  receiptDate: string | null,
  coveredUntil: string | null
): boolean {
  if (!receiptDate) return false; // unreadable date is a human problem, not a waiting one
  if (!coveredUntil) return true; // no statement imported at all for this card
  return receiptDate > coveredUntil;
}
