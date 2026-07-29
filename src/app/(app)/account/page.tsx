import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { PasswordForm } from "./password-form";
import { IbanForm } from "./iban-form";

export default async function AccountPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase
    .from("profiles")
    .select("full_name, role, payment_iban")
    .eq("id", user.id)
    .single();

  return (
    <div className="mx-auto max-w-md space-y-4">
      <h1 className="text-2xl font-semibold">My account</h1>
      <Card>
        <CardHeader>
          <CardTitle>{profile?.full_name}</CardTitle>
          <CardDescription>
            {user.email} · {profile?.role}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <PasswordForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Payout account</CardTitle>
          <CardDescription>Where your expense reimbursements are paid.</CardDescription>
        </CardHeader>
        <CardContent>
          <IbanForm iban={(profile as any)?.payment_iban ?? ""} />
        </CardContent>
      </Card>
    </div>
  );
}
