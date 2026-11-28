import Link from "next/link";
import { BookOpen, LayoutDashboard, ShieldCheck } from "lucide-react";
import { Role, requireUser } from "@/lib/auth/guards";
import { signOutAction } from "@/lib/auth/actions";
import { Badge, Button } from "@/components/ui";
import { LearnerBadge } from "./learner-badge";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser({ redirectTo: "/sign-in" });

  const nav = [
    { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, show: true },
    { href: "/courses", label: "Courses", icon: BookOpen, show: true },
    {
      href: "/admin",
      label: "Admin",
      icon: ShieldCheck,
      show: user.role === Role.ADMIN,
    },
  ].filter((item) => item.show);

  return (
    <div className="min-h-screen">
      <header className="border-b border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-900">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/dashboard" className="font-semibold tracking-tight">
            Learning Platform
          </Link>

          <nav className="flex items-center gap-1">
            {nav.map(({ href, label, icon: Icon }) => (
              <Link
                key={href}
                href={href}
                className="flex items-center gap-2 rounded-lg px-3 py-1.5 text-sm text-neutral-600 hover:bg-neutral-100 dark:text-neutral-400 dark:hover:bg-neutral-800"
              >
                <Icon className="h-4 w-4" />
                {label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex items-center gap-3">
            <LearnerBadge userId={user.id} />
            <div className="text-right text-sm">
              <p className="font-medium leading-tight">{user.name ?? user.email}</p>
              <Badge tone={user.role === Role.ADMIN ? "blue" : "neutral"}>
                {user.role.toLowerCase()}
              </Badge>
            </div>
            <form action={signOutAction}>
              <Button variant="secondary" type="submit">
                Sign out
              </Button>
            </form>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-10">{children}</main>
    </div>
  );
}
