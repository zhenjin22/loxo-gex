import { headerIndex, toIsoDate, toText, type Cell, type Sheet } from "./xlsx";

// Parser for Clockify's "Detailed report" Excel export. Only the columns the
// books need are kept. If the workbook also carries the accounting team's
// "Project | Client | Work allocation" mapping table, it is returned too.

export type TimeEntry = {
  project: string;
  client: string | null;
  task: string | null;
  description: string | null;
  user_name: string;
  user_email: string | null;
  user_group: string | null;
  tags: string | null;
  work_date: string;
  hours: number;
  billable: boolean | null;
  approval_status: string | null;
};

export type Allocation = "external_project" | "internal_development" | "management" | "other";

export type ClockifyParseResult = {
  entries: TimeEntry[];
  mapping: { project: string; allocation: Allocation }[];
  date_from: string | null;
  date_to: string | null;
  total_hours: number;
  warnings: string[];
};

const ALLOCATION_WORDS: Record<string, Allocation> = {
  "internal development": "internal_development",
  "external project": "external_project",
  "external project / subvention": "external_project",
  management: "management",
  "company management": "management",
  other: "other",
};

export function parseClockify(sheets: Sheet[]): ClockifyParseResult {
  const warnings: string[] = [];
  const entries: TimeEntry[] = [];

  const sheet = sheets.find((s) => {
    const h = s.rows[0] ?? [];
    return headerIndex(h, "Project") >= 0 && headerIndex(h, "User") >= 0 && headerIndex(h, "Duration (decimal)") >= 0;
  });
  if (!sheet) {
    return { entries, mapping: [], date_from: null, date_to: null, total_hours: 0,
      warnings: ["No Clockify detailed report found (needs Project, User and Duration (decimal) columns)."] };
  }

  const h = sheet.rows[0];
  const col = {
    project: headerIndex(h, "Project"),
    client: headerIndex(h, "Client"),
    description: headerIndex(h, "Description"),
    task: headerIndex(h, "Task"),
    user: headerIndex(h, "User"),
    group: headerIndex(h, "Group"),
    email: headerIndex(h, "Email"),
    tags: headerIndex(h, "Tags"),
    billable: headerIndex(h, "Billable"),
    date: headerIndex(h, "Start Date"),
    hours: headerIndex(h, "Duration (decimal)"),
    approval: headerIndex(h, "Approval status"),
  };
  const get = (r: Cell[], i: number): Cell => (i >= 0 ? r[i] ?? null : null);

  // Clockify writes dates as dd/mm/yyyy text. If the file was opened and saved
  // in Excel with a US locale, every date whose day is <= 12 became a real date
  // read as mm/dd (12 Sep -> 9 Dec). Text dates with a day > 12 prove the
  // dd/mm order, and then the converted ones are swapped back.
  const dateCells = sheet.rows.slice(1).map((r) => get(r ?? [], col.date));
  const provesDayFirst = dateCells.some((v) => typeof v === "string" && /^(1[3-9]|2\d|3[01])\/\d{1,2}\/\d{4}$/.test(v.trim()));
  const hasRealDates = dateCells.some((v) => v instanceof Date);
  let swapped = 0;
  const workDate = (v: Cell): string | null => {
    if (v instanceof Date && provesDayFirst && v.getUTCDate() <= 12) {
      swapped++;
      const y = v.getUTCFullYear();
      return `${y}-${String(v.getUTCDate()).padStart(2, "0")}-${String(v.getUTCMonth() + 1).padStart(2, "0")}`;
    }
    return toIsoDate(v);
  };

  let skipped = 0;
  for (const r of sheet.rows.slice(1)) {
    if (!r || r.every((c) => c == null || c === "")) continue;
    const date = workDate(get(r, col.date));
    const rawHours = get(r, col.hours);
    const hours = typeof rawHours === "number" ? rawHours : parseFloat(toText(rawHours));
    if (!date || !isFinite(hours)) {
      skipped++;
      continue;
    }
    const billable = toText(get(r, col.billable)).toLowerCase();
    entries.push({
      project: toText(get(r, col.project)) || "(no project)",
      client: toText(get(r, col.client)) || null,
      task: toText(get(r, col.task)) || null,
      description: toText(get(r, col.description)) || null,
      user_name: toText(get(r, col.user)),
      user_email: toText(get(r, col.email)).toLowerCase() || null,
      user_group: toText(get(r, col.group)) || null,
      tags: toText(get(r, col.tags)) || null,
      work_date: date,
      hours: Math.round(hours * 100) / 100,
      billable: billable === "yes" ? true : billable === "no" ? false : null,
      approval_status: toText(get(r, col.approval)) || null,
    });
  }
  if (swapped && hasRealDates)
    warnings.push(`${swapped} date(s) had been turned into US month/day dates by Excel and were swapped back to day/month.`);
  if (skipped) warnings.push(`${skipped} row(s) without a start date or duration were skipped.`);

  const mapping = findMappingTable(sheets);
  const dates = entries.map((e) => e.work_date).sort();
  const total = Math.round(entries.reduce((s, e) => s + e.hours, 0) * 100) / 100;
  return { entries, mapping, date_from: dates[0] ?? null, date_to: dates[dates.length - 1] ?? null, total_hours: total, warnings };
}

/** Find a "Project | Client | Work allocation" block anywhere in the workbook. */
function findMappingTable(sheets: Sheet[]) {
  const out = new Map<string, Allocation>();
  for (const s of sheets) {
    for (let i = 0; i < s.rows.length; i++) {
      const row = s.rows[i] ?? [];
      for (let c = 0; c < row.length; c++) {
        if (toText(row[c]).toLowerCase() !== "project") continue;
        const allocCol = row.findIndex((v, j) => j > c && toText(v).toLowerCase() === "work allocation");
        if (allocCol < 0) continue;
        for (const r of s.rows.slice(i + 1)) {
          const project = toText(r?.[c] ?? null);
          const alloc = ALLOCATION_WORDS[toText(r?.[allocCol] ?? null).toLowerCase()];
          if (!project) break;
          if (alloc) out.set(project, alloc);
        }
      }
    }
  }
  return [...out].map(([project, allocation]) => ({ project, allocation }));
}
