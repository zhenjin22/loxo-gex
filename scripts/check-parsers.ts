// Run the parsers on real exports:  npx tsx scripts/check-parsers.ts <abaninja.xlsx> <clockify.xlsx>
import { readFileSync } from "node:fs";
import { readWorkbook } from "../src/lib/parsers/xlsx";
import { parseAbaNinja, abaBalancesAt } from "../src/lib/parsers/abaninja";
import { parseClockify } from "../src/lib/parsers/clockify";
import { computeCapitalisation } from "../src/lib/capitalisation";

async function main() {
  const [aba, clock] = process.argv.slice(2);
  if (aba) {
    const r = parseAbaNinja(await readWorkbook(readFileSync(aba)));
    console.log(`AbaNinja: ${r.accounts.length} accounts, ${r.lines.length} lines, ${r.date_from} → ${r.date_to}`);
    console.log("warnings:", r.warnings.slice(0, 10));
    const bal = abaBalancesAt(r, r.date_to ?? "9999-12-31");
    for (const n of ["1020", "1024", "1740", "2160", "3611", "4400", "5000"]) {
      const a = r.accounts.find((x) => x.number === n);
      console.log(n, a?.name, "opening", (a?.opening_cents ?? 0) / 100, "closing", (bal.get(n) ?? 0) / 100);
    }
    const total = [...bal.values()].reduce((s, v) => s + v, 0);
    console.log("sum of all balances (0 if the export is complete and balanced):", total / 100);
  }
  if (clock) {
    const r = parseClockify(await readWorkbook(readFileSync(clock)));
    console.log(`Clockify: ${r.entries.length} entries, ${r.total_hours} h, ${r.date_from} → ${r.date_to}, mapping rows ${r.mapping.length}`);
    console.log("warnings:", r.warnings);
    const cap = computeCapitalisation(r.entries, new Map(r.mapping.map((m) => [m.project, m.allocation])), []);
    console.log("hours by allocation:", cap.byAllocation);
    console.log("unmapped:", cap.unmappedProjects.slice(0, 10));
    console.log("people on internal development:", cap.people.length, "hours", cap.totalHours);
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
