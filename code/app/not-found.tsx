import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg py-24 text-center">
      <h1 className="text-xl font-semibold">Not found</h1>
      <p className="mt-2 text-sm text-neutral-500">
        That page does not exist, or you do not have access to it.
      </p>
      <Link
        href="/dashboard"
        className="mt-6 inline-block rounded-full bg-brand-600 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
      >
        Back to dashboard
      </Link>
    </div>
  );
}
