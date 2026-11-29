/**
 * Runs a learner's program in a sandbox, through the Piston API
 * (https://github.com/engineer-man/piston): POST {url}/api/v2/execute.
 *
 * docker-compose.yml starts `runner`, a small Piston-compatible service with
 * no network access, a read-only filesystem and tight resource limits (see
 * runner/server.py). CODE_RUNNER_URL can point at a real Piston instead. The
 * public emkc.org instance has been whitelist-only since February 2026.
 *
 * Nothing here throws for an unreachable runner: a demo on bad wifi must show
 * "the runner isn't available" rather than fall over.
 */

export type ProgramResult =
  | {
      ok: true;
      stdout: string;
      stderr: string;
      /** Null when the process was killed. */
      exitCode: number | null;
      timedOut: boolean;
    }
  | { ok: false; reason: "not-configured" | "unavailable" };

interface PistonResponse {
  run?: {
    stdout?: string;
    stderr?: string;
    code?: number | null;
    signal?: string | null;
    /** "TO" = timed out, "RE" = runtime error, … (newer Piston versions) */
    status?: string | null;
  };
  message?: string;
}

export function runnerUrl(): string {
  return (process.env.CODE_RUNNER_URL ?? "").replace(/\/+$/, "");
}

export async function runProgram(opts: {
  code: string;
  stdin: string;
  timeoutMs: number;
  language?: "python";
}): Promise<ProgramResult> {
  const url = runnerUrl();
  if (!url) return { ok: false, reason: "not-configured" };

  try {
    const response = await fetch(`${url}/api/v2/execute`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        language: opts.language ?? "python",
        version: "*",
        files: [{ name: "main.py", content: opts.code }],
        stdin: opts.stdin,
        run_timeout: opts.timeoutMs,
      }),
      // the run's own timeout, plus room for the round trip
      signal: AbortSignal.timeout(opts.timeoutMs + 5_000),
    });
    if (!response.ok) {
      console.error("[code-runner] HTTP", response.status, await response.text().catch(() => ""));
      return { ok: false, reason: "unavailable" };
    }
    const body = (await response.json()) as PistonResponse;
    if (!body.run) {
      console.error("[code-runner] unexpected reply", body.message ?? body);
      return { ok: false, reason: "unavailable" };
    }
    const timedOut = body.run.status === "TO" || body.run.signal === "SIGKILL";
    return {
      ok: true,
      stdout: body.run.stdout ?? "",
      stderr: body.run.stderr ?? "",
      exitCode: body.run.code ?? null,
      timedOut,
    };
  } catch (err) {
    console.error("[code-runner] unreachable", err instanceof Error ? err.message : err);
    return { ok: false, reason: "unavailable" };
  }
}
