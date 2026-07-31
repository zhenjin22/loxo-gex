import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Table, THead, TBody, TR, TH, TD } from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";

// LOXO palette: employee = green, finance = lavender/navy
const EMP = { fill: "#d7fbe9", stroke: "#17c973", text: "#0E1E42" };
const FIN = { fill: "#e4e4f2", stroke: "#8f8fc4", text: "#0E1E42" };
const GREY = { fill: "#f3f4f6", stroke: "#9ca3af", text: "#374151" };
const GREEN = { fill: "#dcfce7", stroke: "#16a34a", text: "#166534" };
const AMBER = { fill: "#fef3c7", stroke: "#d97706", text: "#92400e" };

function Box({
  x,
  y,
  w,
  h = 76,
  c,
  title,
  sub,
}: {
  x: number;
  y: number;
  w: number;
  h?: number;
  c: { fill: string; stroke: string; text: string };
  title: string;
  sub?: string[];
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={10} fill={c.fill} stroke={c.stroke} strokeWidth={1.5} />
      <text x={x + 14} y={y + 26} fontSize={14} fontWeight={600} fill={c.text}>
        {title}
      </text>
      {(sub ?? []).map((line, i) => (
        <text key={i} x={x + 14} y={y + 46 + i * 16} fontSize={11.5} fill={c.text} opacity={0.85}>
          {line}
        </text>
      ))}
    </g>
  );
}

function Chip({
  x,
  y,
  label,
  c,
}: {
  x: number;
  y: number;
  label: string;
  c: { fill: string; stroke: string; text: string };
}) {
  const w = label.length * 6.4 + 18;
  return (
    <g>
      <rect x={x} y={y} width={w} height={20} rx={10} fill={c.fill} stroke={c.stroke} strokeWidth={1} />
      <text x={x + w / 2} y={y + 14} fontSize={11} textAnchor="middle" fill={c.text} fontWeight={600}>
        {label}
      </text>
    </g>
  );
}

function Lanes({
  width,
  lanes,
}: {
  width: number;
  lanes: { y: number; h: number; label: string; color: string }[];
}) {
  return (
    <g>
      {lanes.map((l) => (
        <g key={l.label}>
          <rect x={0} y={l.y} width={width} height={l.h} fill={l.color} opacity={0.35} rx={8} />
          <text
            x={16}
            y={l.y + l.h / 2}
            fontSize={12}
            fontWeight={700}
            fill="#64748b"
            transform={`rotate(-90 16 ${l.y + l.h / 2})`}
            textAnchor="middle"
            letterSpacing={1.5}
          >
            {l.label}
          </text>
        </g>
      ))}
    </g>
  );
}

const arrowDefs = (
  <defs>
    <marker id="arr" viewBox="0 0 10 10" refX={9} refY={5} markerWidth={7} markerHeight={7} orient="auto-start-reverse">
      <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
    </marker>
  </defs>
);

const arrow = (d: string) => (
  <path d={d} fill="none" stroke="#64748b" strokeWidth={1.8} markerEnd="url(#arr)" />
);

function PurchaseChart() {
  return (
    <svg viewBox="0 0 1000 292" className="w-full" role="img" aria-label="Purchase process flowchart">
      {arrowDefs}
      <Lanes
        width={1000}
        lanes={[
          { y: 30, h: 122, label: "EMPLOYEE", color: "#eafcf3" },
          { y: 156, h: 122, label: "FINANCE", color: "#f0f0f8" },
        ]}
      />
      <Box
        x={44}
        y={52}
        w={230}
        c={EMP}
        title="1 · Create purchase"
        sub={["vendor, amounts, VAT auto-split,", "IBAN/QR-ref + invoice PDF/photo"]}
      />
      <Box
        x={330}
        y={178}
        w={230}
        c={FIN}
        title="2 · Pay via e-banking"
        sub={["To-Pay queue, sorted by due date", "copy IBAN/QR → “Mark paid”"]}
      />
      <Box
        x={614}
        y={178}
        w={190}
        c={FIN}
        title="3 · Close month"
        sub={["locks every row", "of the period"]}
      />
      <Box x={856} y={178} w={120} c={FIN} title="4 · Export" sub={["CSV + ZIP →", "accountant"]} />

      {arrow("M 274 90 H 445 V 172")}
      <Chip x={290} y={78} label="open" c={GREY} />
      {arrow("M 560 216 H 608")}
      <Chip x={556} y={188} label="paid" c={GREEN} />
      {arrow("M 804 216 H 850")}
      <Chip x={782} y={188} label="closed 🔒" c={GREY} />
    </svg>
  );
}

function CardChart() {
  return (
    <svg viewBox="0 0 1000 352" className="w-full" role="img" aria-label="Credit card process flowchart">
      {arrowDefs}
      <Lanes
        width={1000}
        lanes={[
          { y: 30, h: 122, label: "FINANCE", color: "#f0f0f8" },
          { y: 156, h: 182, label: "EMPLOYEE", color: "#eafcf3" },
        ]}
      />
      <Box
        x={44}
        y={52}
        w={230}
        c={FIN}
        title="1 · Import bank CSV"
        sub={["per card & month; column mapper", "is saved → next month = 1 click"]}
      />
      <Box
        x={330}
        y={200}
        w={230}
        c={EMP}
        title="2 · Cardholder owns it"
        sub={["lines land on the holder;", "assign to a colleague if needed"]}
      />
      <Box
        x={614}
        y={170}
        w={230}
        h={64}
        c={EMP}
        title="3a · Receipt + expense type"
        sub={["photo/PDF · VAT pre-filled"]}
      />
      <Box
        x={614}
        y={252}
        w={230}
        h={64}
        c={EMP}
        title="3b · No receipt"
        sub={["short justification — never blocks"]}
      />
      <Box x={880} y={52} w={100} h={76} c={FIN} title="4 · Close" sub={["& export"]} />

      {arrow("M 159 128 V 238 H 324")}
      <Chip x={170} y={160} label="unmatched" c={GREY} />
      {arrow("M 560 238 H 586 V 202 H 608")}
      {arrow("M 560 238 H 586 V 284 H 608")}
      {arrow("M 844 202 H 912 V 134")}
      <Chip x={846} y={174} label="matched" c={GREEN} />
      {arrow("M 844 284 H 945 V 134")}
      <Chip x={846} y={292} label="no receipt" c={AMBER} />
    </svg>
  );
}

function ExpenseChart() {
  return (
    <svg viewBox="0 0 1000 322" className="w-full" role="img" aria-label="Expense reimbursement flowchart">
      {arrowDefs}
      <Lanes
        width={1000}
        lanes={[
          { y: 30, h: 152, label: "EMPLOYEE", color: "#eafcf3" },
          { y: 186, h: 122, label: "FINANCE", color: "#f0f0f8" },
        ]}
      />
      <Box
        x={44}
        y={52}
        w={236}
        c={EMP}
        title="1 · Expense note"
        sub={["one note, N lines: date, purpose,", "receipt photo, FX or km"]}
      />
      <Box
        x={330}
        y={52}
        w={190}
        h={64}
        c={EMP}
        title="2 · Submit"
        sub={["no more edits"]}
      />
      <Box
        x={330}
        y={208}
        w={190}
        h={64}
        c={FIN}
        title="2b · Approve"
        sub={["≥ threshold, not your own"]}
      />
      <Box
        x={584}
        y={208}
        w={236}
        c={FIN}
        title="3 · Pay"
        sub={["copy IBAN + amount + reference,", "one transfer → Mark paid"]}
      />
      <Box x={856} y={208} w={120} c={FIN} title="4 · Close" sub={["& export"]} />

      {arrow("M 280 84 H 324")}
      <Chip x={286} y={116} label="draft" c={GREY} />
      {arrow("M 425 116 V 202")}
      <Chip x={432} y={144} label="≥ CHF 200" c={AMBER} />
      {arrow("M 520 84 H 640 V 202")}
      <Chip x={540} y={56} label="< threshold → straight to pay" c={GREEN} />
      {arrow("M 520 240 H 578")}
      <Chip x={524} y={176} label="approved" c={GREEN} />
      {arrow("M 820 246 H 850")}
      <Chip x={800} y={218} label="paid 🔒" c={GREY} />
    </svg>
  );
}

function Example({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-md border-l-4 border-l-primary bg-muted/40 p-4 text-sm">
      <div className="mb-1 font-semibold">{title}</div>
      <div className="text-muted-foreground leading-relaxed">{children}</div>
    </div>
  );
}

const CHECK = <span className="text-green-600 font-semibold">✓</span>;
const DASH = <span className="text-muted-foreground">—</span>;

export default function ProcedurePage() {
  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="space-y-1">
        <h1 className="text-2xl font-semibold">Procedure</h1>
        <p className="text-sm text-muted-foreground">
          Three processes: capture at purchase time, finance controls after the fact. Roles:{" "}
          <span className="font-medium text-emerald-600">employee</span> ·{" "}
          <span className="font-medium text-indigo-400">finance</span> · admin (= finance +
          configuration).
        </p>
        <p className="text-sm text-muted-foreground">
          No approval workflows anywhere, with one deliberate exception: an expense claim at or
          above the threshold (default CHF 200) needs one approval click, because that money leaves
          the company on an employee&apos;s word alone.
        </p>
      </div>

      {/* ---------- Process 1 ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>Process 1 — External purchase (invoice you receive)</CardTitle>
          <CardDescription>
            You buy from a vendor, the company pays the invoice by bank transfer.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <PurchaseChart />
            </div>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>
              <b>Anyone</b> creates the purchase the moment they order/receive the invoice
              (&lt; 1 minute: form + photo/PDF of the invoice). Status <Badge variant="grey">Open</Badge>
            </li>
            <li>
              <b>Finance</b> works the To-Pay queue (sorted by due date, overdue in red), pays in
              e-banking using the copyable IBAN / QR reference, clicks <i>Mark paid</i> (bulk
              works too). Status <Badge variant="green">Paid</Badge>
            </li>
            <li>
              <b>Finance</b> closes the month: all purchases of the period are locked and stamped
              with the accounting period. Status <Badge variant="secondary">Closed</Badge> — edits
              now require a finance unlock (audit-logged).
            </li>
            <li>
              <b>Finance</b> downloads the CSV (one line per document, with account code and a
              30-day link to the file) + the ZIP of all invoices, and sends both to the accountant.
            </li>
          </ol>
          <Example title="Example — Erin buys a monitor">
            Erin (employee) orders a CHF 850 monitor at Digitec and gets an invoice. She opens{" "}
            <i>New purchase</i>, types vendor + amounts — 8.1% VAT auto-splits to net 786.31 / VAT
            63.69 — pastes the QR reference, snaps the invoice with her phone. Done; she never
            touches money. Finance sees it in <i>To pay</i>, pays it in e-banking, marks it paid.
            On Aug 1 finance closes July: the purchase locks, and the accountant receives it as
            account 6570 (IT &amp; software) in the July CSV.
          </Example>
        </CardContent>
      </Card>

      {/* ---------- Process 2 ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>Process 2 — Company credit card</CardTitle>
          <CardDescription>
            Someone pays by company card; the statement arrives monthly and every line needs a
            receipt (or a reason).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <CardChart />
            </div>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>
              <b>Finance</b> imports the bank&apos;s CSV per card and month. Every line lands on
              that card&apos;s holder as <Badge variant="grey">Unmatched</Badge>
            </li>
            <li>
              <b>Only the cardholder</b> sees their card&apos;s lines — nobody else in the company
              does, apart from finance and admin. If a colleague made the purchase, the holder
              either collects the receipt from them, or assigns that single line to them so they
              upload it themselves.
            </li>
            <li>
              <b>Faster route — the Receipts inbox.</b> Instead of one line at a time, drop a
              whole folder of receipts. Each is read automatically and attached to the right
              transaction; only genuinely ambiguous ones ask you to pick. A receipt bought after
              the statement cutoff simply waits and attaches itself when the next statement is
              imported — no action, and nothing piles up.
            </li>
            <li>
              <b>The spender</b> reconciles: receipt photo + expense type (VAT pre-filled) →{" "}
              <Badge variant="green">Matched</Badge>. Lost the receipt? One-line justification →{" "}
              <Badge variant="amber">No receipt</Badge> — you are never blocked. Tip: got a paper
              receipt but can&apos;t find the line? <i>“I have a receipt”</i> suggests lines within
              ± CHF 0.05 / ± 5 days.
            </li>
            <li>
              <b>Finance</b> checks completion per person (copyable nudge list for stragglers),
              closes the month (override possible), exports CSV + receipts ZIP.
            </li>
          </ol>
          <Example title="Example — a colleague books a hotel on Lara's card">
            A colleague books a Zurich hotel online with Lara&apos;s card, because their own card has
            no limit left. Next month finance imports Lara&apos;s statement and the CHF 240 line
            appears on <i>her</i> Card lines — only she, finance and admin can see it. Lara has two
            ways to close it: collect the receipt from the colleague and upload it herself, or use{" "}
            <i>Assign to…</i> to hand that one line over, which is the only thing that makes it
            visible to them. Either way it ends up matched under <i>Lodging</i> (3.8% VAT
            pre-filled), and finance chased nobody.
          </Example>
        </CardContent>
      </Card>

      {/* ---------- Process 3 ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>Process 3 — Employee expense reimbursement</CardTitle>
          <CardDescription>
            You paid out of your own pocket; the company pays you back by bank transfer. Replaces
            the signed Excel expense note.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="overflow-x-auto">
            <div className="min-w-[760px]">
              <ExpenseChart />
            </div>
          </div>
          <ol className="list-decimal space-y-1 pl-5 text-sm">
            <li>
              <b>Anyone</b> creates an expense note and adds a line per expense — date, purpose with
              supplier, amount and receipt photo. Foreign currency takes an exchange rate; private
              car takes kilometres instead of a receipt. Status{" "}
              <Badge variant="grey">Draft</Badge>
            </li>
            <li>
              <b>Submit</b> when the note is complete. Every line needs an expense type, and a
              receipt or a one-line reason. The note can no longer be edited — ask finance to send
              it back if something is wrong.
            </li>
            <li>
              <b>Finance</b> pays from <i>To pay → Employee expenses</i>: copy IBAN, amount and the
              reference, make <b>one</b> transfer for the whole note, click <i>Mark paid</i>. Notes
              at or above the threshold show <b>Approve</b> first — and nobody can approve their own.
            </li>
            <li>
              <b>Finance</b> closes the month (the note books in its <i>note date</i> month) and
              exports. Each line becomes one CSV row, all sharing the claim number, so the debits sum
              exactly to the transfer.
            </li>
          </ol>
          <Example title="Example — Sam's Paris trip">
            Sam pays a Paris hotel EUR 180 by private card, a CHF 45 train ticket, and drives 80 km
            to the airport. One note, three lines: the hotel at rate 0.945 → CHF 170.10 with VAT left
            at 0% (French TVA isn&apos;t reclaimable in Switzerland), the train at 8.1%, and the
            mileage at CHF 0.70/km → CHF 56.00. Total CHF 271.10 → above CHF 200, so a colleague in
            finance approves. Finance transfers CHF 271.10 to Sam&apos;s IBAN with reference
            EXP-202607-0007; the bank line matches that one claim, and the accountant gets three
            rows (6640 / 6640 / 6200) that add up to it.
          </Example>
          <p className="text-sm text-muted-foreground">
            The Excel&apos;s <i>Employee signature</i> and <i>Employer signature</i> boxes are
            replaced by the audit trail: <b>Submit</b> records who and when, <b>Approve</b> records a
            different person and when, and neither can be forged — the database itself rejects
            approving your own claim.
          </p>
        </CardContent>
      </Card>

      {/* ---------- Permissions matrix ---------- */}
      <Card>
        <CardHeader>
          <CardTitle>Who can do what</CardTitle>
          <CardDescription>Admin has every finance right plus configuration.</CardDescription>
        </CardHeader>
        <CardContent>
          <Table>
            <THead>
              <TR>
                <TH>Action</TH>
                <TH className="text-center">Employee</TH>
                <TH className="text-center">Finance</TH>
                <TH className="text-center">Admin</TH>
              </TR>
            </THead>
            <TBody>
              {(
                [
                  ["Create purchases, upload invoices", 1, 1, 1],
                  ["See purchases", "own", "all", "all"],
                  ["To-Pay queue, mark paid", 0, 1, 1],
                  ["Import card statements", 0, 1, 1],
                  ["See a card's lines", "holder*", "all", "all"],
                  ["Reconcile / no-receipt own lines", 1, 1, 1],
                  ["Assign a card line to a person", "holder*", 1, 1],
                  ["Create expense claims, add lines", 1, 1, 1],
                  ["See expense claims", "own", "all", "all"],
                  ["Approve claims ≥ threshold", 0, "not own", "not own"],
                  ["Mark claims paid, payment list CSV", 0, 1, 1],
                  ["Close / reopen month, unlock rows", 0, 1, 1],
                  ["Exports (CSV, ZIP), review dashboard", 0, 1, 1],
                  ["Users, cards, expense types, cost centers, settings", 0, 0, 1],
                  ["Set approval threshold / mileage rate", 0, 0, 1],
                ] as [string, any, any, any][]
              ).map(([action, e, f, a]) => (
                <TR key={action}>
                  <TD>{action}</TD>
                  {[e, f, a].map((v, i) => (
                    <TD key={i} className="text-center">
                      {v === 1 ? CHECK : v === 0 ? DASH : <span className="text-xs">{v}</span>}
                    </TD>
                  ))}
                </TR>
              ))}
            </TBody>
          </Table>
          <p className="mt-2 text-xs text-muted-foreground">
            *holder = only on cards you hold. Every mutation is audit-logged; locked months are
            immutable except via an audit-logged finance unlock.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
