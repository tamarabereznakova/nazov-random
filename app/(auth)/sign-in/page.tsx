import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/guards";
import { CredentialsForm } from "../credentials-form";

export default async function SignInPage() {
  if (await getSessionUser()) redirect("/dashboard");

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
      <h2 className="mb-5 text-lg font-medium">Sign in</h2>
      <CredentialsForm mode="sign-in" />
      <p className="mt-5 text-center text-sm text-neutral-500">
        No account?{" "}
        <Link href="/sign-up" className="font-medium underline">
          Create one
        </Link>
      </p>
    </div>
  );
}
