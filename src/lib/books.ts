import { redirect } from "next/navigation";
import { createClient, canReadBooks, isFinance, type Profile } from "@/lib/supabase/server";
import type { Entity } from "@/lib/ledger";

/** Page guard for the books: finance, admin or auditor. Resolves the selected company from ?e=CODE. */
export async function booksContext(entityCode?: string) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).single();
  const p = profile as Profile;
  if (!canReadBooks(p)) redirect("/");
  const { data: entities } = await supabase
    .from("entities").select("id, code, name, base_currency, books_of_record").eq("active", true).order("code", { ascending: false });
  const list = (entities ?? []) as Entity[];
  const entity = list.find((e) => e.code === entityCode) ?? list[0];
  return { supabase, user, profile: p, canWrite: isFinance(p), entities: list, entity };
}
