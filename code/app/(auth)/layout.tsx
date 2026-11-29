import { Logo, Mascot } from "@/components/brand";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-gradient-to-br from-brand-50 via-brand-50 to-reward-50 p-6">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <Mascot mood="curious" className="mb-2 h-24 w-24" />
          <h1 className="sr-only">Help study</h1>
          <Logo />
          <p className="mt-3 font-display text-lg font-semibold leading-snug text-ink">
            A tutor that won&apos;t give you the answer.{" "}
            <span className="text-brand-600">It helps you find it.</span>
          </p>
        </div>
        {children}
      </div>
    </div>
  );
}
