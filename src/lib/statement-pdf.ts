// Reads a card issuer's monthly statement PDF (BEKB / Viseca Mastercard
// Commercial: one PDF, several cardholders) into structured lines with Claude.
// The scans have an unreliable text layer, so the model reads the pages
// themselves. The result is never trusted on its own: checkStatement() in
// card-statement.ts compares it with every total printed on the statement.
// Server-only: needs ANTHROPIC_API_KEY.

import Anthropic, { toFile } from "@anthropic-ai/sdk";
import type { ReadStatement, Check } from "@/lib/card-statement";

export const STATEMENT_MODEL = "claude-opus-5-5";

// Requests carry the PDF inline up to this size; larger scans go through the Files API.
const INLINE_LIMIT = 18 * 1024 * 1024;

const nullable = (t: string, description: string) => ({ anyOf: [{ type: t }, { type: "null" }], description });

const LINE = {
  type: "object",
  additionalProperties: false,
  required: ["txn_date", "value_date", "merchant", "country", "category", "orig_currency", "orig_amount", "fx_rate", "fee", "amount", "detail"],
  properties: {
    txn_date: { type: "string", description: "Transaction date (Date de transaction), YYYY-MM-DD" },
    value_date: nullable("string", "Booking/value date (Date valeur), YYYY-MM-DD"),
    merchant: { type: "string", description: "Merchant text as printed, including city, e.g. 'ANTHROPIC* CLAUDE TEAM, DUBLIN 4'" },
    country: nullable("string", "ISO-2 country code printed after the merchant, e.g. CH, IE, US"),
    category: nullable("string", "The issuer's category line printed under the merchant, e.g. 'Logiciels informatiques'"),
    orig_currency: nullable("string", "Original currency when the charge was not in CHF (EUR, USD, GBP…); null for CHF charges"),
    orig_amount: nullable("number", "Amount in the original currency, decimal, e.g. 136.00"),
    fx_rate: nullable("number", "Taux de conversion as printed, e.g. 0.84021312"),
    fee: { type: "number", description: "Processing fee (Bearbeitungsgebühr / Frais de traitement 1%) in CHF, 0 if none" },
    amount: {
      type: "number",
      description: "CHF amount in the right-hand 'Montant en CHF' column for this transaction: converted amount plus the fee. Credits/refunds negative.",
    },
    detail: nullable("string", "Extra lines printed under the transaction, e.g. passenger, ticket number, route"),
  },
};

const STATEMENT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["statement_date", "card_account", "previous_balance", "payments", "statement_total", "cards"],
  properties: {
    statement_date: { type: "string", description: "Invoice date (Facture du / Rechnung vom), YYYY-MM-DD" },
    card_account: nullable("string", "Card account number (No du compte de la carte), digits with spaces as printed"),
    previous_balance: { type: "number", description: "Montant total dernier relevé (previous statement total), CHF" },
    payments: { type: "number", description: "Sum of payments received (Votre paiement, merci) as a POSITIVE number, CHF; 0 if none" },
    statement_total: { type: "number", description: "Montant total de la facture (amount due), CHF" },
    cards: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["last4", "holder_name", "card_total", "lines"],
        properties: {
          last4: { type: "string", description: "Last 4 digits of the card number, e.g. '9062'" },
          holder_name: nullable("string", "Cardholder name as printed"),
          card_total: { type: "number", description: "'Total carte … <card number>' for this card, CHF" },
          lines: { type: "array", items: LINE },
        },
      },
    },
  },
} as const;

const SYSTEM = `You transcribe Swiss corporate credit-card statements (BEKB / Viseca Mastercard Commercial and similar) into structured data for bookkeeping.

The document is a scan. Read the page images, not a text layer.

How these statements are laid out:
- One statement covers several cards. Each card section starts with the masked card number and the cardholder ("5474 28XX XXXX 9062 Mastercard Commercial Or, Claudio Panizza") and ends with "Total carte … <card number>". A card can continue over several pages: "Report de la carte" / "Total intermédiaire" lines are carry-forwards and page subtotals, never transactions.
- A transaction is a row with two dates (transaction date, value date) and a merchant. The line under it is the issuer's category. For foreign-currency charges further lines follow: "Taux de conversion <rate> du <date>" and "Bearbeitungsgebühr 1 %" / "Frais de traitement 1 %"; the middle columns then show the original currency and amount, the converted CHF amount and the fee.
- amount is the figure in the right-hand CHF column for the transaction, which already includes the fee. fee is the 1% fee shown on its own line (0 for CHF charges).
- "Montant total dernier relevé" is previous_balance; "Votre paiement. Merci" is a payment (payments, positive); neither belongs to any card.
- Dates are printed DD.MM.YY; return YYYY-MM-DD (26 means 2026).
- Swiss amounts use an apostrophe for thousands: 1'774.70 is 1774.70.

Accuracy matters more than speed. Every card total and the statement total will be checked against the sum of the lines you return, so include every transaction exactly once, in printed order, and copy each digit exactly.`;

export type StatementReadResult =
  | { ok: true; data: ReadStatement; model: string }
  | { ok: false; error: string };

export async function readStatementPdf(input: {
  bytes: Buffer;
  filename: string;
  /** Set on a second attempt: the checks that failed the first time. */
  previousFailures?: Check[];
}): Promise<StatementReadResult> {
  if (!process.env.ANTHROPIC_API_KEY) return { ok: false, error: "ANTHROPIC_API_KEY is not configured" };

  const workspaceId = process.env.ANTHROPIC_WORKSPACE_ID;
  const client = new Anthropic(workspaceId ? { defaultHeaders: { "anthropic-workspace-id": workspaceId } } : {});

  const betas: Anthropic.Beta.AnthropicBeta[] = ["server-side-fallback-2026-07-01"];
  let document: Anthropic.Beta.BetaRequestDocumentBlock;
  let uploadedFileId: string | null = null;
  if (input.bytes.length <= INLINE_LIMIT) {
    document = {
      type: "document",
      source: { type: "base64", media_type: "application/pdf", data: input.bytes.toString("base64") },
    };
  } else {
    const meta = await client.beta.files.upload({
      file: await toFile(input.bytes, input.filename || "statement.pdf", { type: "application/pdf" }),
      betas: ["files-api-2025-04-14"],
    });
    uploadedFileId = meta.id;
    betas.push("files-api-2025-04-14");
    document = { type: "document", source: { type: "file", file_id: meta.id } };
  }

  const retry = input.previousFailures?.length
    ? `\n\nA first reading did not add up. These checks failed (expected = printed total, read = sum of the lines read):\n${input.previousFailures
        .map((c) => `- ${c.label}: printed ${(c.expected_cents / 100).toFixed(2)}, lines summed to ${(c.read_cents / 100).toFixed(2)}`)
        .join("\n")}\nRead the statement again from the start, page by page, and make sure no transaction is missed, duplicated or misread.`
    : "";

  try {
    const stream = client.beta.messages.stream({
      model: STATEMENT_MODEL,
      max_tokens: 64000,
      betas,
      fallbacks: "default",
      system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
      output_config: {
        format: { type: "json_schema", schema: STATEMENT_SCHEMA as any },
        effort: input.previousFailures?.length ? "high" : "medium",
      },
      messages: [
        {
          role: "user",
          content: [document, { type: "text", text: `Transcribe this card statement.${retry}` }],
        },
      ],
    });
    const response = await stream.finalMessage();

    if (response.stop_reason === "refusal") return { ok: false, error: "The statement was declined by safety classifiers." };
    if (response.stop_reason === "max_tokens") return { ok: false, error: "The statement is too long to read in one pass." };

    const text = response.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return { ok: false, error: "Empty response from the model" };
    const data = normalise(JSON.parse(text.text));
    return { ok: true, data, model: response.model };
  } catch (e: any) {
    return { ok: false, error: e?.message ?? "Reading the statement failed" };
  } finally {
    if (uploadedFileId) {
      await client.beta.files.delete(uploadedFileId, { betas: ["files-api-2025-04-14"] }).catch(() => {});
    }
  }
}

const num = (v: unknown) => {
  const n = typeof v === "number" ? v : Number(String(v ?? "").replace(/['’\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
};
const isoDate = (v: unknown) => {
  const m = String(v ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
};
const code = (v: unknown, len: number) => {
  const s = String(v ?? "").toUpperCase().replace(/[^A-Z]/g, "");
  return s.length === len ? s : null;
};

function normalise(raw: any): ReadStatement {
  return {
    statement_date: isoDate(raw.statement_date) ?? "",
    card_account: raw.card_account ? String(raw.card_account).trim() : null,
    previous_balance: num(raw.previous_balance),
    payments: Math.abs(num(raw.payments)),
    statement_total: num(raw.statement_total),
    cards: (raw.cards ?? []).map((c: any) => ({
      last4: String(c.last4 ?? "").replace(/\D/g, "").slice(-4),
      holder_name: c.holder_name ?? null,
      card_total: num(c.card_total),
      lines: (c.lines ?? []).map((l: any) => {
        const cur = code(l.orig_currency, 3);
        return {
          txn_date: isoDate(l.txn_date) ?? isoDate(l.value_date) ?? "",
          value_date: isoDate(l.value_date),
          merchant: String(l.merchant ?? "").trim(),
          country: code(l.country, 2),
          category: l.category ? String(l.category).trim() : null,
          orig_currency: cur && cur !== "CHF" ? cur : null,
          orig_amount: cur && cur !== "CHF" && l.orig_amount != null ? num(l.orig_amount) : null,
          fx_rate: cur && cur !== "CHF" && l.fx_rate != null ? num(l.fx_rate) : null,
          fee: num(l.fee),
          amount: num(l.amount),
          detail: l.detail ? String(l.detail).trim() : null,
        };
      }),
    })),
  };
}
