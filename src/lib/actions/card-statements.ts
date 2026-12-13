"use server";

import { revalidatePath } from "next/cache";
import { requireUser, isFinance } from "@/lib/supabase/server";
import { rematchOutstanding, refreshReceiptVat } from "@/lib/receipt-pipeline";
import {
  cents,
  chooseAccount,
  merchantKey,
  buildCardEntry,
  splitByMonth,
  periodOf,
  type CardCutoff,
  type AccountRule,
  type BookableLine,
  type CardAccounts,
  type ReadStatement,
} from "@/lib/card-statement";
import type { Result } from "@/lib/result";

async function finance() {
  const ctx = await requireUser();
  if (!isFinance(ctx.profile)) throw new Error("Finance role required");
  return ctx;
}

function refresh(id?: string) {
  revalidatePath("/statements");
  revalidatePath("/statements/pdf");
  if (id) revalidatePath(`/statements/pdf/${id}`);
  revalidatePath("/reconcile");
  revalidatePath("/receipts");
}

type Supa = Awaited<ReturnType<typeof requireUser>>["supabase"];

async function sa(supabase: Supa) {
  const { data } = await supabase.from("entities").select("id").eq("code", "SA").single();
  if (!data) throw new Error("Entity SA not found");
  return data.id as string;
}

async function cardAccounts(supabase: Supa): Promise<CardAccounts> {
  const { data } = await supabase.from("settings").select("value").eq("key", "card_accounts").maybeSingle();
  return { clearing: "2110", input_vat: "1171", fees: "6940", default: "6790", accrual: "2300", ...((data?.value as any) ?? {}) };
}

async function cardCutoff(supabase: Supa): Promise<CardCutoff> {
  const { data } = await supabase.from("settings").select("value").eq("key", "card_cutoff").maybeSingle();
  return { start: (data?.value as any)?.start ?? "2026-10-01" };
}

/** Months no card charge may be booked into any more: month-closed or ledger-closed. */
async function closedMonths(supabase: Supa, entity_id: string): Promise<Set<string>> {
  const [{ data: mc }, { data: fp }] = await Promise.all([
    supabase.from("month_closes").select("period"),
    supabase.from("fiscal_periods").select("period").eq("entity_id", entity_id).eq("status", "closed"),
  ]);
  return new Set([...(mc ?? []), ...(fp ?? [])].map((r: any) => r.period as string));
}

/** Step 1 — the browser has put the PDF in the 'statements' bucket; record it as a voucher. */
export async function registerStatementPdf(input: {
  file_path: string;
  filename: string;
  sha256: string;
  size: number;
}): Promise<Result<{ id: string; existing: boolean }>> {
  try {
    const { supabase } = await finance();
    const { data: dup } = await supabase
      .from("card_statement_imports")
      .select("id")
      .eq("sha256", input.sha256)
      .maybeSingle();
    if (dup) return { id: dup.id, existing: true };

    const entity_id = await sa(supabase);

    // The statement is a voucher in its own right: register it once, kept 10 years.
    let document_id: string | null = null;
    const { data: doc } = await supabase
      .from("documents")
      .select("id")
      .eq("entity_id", entity_id)
      .eq("sha256", input.sha256)
      .maybeSingle();
    if (doc) document_id = doc.id;
    else {
      const { data: d, error: dErr } = await supabase
        .from("documents")
        .insert({
          entity_id,
          kind: "card_statement",
          filename: input.filename,
          storage: "supabase",
          location: `statements/${input.file_path}`,
          sha256: input.sha256,
          size_bytes: input.size,
        })
        .select("id")
        .single();
      if (dErr) return { error: dErr.message };
      document_id = d.id;
    }

    const { data, error } = await supabase
      .from("card_statement_imports")
      .insert({
        entity_id,
        statement_date: new Date().toISOString().slice(0, 10), // replaced by the date read off the PDF
        period: new Date().toISOString().slice(0, 7),
        source_filename: input.filename,
        file_path: input.file_path,
        sha256: input.sha256,
        size_bytes: input.size,
        document_id,
      })
      .select("id")
      .single();
    if (error) return { error: error.message };
    refresh();
    return { id: data.id, existing: false };
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Token-set name match: "Amini Amin" finds "Amin AMINI". */
function sameName(a: string, b: string) {
  const t = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .normalize("NFD")
        .replace(/[̀-ͯ]/g, "")
        .split(/[^a-z]+/)
        .filter((x) => x.length > 1)
    );
  const x = t(a);
  const y = t(b);
  if (x.size === 0 || y.size === 0) return false;
  for (const w of x) if (!y.has(w)) return false;
  return true;
}

/**
 * Step 3 — turn a statement that adds up into card lines. One `statements`
 * row per card for the statement month; lines go straight to the cardholder;
 * each line gets its booking account; waiting receipts are matched.
 * A statement that does not add up is imported only with a written reason.
 */
export async function importCardStatement(id: string, overrideReason?: string): Promise<Result<{ lines: number; cards: number; auto_matched: number; small_declared: number }>> {
  try {
    const { supabase, user } = await finance();
    const { data: imp } = await supabase.from("card_statement_imports").select("*").eq("id", id).single();
    if (!imp) return { error: "Statement not found" };
    if (imp.status === "imported") return { error: "This statement is already imported" };
    if (!imp.extracted) return { error: "The statement has not been read yet" };
    if (imp.status !== "read") {
      if (!overrideReason?.trim()) return { error: "The totals do not agree. Give a reason to import anyway." };
    }
    const read = imp.extracted as ReadStatement;
    const period = imp.period as string;

    const [{ data: rules }, { data: cards }, { data: people }] = await Promise.all([
      supabase.from("card_account_rules").select("kind, pattern, account_number").eq("entity_id", imp.entity_id),
      supabase.from("cards").select("id, last4, holder_id, label"),
      supabase.from("profiles").select("id, full_name").eq("active", true),
    ]);
    const acc = await cardAccounts(supabase);
    const { data: smallSetting } = await supabase.from("settings").select("value").eq("key", "card_small_amount").maybeSingle();
    const small = (smallSetting?.value as { limit_cents?: number; note?: string } | null) ?? null;

    let lineCount = 0;
    let declared = 0;
    const isSmall = (amount: number) =>
      !!small?.limit_cents && cents(amount) > 0 && cents(amount) < small.limit_cents;
    for (const c of read.cards) {
      let card = (cards ?? []).find((x) => x.last4 === c.last4);
      if (!card) {
        // A new card on the statement: create it rather than ask anyone.
        const holder = (people ?? []).find((p) => c.holder_name && sameName(c.holder_name, p.full_name));
        const { data: created, error } = await supabase
          .from("cards")
          .insert({ label: `BCBE Mastercard — ${c.holder_name ?? c.last4}`, last4: c.last4, holder_id: holder?.id ?? null })
          .select("id, last4, holder_id, label")
          .single();
        if (error) return { error: `Card ${c.last4}: ${error.message}` };
        card = created;
      }

      const { data: existing } = await supabase
        .from("statements")
        .select("id, import_id, status")
        .eq("card_id", card!.id)
        .eq("period", period)
        .maybeSingle();
      if (existing && existing.import_id !== id)
        return { error: `${card!.label} already has a statement for ${period}. Remove it first.` };

      let statementId = existing?.id as string | undefined;
      if (!statementId) {
        const { data: st, error } = await supabase
          .from("statements")
          .insert({
            card_id: card!.id,
            period,
            imported_by: user.id,
            source_filename: imp.source_filename,
            import_id: id,
            statement_date: imp.statement_date,
            total_cents: cents(c.card_total),
          })
          .select("id")
          .single();
        if (error) return { error: error.message };
        statementId = st.id;
      }

      const rows = c.lines
        .filter((l) => cents(l.amount) !== 0)
        .map((l) => {
          const choice = chooseAccount(l, (rules ?? []) as AccountRule[], acc.default);
          return {
            statement_id: statementId,
            txn_date: l.txn_date,
            value_date: l.value_date,
            description: l.merchant,
            amount_cents: cents(l.amount),
            currency: "CHF",
            raw: l,
            spender_id: card!.holder_id,
            merchant_category: l.category,
            country: l.country,
            orig_currency: l.orig_currency,
            orig_amount_cents: l.orig_amount != null ? cents(l.orig_amount) : null,
            fx_rate: l.fx_rate,
            fee_cents: cents(l.fee),
            account_number: choice.account,
            account_source: choice.source,
            // Small-amount rule: the statement line is the evidence, no VAT claimed.
            // Every row carries the same keys: in a bulk insert a key missing from one
            // row is sent as null, not as the column default.
            ...(isSmall(l.amount)
              ? { status: "no_receipt", justification: small?.note ?? "Small amount", auto_declared: true }
              : { status: "unmatched", justification: null, auto_declared: false }),
          };
        });
      declared += rows.filter((r: any) => r.auto_declared).length;
      // A retry after a failed import: a card whose lines went in already is skipped
      // (each card's lines are inserted in one statement, so they are all there or none).
      const { count: already } = existing
        ? await supabase.from("statement_lines").select("id", { count: "exact", head: true }).eq("statement_id", statementId)
        : { count: 0 };
      if (already) {
        lineCount += already;
        continue;
      }
      if (rows.length) {
        const { error } = await supabase.from("statement_lines").insert(rows);
        if (error) return { error: error.message };
      }
      lineCount += rows.length;
    }

    await supabase
      .from("card_statement_imports")
      .update({
        status: "imported",
        imported_at: new Date().toISOString(),
        error: imp.status !== "read" ? `Imported despite failed checks: ${overrideReason}` : null,
      })
      .eq("id", id);

    // Receipts that arrived before the statement are matched now — no model calls.
    const { matched } = await rematchOutstanding(supabase, user.id);
    refresh(id);
    return { lines: lineCount, cards: read.cards.length, auto_matched: matched, small_declared: declared };
  } catch (e: any) {
    return { error: e.message };
  }
}

/**
 * Finance changes the account of a card line. The choice is remembered as a
 * merchant rule and applied to the same merchant on every line not yet in a
 * posted entry — the system learns, nobody repeats the correction.
 */
export async function setLineAccount(lineId: string, account_number: string): Promise<Result<{ also_updated: number }>> {
  try {
    const { supabase } = await finance();
    if (!/^[0-9]{3,6}$/.test(account_number)) return { error: "Invalid account number" };
    const { data: line } = await supabase
      .from("statement_lines")
      .select("id, description, journal_entry:journal_entries(status), statement:statements(import_id, imp:card_statement_imports(entity_id))")
      .eq("id", lineId)
      .single();
    if (!line) return { error: "Line not found" };
    if ((line as any).journal_entry?.status && (line as any).journal_entry.status !== "draft")
      return { error: "This charge is in a posted entry. Reverse the entry in Books to rebook it." };
    const imp = (line as any).statement?.imp;
    const entity_id = imp?.entity_id ?? (await sa(supabase));

    const { data: acct } = await supabase
      .from("accounts")
      .select("id")
      .eq("entity_id", entity_id)
      .eq("number", account_number)
      .eq("active", true)
      .maybeSingle();
    if (!acct) return { error: `Account ${account_number} is not in the chart` };

    const { error } = await supabase
      .from("statement_lines")
      .update({ account_number, account_source: "finance" })
      .eq("id", lineId);
    if (error) return { error: error.message };

    const key = merchantKey(line.description);
    let also = 0;
    if (key) {
      await supabase.from("card_account_rules").upsert(
        { entity_id, kind: "merchant", pattern: key, account_number, learned: true, note: `learned from ${line.description}`, updated_at: new Date().toISOString() },
        { onConflict: "entity_id,kind,pattern" }
      );
      // same merchant, lines not yet in a posted entry
      const { data: open } = await supabase
        .from("statement_lines")
        .select("id, description, account_source, journal_entry:journal_entries(status)")
        .neq("id", lineId)
        .neq("account_source", "finance")
        .ilike("description", `%${key.split(" ")[0]}%`);
      const ids = (open ?? [])
        .filter((o: any) => merchantKey(o.description) === key && (o.journal_entry?.status ?? "draft") === "draft")
        .map((o: any) => o.id);
      if (ids.length) {
        await supabase.from("statement_lines").update({ account_number, account_source: "merchant rule" }).in("id", ids);
        also = ids.length;
      }
    }
    refresh(line && (line as any).statement?.import_id);
    return { also_updated: also };
  } catch (e: any) {
    return { error: e.message };
  }
}


const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthName = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;

type PreparedEntry = { entry_id: string; month: string; entry_date: string; status: string; changed: boolean; missing_receipts: number };

/**
 * Step 4 — the journal entries of a statement, one per month of purchase
 * (cutoff: a charge is an expense of the month it was made in):
 *   Dr expense (net), Dr 1171 input VAT (receipts only), Dr 6940 fees / Cr 2110.
 * Charges already in a posted entry are left alone. A draft whose content
 * would not change is kept as it is, so a draft being keyed into AbaNinja is
 * not swapped under someone's hands; a changed one is replaced.
 */
export async function prepareCardEntriesWith(supabase: Supa, id: string): Promise<PreparedEntry[]> {
  const { data: imp } = await supabase.from("card_statement_imports").select("*").eq("id", id).single();
  if (!imp) throw new Error("Statement not found");
  if (imp.status !== "imported") throw new Error("Import the statement lines first");

  const loadLines = () =>
    supabase
      .from("statement_lines")
      .select(
        "id, txn_date, description, amount_cents, fee_cents, orig_currency, orig_amount_cents, fx_rate, country, account_number, status, vat_rate, journal_entry_id, journal_entry:journal_entries(status, period), spender:profiles!statement_lines_spender_id_fkey(full_name), statement:statements!inner(import_id), receipts:receipt_uploads(id, extracted)"
      )
      .eq("statement.import_id", id);
  let { data: lines } = await loadLines();
  if (!lines?.length) throw new Error("No lines on this statement");

  // Receipts with VAT at several rates read before the reader kept the VAT
  // table: read them again, so each rate gets its own code. Unbooked lines only.
  const toRefresh = lines
    .filter((l: any) => l.status === "matched" && (!l.journal_entry_id || l.journal_entry?.status === "draft"))
    .map((l: any) => l.receipts?.[0])
    .filter((r: any) => r && r.extracted?.vat_cents > 0 && r.extracted?.vat_rate == null && !r.extracted?.vat_lines?.length)
    .slice(0, 10);
  if (toRefresh.length) {
    await Promise.all(toRefresh.map((r: any) => refreshReceiptVat(supabase as any, r.id).catch(() => false)));
    ({ data: lines } = await loadLines());
    if (!lines?.length) throw new Error("No lines on this statement");
  }

  // charges in a posted (or reversed) entry are booked; the rest is (re)built
  const open = lines.filter((l: any) => !l.journal_entry_id || l.journal_entry?.status === "draft");

  const toBookable = (l: any): BookableLine & { journal_entry_id: string | null } => {
    const r = l.receipts?.[0]?.extracted ?? null;
    let vat: number | null = r?.vat_cents ?? null;
    let rate: number | null = r?.vat_rate ?? null;
    // matched by hand in Card lines with a VAT rate but no read receipt
    if (vat == null && l.status === "matched" && l.vat_rate > 0) {
      rate = Number(l.vat_rate);
      const net = Math.abs(l.amount_cents - (l.fee_cents ?? 0));
      vat = Math.round((net * rate) / (100 + rate));
    }
    return {
      id: l.id,
      txn_date: l.txn_date,
      description: l.description,
      holder: l.spender?.full_name ?? null,
      amount_cents: l.amount_cents,
      fee_cents: l.fee_cents ?? 0,
      orig_currency: l.orig_currency,
      orig_amount_cents: l.orig_amount_cents,
      fx_rate: l.fx_rate,
      country: l.country,
      account_number: l.account_number,
      status: l.status,
      receipt_vat_cents: vat,
      receipt_currency: r?.currency ?? "CHF",
      receipt_vat_rate: rate,
      receipt_vat_lines: r?.vat_lines ?? null,
      journal_entry_id: l.journal_entry_id,
    };
  };

  const acc = await cardAccounts(supabase);
  const cutoff = await cardCutoff(supabase);
  const closed = await closedMonths(supabase, imp.entity_id);
  const label = imp.statement_date.split("-").reverse().join(".");
  const groups = splitByMonth(open.map(toBookable), imp.statement_date, cutoff, closed);

  // Charges of a month before the statement month are an accrual at that
  // month's end (Cr 2300). The statement entry takes them over into the card
  // liability (Dr 2300 / Cr 2110), so 2110 always equals what was billed.
  const stmtMonth = imp.statement_date.slice(0, 7);
  const bookedEarlier = lines
    .filter((l: any) => l.journal_entry_id && l.journal_entry?.status !== "draft" && l.journal_entry?.period < stmtMonth)
    .reduce((s: number, l: any) => s + l.amount_cents, 0);
  const openEarlier = groups
    .filter((g) => g.month < stmtMonth)
    .reduce((s, g) => s + g.lines.reduce((t, l) => t + l.amount_cents, 0), 0);
  const accrued = bookedEarlier + openEarlier;
  const stmtEntryPosted = lines.some(
    (l: any) => l.journal_entry_id && l.journal_entry?.status !== "draft" && l.journal_entry?.period === stmtMonth
  );
  if (accrued !== 0 && !stmtEntryPosted && !groups.some((g) => g.month === stmtMonth))
    groups.push({ month: stmtMonth, entry_date: imp.statement_date, lines: [] });

  const { data: accts } = await supabase.from("accounts").select("id, number, active").eq("entity_id", imp.entity_id);
  const byNo = new Map((accts ?? []).filter((a) => a.active).map((a) => [a.number, a.id]));
  const noById = new Map((accts ?? []).map((a) => [a.id, a.number]));

  const { data: drafts } = await supabase
    .from("journal_entries")
    .select("id, entry_date, description, journal_lines(line_no, account_id, debit_cents, credit_cents, description, vat_code)")
    .eq("source", "card")
    .eq("source_ref", id)
    .eq("status", "draft");
  const draftsLeft = new Map((drafts ?? []).map((d: any) => [d.id, d]));

  const sig = (ls: { account_number: string; debit_cents: number; credit_cents: number; description: string; vat_code?: string | null }[]) =>
    JSON.stringify(ls.map((l) => [l.account_number, l.debit_cents, l.credit_cents, l.description, l.vat_code ?? null]));

  const out: PreparedEntry[] = [];
  for (const g of groups) {
    const isAccrual = g.month < stmtMonth;
    const built = buildCardEntry(
      g.lines,
      acc,
      label,
      isAccrual
        ? { accrual: true }
        : accrued
          ? { accrualTransfer: { cents: accrued, description: `Card charges accrued before ${label}, now billed` } }
          : {}
    );
    const unknown = [...new Set(built.lines.map((l) => l.account_number))].filter((n) => !byNo.has(n));
    if (unknown.length) throw new Error(`Accounts not in the chart: ${unknown.join(", ")}`);
    const description =
      (isAccrual
        ? `Accrual · card charges ${monthName(g.month)} not yet billed (statement ${label})`
        : `Card statement ${label} · ${monthName(g.month)} charges` + (accrued ? " · takes over the accrual" : "")) +
      (built.missing_receipts ? ` · ${built.missing_receipts} without receipt, no VAT claimed` : "");

    // an unchanged draft of this month stays
    const same = [...draftsLeft.values()].find(
      (d: any) =>
        d.entry_date === g.entry_date &&
        d.description === description &&
        sig(
          [...d.journal_lines]
            .sort((a: any, b: any) => a.line_no - b.line_no)
            .map((l: any) => ({ ...l, account_number: noById.get(l.account_id) ?? "" }))
        ) === sig(built.lines)
    );
    let entryId: string;
    let changed = false;
    if (same) {
      entryId = same.id;
      draftsLeft.delete(same.id);
    } else {
      changed = true;
      const { data: entry, error } = await supabase
        .from("journal_entries")
        .insert({
          entity_id: imp.entity_id,
          entry_date: g.entry_date,
          description,
          source: "card",
          source_ref: id,
          document_id: imp.document_id,
        })
        .select("id")
        .single();
      if (error) throw new Error(error.message);
      entryId = entry.id;
      const { error: lErr } = await supabase.from("journal_lines").insert(
        built.lines.map((l, i) => ({
          entry_id: entryId,
          line_no: i + 1,
          account_id: byNo.get(l.account_number),
          debit_cents: l.debit_cents,
          credit_cents: l.credit_cents,
          description: l.description,
          currency: l.currency ?? null,
          fc_amount_cents: l.fc_amount_cents ?? null,
          fx_rate: l.fx_rate ?? null,
          vat_code: l.vat_code ?? null,
        }))
      );
      if (lErr) {
        await supabase.from("journal_entries").delete().eq("id", entryId);
        throw new Error(lErr.message);
      }
    }
    const relink = g.lines.filter((l) => l.journal_entry_id !== entryId).map((l) => l.id);
    if (relink.length) {
      const { error } = await supabase.from("statement_lines").update({ journal_entry_id: entryId }).in("id", relink);
      if (error) throw new Error(error.message);
    }
    out.push({ entry_id: entryId, month: g.month, entry_date: g.entry_date, status: "draft", changed, missing_receipts: built.missing_receipts });
  }
  // drafts no month needs any more (their lines moved): gone, lines freed by the FK
  if (draftsLeft.size) await supabase.from("journal_entries").delete().in("id", [...draftsLeft.keys()]);
  return out;
}

export async function prepareCardEntries(id: string): Promise<Result<{ entries: PreparedEntry[] }>> {
  try {
    const { supabase } = await finance();
    const entries = await prepareCardEntriesWith(supabase, id);
    refresh(id);
    revalidatePath("/close");
    revalidatePath("/ledger", "layout");
    return { entries };
  } catch (e: any) {
    return { error: e.message };
  }
}

/**
 * Post a card entry once it is keyed into AbaNinja, recording AbaNinja's
 * document number: the link between the two ledgers during the parallel run.
 * The entry id is the one on the slip that was keyed: if the draft was
 * replaced since, posting refuses and the new slip has to be checked.
 */
export async function postCardEntry(entryId: string, abaRef: string): Promise<Result<{ entry_no: string }>> {
  try {
    const { supabase } = await finance();
    const ref = abaRef.trim();
    if (!ref) return { error: "Enter the AbaNinja document number first" };
    const { data: je } = await supabase.from("journal_entries").select("id, status, source, source_ref").eq("id", entryId).maybeSingle();
    if (!je) return { error: "This draft was replaced because receipts or accounts changed. Reload the page and check the new figures." };
    if (je.source !== "card") return { error: "Not a card entry" };
    if (je.status !== "draft") return { error: `Entry is already ${je.status}` };
    const { error: uErr } = await supabase.from("journal_entries").update({ external_ref: ref }).eq("id", entryId);
    if (uErr) return { error: uErr.message };
    const { data, error } = await supabase.rpc("post_journal_entry", { p_entry: entryId });
    if (error) return { error: error.message };
    refresh(je.source_ref ?? undefined);
    revalidatePath("/close");
    revalidatePath("/ledger", "layout");
    return { entry_no: data as string };
  } catch (e: any) {
    return { error: e.message };
  }
}
