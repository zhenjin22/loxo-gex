import { redirect } from "next/navigation";
import { booksContext } from "@/lib/books";
import { EntryForm } from "./entry-form";

export default async function NewEntryPage({ searchParams }: { searchParams: { e?: string } }) {
  const { supabase, entity, canWrite } = await booksContext(searchParams.e);
  if (!canWrite || !entity) redirect("/ledger");
  const [{ data: accounts }, { data: projects }] = await Promise.all([
    supabase.from("accounts").select("id, number, name").eq("entity_id", entity.id).eq("active", true).order("number"),
    supabase.from("projects").select("id, code, name").eq("active", true).order("code"),
  ]);
  return <EntryForm entity={entity} accounts={accounts ?? []} projects={projects ?? []} />;
}
