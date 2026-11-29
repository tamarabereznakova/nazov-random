import Link from "next/link";
import { Role, requireUser } from "@/lib/auth/guards";
import { signOutAction } from "@/lib/auth/actions";
import { getLearnerStats } from "@/lib/gamification/service";
import { Logo } from "@/components/brand";
import { Badge, Button } from "@/components/ui";
import { LearnerBadge } from "./learner-badge";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser({ redirectTo: "/sign-in" });
  // achievements are for learners; teachers and admins earn none
  const isLearner = (await getLearnerStats(user.id)) !== null;

  const nav = [
    { href: "/dashboard", label: "Dashboard", show: true },
    { href: "/courses", label: "Courses", show: true },
    { href: "/achievements", label: "Achievements", show: isLearner },
    { href: "/admin", label: "Admin", show: user.role === Role.ADMIN },
  ].filter((item) => item.show);

  return (
    <div className="min-h-screen">
      <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6">
        <header className="flex flex-wrap items-center gap-x-6 gap-y-3 rounded-3xl border border-brand-100 bg-white px-5 py-3 shadow-[0_4px_24px_-8px_rgba(15,42,68,0.12)]">
          <Link href="/dashboard" aria-label="Help study — dashboard">
            <Logo />
          </Link>

          <nav className="flex items-center gap-1">
            {nav.map(({ href, label }) => (
              <Link
                key={href}
                href={href}
                className="rounded-full px-3 py-1.5 font-display text-[0.95rem] font-semibold text-ink transition hover:bg-brand-50 hover:text-brand-600"
              >
                {label}
              </Link>
            ))}
          </nav>

          <div className="ml-auto flex flex-wrap items-center gap-3">
            <LearnerBadge userId={user.id} />
            <div className="text-right text-sm">
              <p className="font-semibold leading-tight">{user.name ?? user.email}</p>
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
        </header>
      </div>

      <main className="mx-auto max-w-6xl px-4 py-10 sm:px-6">{children}</main>
    </div>
  );
}
