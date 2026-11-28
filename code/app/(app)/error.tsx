"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  // guards throw these; the message is safe to show
  const isAccessError = /not have access|must be signed in|Requires role/i.test(
    error.message,
  );

  return (
    <div className="mx-auto max-w-lg py-16 text-center">
      <h1 className="text-xl font-semibold">
        {isAccessError ? "No access" : "Something went wrong"}
      </h1>
      <p className="mt-2 text-sm text-neutral-500">
        {isAccessError
          ? error.message
          : "The action could not be completed. The details were logged to the server console."}
      </p>
      <div className="mt-6 flex justify-center gap-3">
        <button
          onClick={reset}
          className="rounded-lg border border-neutral-300 px-4 py-2 text-sm font-medium hover:bg-neutral-100 dark:border-neutral-700 dark:hover:bg-neutral-800"
        >
          Try again
        </button>
        <Link
          href="/dashboard"
          className="rounded-lg bg-neutral-900 px-4 py-2 text-sm font-medium text-white dark:bg-white dark:text-neutral-900"
        >
          Back to dashboard
        </Link>
      </div>
    </div>
  );
}
