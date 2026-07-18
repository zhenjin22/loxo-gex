// Seeds 1 admin + 2 employees and 3 cards with holders.
// Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in env (.env.local is read).
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";

// tiny .env.local loader (no dotenv dependency)
for (const file of [".env.local", ".env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (e.g. in .env.local)");
  process.exit(1);
}

const supabase = createClient(url, key, { auth: { persistSession: false } });

const USERS = [
  { email: "admin@example.com", password: "admin1234", full_name: "Alex Admin", role: "admin" },
  { email: "erin@example.com", password: "erin1234", full_name: "Erin Employee", role: "employee" },
  { email: "sam@example.com", password: "sam1234", full_name: "Sam Sample", role: "employee" },
];

async function ensureUser({ email, password, full_name, role }) {
  const { data, error } = await supabase.auth.admin.createUser({
    email,
    password,
    email_confirm: true,
    user_metadata: { full_name },
  });
  let id = data?.user?.id;
  if (error) {
    // already exists -> look it up
    const { data: list, error: listErr } = await supabase.auth.admin.listUsers({ perPage: 1000 });
    if (listErr) throw listErr;
    id = list.users.find((u) => u.email === email)?.id;
    if (!id) throw error;
    console.log(`user ${email} already exists`);
  } else {
    console.log(`created user ${email} (password: ${password})`);
  }
  const { error: profErr } = await supabase
    .from("profiles")
    .upsert({ id, full_name, role, active: true });
  if (profErr) throw profErr;
  return id;
}

const ids = {};
for (const u of USERS) ids[u.email] = await ensureUser(u);

const CARDS = [
  { label: "Corporate Visa — Alex", last4: "1234", holder: "admin@example.com" },
  { label: "Corporate Visa — Erin", last4: "5678", holder: "erin@example.com" },
  { label: "Corporate Mastercard — Sam", last4: "9012", holder: "sam@example.com" },
];

for (const c of CARDS) {
  const { data: existing } = await supabase.from("cards").select("id").eq("last4", c.last4).maybeSingle();
  if (existing) {
    console.log(`card ****${c.last4} already exists`);
    continue;
  }
  const { error } = await supabase
    .from("cards")
    .insert({ label: c.label, last4: c.last4, holder_id: ids[c.holder], active: true });
  if (error) throw error;
  console.log(`created card ${c.label}`);
}

console.log("done.");
