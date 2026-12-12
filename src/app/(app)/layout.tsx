import Link from "next/link";
import { redirect } from "next/navigation";
import { createClient, isFinance, canReadBooks, type Profile } from "@/lib/supabase/server";
import { SignOutButton } from "@/components/sign-out";
import { LoxoWordmark } from "@/components/logo";
import { cn } from "@/lib/utils";

type NavItem = {
  href: string;
  label: string;
  group?: "purchase" | "card" | "expense";
  finance?: boolean;
  books?: boolean; // finance, admin or auditor
  admin?: boolean;
};

// Order per company convention; teal = purchase process, pink = credit card
// process, lavender = employee expense process. "To pay" serves two processes,
// so it deliberately carries no process colour.
const NAV: NavItem[] = [
  { href: "/", label: "Home" },
  { href: "/procedure", label: "Procedure" },
  { href: "/purchases", label: "Purchases", group: "purchase" },
  { href: "/to-pay", label: "To pay", finance: true },
  { href: "/statements", label: "Card statements", group: "card", finance: true },
  { href: "/reconcile", label: "Card lines", group: "card" },
  { href: "/receipts", label: "Receipts", group: "card" },
  { href: "/expenses", label: "Expenses", group: "expense" },
  { href: "/dashboard", label: "Review", finance: true },
  { href: "/close", label: "Month close", finance: true },
  { href: "/exports", label: "Exports", finance: true },
  { href: "/ledger", label: "Books", books: true },
  { href: "/admin", label: "Admin", admin: true },
];

const groupClass = {
  purchase: "bg-[#0AAAAC]/15 text-[#076e70] hover:bg-[#0AAAAC]/25",
  card: "bg-[#EFC0DA]/50 text-[#a13d78] hover:bg-[#EFC0DA]/80",
  expense: "bg-[#DBDBEB]/70 text-[#4a4a7a] hover:bg-[#DBDBEB]",
};

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: profile } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", user.id)
    .single();
  const p = profile as Profile | null;

  const nav = NAV.filter(
    (n) =>
      (!n.finance || isFinance(p)) && (!n.books || canReadBooks(p)) && (!n.admin || p?.role === "admin")
  );

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-40 border-b bg-white/95 backdrop-blur">
        <div className="mx-auto flex min-h-14 max-w-7xl items-center gap-4 px-4 py-2">
          <Link href="/" className="shrink-0">
            <LoxoWordmark />
          </Link>
          {/* scrolls on phones, wraps from md up — with 11 entries a single
              clipped row would hide Admin behind an invisible scrollbar */}
          <nav className="no-scrollbar flex flex-1 items-center gap-0.5 overflow-x-auto text-sm md:flex-wrap md:gap-y-1 md:overflow-x-visible">
            {nav.map((n) => (
              <Link
                key={n.href}
                href={n.href}
                className={cn(
                  "rounded-full px-2.5 py-1.5 whitespace-nowrap font-medium",
                  n.group
                    ? groupClass[n.group]
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )}
              >
                {n.label}
              </Link>
            ))}
          </nav>
          <div className="flex items-center gap-2 text-sm text-muted-foreground">
            <Link href="/account" className="hidden sm:inline hover:text-foreground hover:underline" title="My account">
              {p?.full_name}
            </Link>
            <SignOutButton />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}
