import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth/guards";
import { CredentialsForm } from "../credentials-form";

export default async function SignUpPage() {
  if (await getSessionUser()) redirect("/dashboard");

  return (
    <div className="rounded-xl border border-neutral-200 bg-white p-6 dark:border-neutral-800 dark:bg-neutral-900">
      <h2 className="mb-5 text-lg font-medium">Create an account</h2>
      <CredentialsForm mode="sign-up" />
      <p className="mt-5 text-center text-sm text-neutral-500">
        Already registered?{" "}
        <Link href="/sign-in" className="font-medium underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}
