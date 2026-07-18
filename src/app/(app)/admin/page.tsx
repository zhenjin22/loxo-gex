import { redirect } from "next/navigation";
import { createClient, type Profile } from "@/lib/supabase/server";
import { AdminClient } from "./admin-client";

export default async function AdminPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user!.id).single();
  if ((profile as Profile)?.role !== "admin") redirect("/");

  const [{ data: users }, { data: cards }, { data: expenseTypes }, { data: costCenters }, { data: settings }, { data: vendors }] =
    await Promise.all([
      supabase.from("profiles").select("*").order("full_name"),
      supabase.from("cards").select("*").order("label"),
      supabase.from("expense_types").select("*").order("name"),
      supabase.from("cost_centers").select("*").order("code"),
      supabase.from("settings").select("*"),
      supabase.from("vendors").select("*").order("name"),
    ]);

  return (
    <AdminClient
      users={(users as any[]) ?? []}
      cards={(cards as any[]) ?? []}
      expenseTypes={(expenseTypes as any[]) ?? []}
      costCenters={(costCenters as any[]) ?? []}
      settings={(settings as any[]) ?? []}
      vendors={(vendors as any[]) ?? []}
    />
  );
}
