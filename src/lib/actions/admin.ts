"use server";

import { revalidatePath } from "next/cache";
import { createAdminClient, requireUser } from "@/lib/supabase/server";

async function requireAdmin() {
  const ctx = await requireUser();
  if (ctx.profile?.role !== "admin") throw new Error("Admin role required");
  return ctx;
}

function refresh() {
  revalidatePath("/admin");
}

// ---------- users ----------
export async function createUser(input: {
  email: string;
  password: string;
  full_name: string;
  role: "employee" | "finance" | "admin" | "auditor";
}) {
  try {
    await requireAdmin();
    const admin = createAdminClient();
    const { data, error } = await admin.auth.admin.createUser({
      email: input.email,
      password: input.password,
      email_confirm: true,
      user_metadata: { full_name: input.full_name },
    });
    if (error) return { error: error.message };
    const { error: pErr } = await admin
      .from("profiles")
      .upsert({ id: data.user.id, full_name: input.full_name, role: input.role, active: true });
    if (pErr) return { error: pErr.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

/** Admin sets a temporary password; the user changes it on /account afterwards. */
export async function resetUserPassword(id: string, password: string) {
  try {
    await requireAdmin();
    if (password.length < 8) return { error: "Password must be at least 8 characters" };
    const admin = createAdminClient();
    const { error } = await admin.auth.admin.updateUserById(id, { password });
    if (error) return { error: error.message };
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

export async function updateProfile(
  id: string,
  input: { full_name?: string; role?: string; active?: boolean }
) {
  try {
    await requireAdmin();
    const admin = createAdminClient();
    const { error } = await admin.from("profiles").update(input).eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- cards ----------
export async function saveCard(input: {
  id?: string;
  label: string;
  last4: string;
  holder_id: string | null;
  active: boolean;
}) {
  try {
    const { supabase } = await requireAdmin();
    const { id, ...rest } = input;
    const { error } = id
      ? await supabase.from("cards").update(rest).eq("id", id)
      : await supabase.from("cards").insert(rest);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- expense types ----------
export async function saveExpenseType(input: {
  id?: string;
  name: string;
  account_code: string;
  vat_default: number;
  module: "purchase" | "card" | "both";
  active: boolean;
}) {
  try {
    const { supabase } = await requireAdmin();
    const { id, ...rest } = input;
    const { error } = id
      ? await supabase.from("expense_types").update(rest).eq("id", id)
      : await supabase.from("expense_types").insert(rest);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- vendors ----------
export async function saveVendor(input: {
  id: string;
  name: string;
  payment_iban: string | null;
  payment_qr_reference: string | null;
  default_expense_type_id: string | null;
  default_cost_center_id: string | null;
  vat_default: number | null;
  currency: string;
  active: boolean;
}) {
  try {
    const { supabase } = await requireAdmin();
    const { id, ...rest } = input;
    const { error } = await supabase.from("vendors").update(rest).eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- cost centers ----------
export async function saveCostCenter(input: {
  id?: string;
  code: string;
  name: string;
  active: boolean;
}) {
  try {
    const { supabase } = await requireAdmin();
    const { id, ...rest } = input;
    const { error } = id
      ? await supabase.from("cost_centers").update(rest).eq("id", id)
      : await supabase.from("cost_centers").insert(rest);
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}

// ---------- settings ----------
export async function saveSetting(key: string, value: unknown) {
  try {
    const { supabase } = await requireAdmin();
    const { error } = await supabase.from("settings").upsert({ key, value });
    if (error) return { error: error.message };
    refresh();
    return {};
  } catch (e: any) {
    return { error: e.message };
  }
}
