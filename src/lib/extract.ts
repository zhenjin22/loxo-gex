// Reads a receipt (PDF or photo) into structured fields using Claude.
// Server-only: needs ANTHROPIC_API_KEY and the service-role storage client.

import Anthropic from "@anthropic-ai/sdk";
import type { ExtractedReceipt } from "@/lib/matching";

export const EXTRACTION_MODEL = "claude-opus-5";

/** Claude accepts these image types. HEIC (iPhone/Mac) is NOT among them. */
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;

// Structured outputs: no minLength/maximum/etc (unsupported), every object
// closed with additionalProperties:false, nullables via anyOf.
const nullable = (t: string) => ({ anyOf: [{ type: t }, { type: "null" }] });

const RECEIPT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "merchant",
    "date",
    "total_cents",
    "currency",
    "vat_rate",
    "vat_cents",
    "vat_lines",
    "card_last4",
    "doc_type",
    "expense_type_name",
    "confidence",
  ],
  properties: {
    merchant: { ...nullable("string"), description: "Merchant/supplier name as printed" },
    date: { ...nullable("string"), description: "Purchase date, strictly YYYY-MM-DD" },
    total_cents: {
      ...nullable("integer"),
      description: "Total actually paid, including VAT, in minor units (CHF 12.50 -> 1250)",
    },
    currency: { ...nullable("string"), description: "ISO 4217 code, e.g. CHF, EUR, USD" },
    vat_rate: { ...nullable("number"), description: "VAT percentage, e.g. 8.1, 2.6, 3.8, 0" },
    vat_cents: { ...nullable("integer"), description: "Total VAT amount in minor units (all rates together)" },
    vat_lines: {
      type: "array",
      description:
        "The receipt's VAT table: one row per VAT rate printed (e.g. 2.6% and 8.1% on a supermarket receipt). Empty if no VAT is shown.",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["rate", "vat_cents", "gross_cents"],
        properties: {
          rate: { type: "number", description: "VAT percentage of this row, e.g. 2.6 or 8.1" },
          vat_cents: { type: "integer", description: "VAT amount of this row in minor units" },
          gross_cents: {
            ...nullable("integer"),
            description: "Amount including VAT taxed at this rate, in minor units, if printed",
          },
        },
      },
    },
    card_last4: {
      ...nullable("string"),
      description: "Last 4 digits of the card, only if printed on the document",
    },
    doc_type: { type: "string", enum: ["receipt", "invoice", "other"] },
    expense_type_name: {
      ...nullable("string"),
      description: "Exactly one name from the provided list, or null if none fits",
    },
    confidence: { type: "number", description: "0 to 1, your confidence in these values" },
  },
} as const;

const SYSTEM = `You extract structured data from expense receipts and invoices for a Swiss company's credit-card reconciliation.

Rules:
- total_cents is the amount ACTUALLY CHARGED, including VAT, tip and service. If the document shows both a subtotal and a total, take the total. Never take a line item.
- Amounts are minor units: CHF 12.50 becomes 1250. Never return a decimal.
- Swiss receipts write thousands as 1'234.50 and some European ones as 1.234,50 — read both correctly.
- date is the purchase/issue date, never a due date or a printing date.
- card_last4 only when the document actually prints card digits; otherwise null.
- Return null for anything you cannot read confidently. A null is far better than a guess: a wrong amount silently attaches this receipt to the wrong transaction.
- If the document is not a receipt or invoice at all, set doc_type to "other" and leave the money fields null.
- VAT: copy the receipt's VAT table into vat_lines, one row per rate. vat_cents is their sum. vat_rate is the rate when there is only one, null when there are several.
- confidence reflects how sure you are of total_cents and date specifically.`;

export type ExtractionResult =
  | { ok: true; data: ExtractedReceipt; expenseTypeName: string | null; model: string }
  | { ok: false; error: string };

export async function extractReceipt(input: {
  bytes: Buffer;
  mimeType: string;
  filename: string;
  expenseTypeNames: string[];
}): Promise<ExtractionResult> {
  if (!process.env.ANTHROPIC_API_KEY) {
    return { ok: false, error: "ANTHROPIC_API_KEY is not configured" };
  }

  const mime = (input.mimeType || "").toLowerCase();
  const isPdf = mime === "application/pdf" || input.filename.toLowerCase().endsWith(".pdf");
  const isImage = (IMAGE_TYPES as readonly string[]).includes(mime);

  if (!isPdf && !isImage) {
    // HEIC is the common case here — iPhone photos dragged off a Mac.
    return {
      ok: false,
      error: /heic|heif/.test(mime)
        ? "HEIC images can't be read. Export as JPEG, or upload from the phone (iOS converts on upload)."
        : `Unsupported file type "${mime || "unknown"}". Use PDF, JPEG, PNG or WebP.`,
    };
  }

  // Identity-linked API keys must name the workspace the request acts in;
  // plain workspace keys ignore the header, so it is safe to always send when set.
  const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID;
  const client = new Anthropic(
    workspaceId ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } } : {}
  );
  const base64 = input.bytes.toString("base64");

  const documentBlock = isPdf
    ? ({
        type: "document" as const,
        source: { type: "base64" as const, media_type: "application/pdf" as const, data: base64 },
      })
    : ({
        type: "image" as const,
        source: { type: "base64" as const, media_type: mime as any, data: base64 },
      });

  const typeList = input.expenseTypeNames.length
    ? `\n\nClassify the expense as exactly one of these names, copied verbatim, or null if none fits:\n${input.expenseTypeNames.map((n) => `- ${n}`).join("\n")}`
    : "";

  try {
    const response = await client.messages.create({
      model: EXTRACTION_MODEL,
      max_tokens: 8000, // headroom: thinking is on by default and counts toward this
      system: [
        {
          type: "text",
          text: SYSTEM + typeList,
          cache_control: { type: "ephemeral" }, // stable across every receipt
        },
      ],
      output_config: {
        format: { type: "json_schema", schema: RECEIPT_SCHEMA as any },
        effort: "low", // extraction is reading, not reasoning
      },
      messages: [
        {
          role: "user",
          content: [documentBlock, { type: "text", text: "Extract the fields from this document." }],
        },
      ],
    } as any);

    if (response.stop_reason === "refusal") {
      return { ok: false, error: "The document was declined by safety classifiers." };
    }

    const text = response.content.find((b: any) => b.type === "text") as any;
    if (!text?.text) return { ok: false, error: "Empty response from the model" };

    const raw = JSON.parse(text.text) as ExtractedReceipt & { expense_type_name: string | null };

    return {
      ok: true,
      model: EXTRACTION_MODEL,
      expenseTypeName: raw.expense_type_name ?? null,
      data: {
        merchant: raw.merchant ?? null,
        date: normalizeDate(raw.date),
        total_cents: normalizeCents(raw.total_cents),
        currency: raw.currency ? String(raw.currency).toUpperCase().slice(0, 3) : null,
        vat_rate: raw.vat_rate ?? null,
        vat_cents: normalizeCents(raw.vat_cents),
        vat_lines: (Array.isArray((raw as any).vat_lines) ? (raw as any).vat_lines : [])
          .map((v: any) => ({
            rate: Number(v.rate),
            vat_cents: normalizeCents(v.vat_cents) ?? 0,
            gross_cents: normalizeCents(v.gross_cents),
          }))
          .filter((v: any) => v.rate > 0 && v.vat_cents !== 0),
        card_last4: raw.card_last4 ? String(raw.card_last4).replace(/\D/g, "").slice(-4) : null,
        doc_type: raw.doc_type ?? null,
        confidence: raw.confidence ?? null,
      },
    };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? "Extraction failed" };
  }
}

function normalizeDate(d: unknown): string | null {
  if (typeof d !== "string") return null;
  const m = d.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
}

function normalizeCents(v: unknown): number | null {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.abs(Math.round(n));
}
