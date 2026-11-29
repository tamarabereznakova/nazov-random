"use client";

import { useActionState, useState, useTransition } from "react";
import { RefreshCw, Trash2 } from "lucide-react";
import { Badge, Button, Card, ErrorText, Input, Label, Textarea } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import type { MoodleOverview } from "@/lib/lms/overview";
import { DEFAULT_ROLE_MAP } from "@/lib/lms/roles";
import {
  createPlatformAction,
  deletePlatformAction,
  retryAllGradesAction,
  retryGradeAction,
  setPlatformEnabledAction,
  syncRosterAction,
  type MoodleFormState,
} from "./moodle-actions";

const DEFAULT_ROLE_MAP_JSON = JSON.stringify(DEFAULT_ROLE_MAP, null, 2);

const STATUS_TONE = { SENT: "green", FAILED: "red", PENDING: "amber" } as const;

/** A value to paste into Moodle, read-only and easy to select. */
function Copyable({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <Label>{label}</Label>
      <Input readOnly value={value} onFocus={(e) => e.currentTarget.select()} className="font-mono text-xs" />
    </div>
  );
}

export function MoodlePanel({ overview }: { overview: MoodleOverview }) {
  const [state, formAction, creating] = useActionState<MoodleFormState, FormData>(createPlatformAction, {});
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<MoodleFormState>({});

  const run = (fn: () => Promise<MoodleFormState | void>) =>
    startTransition(async () => setNotice((await fn()) ?? {}));

  return (
    <div className="space-y-6">
      <Card>
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h3 className="font-medium">Moodle (LTI 1.3)</h3>
          <Badge tone={overview.enabled ? "green" : "amber"}>{overview.enabled ? "enabled" : "disabled"}</Badge>
          {overview.adapter === "log" && <Badge tone="blue">grades are only logged</Badge>}
          {overview.allowInsecure && <Badge tone="red">insecure URLs allowed</Badge>}
        </div>

        {!overview.enabled && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
            The integration is switched off, so no launch can be made and every <code>/api/lti</code> address
            answers 404. Set <code>MOODLE_ENABLED=1</code> in the environment and restart. You can register a
            platform below in the meantime.
          </p>
        )}

        <p className="mb-3 text-sm text-neutral-500">
          In Moodle, add this app as an external tool (Site administration → Plugins → Activity modules →
          External tool → Manage tools → configure a tool manually) with <b>LTI version 1.3</b>, the values
          below, <b>Public key type: keyset URL</b>, and the <b>Assignment and Grade Services</b> and{" "}
          <b>Names and Role Provisioning</b> services switched on. Set the activity&apos;s launch container to{" "}
          <b>New window</b>. Moodle then shows the platform values to enter in the form further down.
        </p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Copyable label="Initiate login URL" value={overview.urls.login} />
          <Copyable label="Redirection URI / Tool URL" value={overview.urls.launch} />
          <Copyable label="Public keyset URL" value={overview.urls.jwks} />
        </div>
      </Card>

      {(notice.error || notice.message) && (
        <div>
          <ErrorText>{notice.error}</ErrorText>
          {notice.message && <p className="text-sm text-emerald-600">{notice.message}</p>}
        </div>
      )}

      {/* ---------------------------------------------------------------- platforms */}
      <div className="space-y-3">
        <h3 className="font-medium">Registered platforms</h3>
        {overview.platforms.length === 0 && (
          <Card>
            <p className="text-sm text-neutral-500">
              None yet. A launch from any Moodle site that is not listed here is refused.
            </p>
          </Card>
        )}
        {overview.platforms.map((p) => (
          <Card key={p.id}>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium">{p.name}</p>
                  <Badge tone={p.enabled ? "green" : "neutral"}>{p.enabled ? "enabled" : "disabled"}</Badge>
                  <Badge tone={p.gradePassback ? "blue" : "neutral"}>
                    {p.gradePassback ? "sends grades" : "no grades"}
                  </Badge>
                  {!p.roleMapValid && <Badge tone="red">role map invalid: everyone is a student</Badge>}
                </div>
                <p className="mt-1 break-all font-mono text-xs text-neutral-500">{p.issuer}</p>
                <p className="mt-2 text-xs text-neutral-500">
                  {p.users} people · {p.courses} courses · {p.placements} placed modules
                </p>
                <p className="mt-2 text-xs text-neutral-500">
                  Roles:{" "}
                  {Object.entries(p.roleMap).map(([lti, mine]) => `${lti} → ${mine.toLowerCase()}`).join(", ") ||
                    "none mapped"}
                  {p.roleMap.Administrator === "ADMIN" && (
                    <span className="ml-1 font-medium text-amber-600">
                      (a Moodle administrator becomes an administrator here)
                    </span>
                  )}
                </p>
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  variant="secondary"
                  disabled={pending}
                  onClick={() => run(() => setPlatformEnabledAction(p.id, !p.enabled))}
                >
                  {p.enabled ? "Disable" : "Enable"}
                </Button>
                <Button
                  variant="danger"
                  disabled={pending}
                  onClick={() => {
                    if (!confirm(`Remove ${p.name}? Its course and person links are deleted; the accounts it created are kept.`)) return;
                    run(() => deletePlatformAction(p.id));
                  }}
                  aria-label={`Remove ${p.name}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </Card>
        ))}
      </div>

      <Card>
        <h3 className="mb-4 font-medium">Register a platform</h3>
        <form action={formAction} className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Label htmlFor="m-name">Name</Label>
            <Input id="m-name" name="name" required placeholder="University Moodle" />
          </div>
          <div>
            <Label htmlFor="m-issuer">Platform ID (issuer)</Label>
            <Input id="m-issuer" name="issuer" required placeholder="https://moodle.example.edu" />
          </div>
          <div>
            <Label htmlFor="m-client">Client ID</Label>
            <Input id="m-client" name="clientId" required />
          </div>
          <div>
            <Label htmlFor="m-deploy">Deployment ID</Label>
            <Input id="m-deploy" name="deploymentId" required />
          </div>
          <div>
            <Label htmlFor="m-auth">Authentication request URL</Label>
            <Input id="m-auth" name="authUrl" required placeholder="https://moodle.example.edu/mod/lti/auth.php" />
          </div>
          <div>
            <Label htmlFor="m-token">Access token URL</Label>
            <Input id="m-token" name="tokenUrl" required placeholder="https://moodle.example.edu/mod/lti/token.php" />
          </div>
          <div>
            <Label htmlFor="m-jwks">Public keyset URL</Label>
            <Input id="m-jwks" name="jwksUrl" required placeholder="https://moodle.example.edu/mod/lti/certs.php" />
          </div>
          <div className="sm:col-span-2">
            <Label htmlFor="m-roles">Role map</Label>
            <Textarea id="m-roles" name="roleMap" rows={5} defaultValue={DEFAULT_ROLE_MAP_JSON} className="font-mono text-xs" />
            <p className="mt-1 text-xs text-neutral-500">
              Moodle role name → role here (STUDENT, TEACHER or ADMIN). The most privileged match wins; a role
              not listed gets nothing. The default makes a Moodle <b>Administrator</b> an administrator here:
              change it to <code>TEACHER</code> if you do not want that. Roles are re-read on every launch.
            </p>
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" name="gradePassback" defaultChecked className="h-4 w-4" />
            Send quiz scores to this platform&apos;s gradebook by default
          </label>
          <div className="sm:col-span-2">
            <ErrorText>{state.error}</ErrorText>
            {state.message && <p className="mb-2 text-sm text-emerald-600">{state.message}</p>}
            <Button type="submit" disabled={creating}>
              {creating ? "Registering…" : "Register platform"}
            </Button>
          </div>
        </form>
      </Card>

      {/* ---------------------------------------------------------------- courses */}
      {overview.courses.length > 0 && (
        <Card>
          <h3 className="mb-3 font-medium">Linked courses</h3>
          <ul className="divide-y divide-neutral-100 dark:divide-neutral-800">
            {overview.courses.map((c) => (
              <li key={`${c.courseId}-${c.platform}`} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span>
                  {c.title} <span className="text-xs text-neutral-500">on {c.platform}</span>
                </span>
                <Button
                  variant="secondary"
                  disabled={pending || !c.hasRoster}
                  title={c.hasRoster ? "Enrol everyone on the Moodle course roster" : "The platform has not offered a roster for this course"}
                  onClick={() => run(() => syncRosterAction(c.courseId))}
                >
                  <RefreshCw className="h-4 w-4" /> Sync roster
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* ---------------------------------------------------------------- grades */}
      <Card>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h3 className="font-medium">Grades sent to Moodle</h3>
            <Badge tone="green">{overview.gradeCounts.sent} sent</Badge>
            {overview.gradeCounts.failed > 0 && <Badge tone="red">{overview.gradeCounts.failed} failed</Badge>}
            {overview.gradeCounts.pending > 0 && <Badge tone="amber">{overview.gradeCounts.pending} pending</Badge>}
          </div>
          {overview.gradeCounts.failed + overview.gradeCounts.pending > 0 && (
            <Button variant="secondary" disabled={pending} onClick={() => run(retryAllGradesAction)}>
              <RefreshCw className="h-4 w-4" /> Retry failed
            </Button>
          )}
        </div>
        {overview.grades.length === 0 ? (
          <p className="text-sm text-neutral-500">
            Nothing yet. A grade is sent when a student submits a quiz that an instructor placed on a Moodle activity.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-neutral-500">
                <tr>
                  <th className="py-2 pr-4 font-medium">Student</th>
                  <th className="py-2 pr-4 font-medium">Module</th>
                  <th className="py-2 pr-4 font-medium">Score</th>
                  <th className="py-2 pr-4 font-medium">Status</th>
                  <th className="py-2 pr-4 font-medium">When</th>
                  <th className="py-2" />
                </tr>
              </thead>
              <tbody>
                {overview.grades.map((g) => (
                  <tr key={g.id} className="border-t border-neutral-100 align-top dark:border-neutral-800">
                    <td className="py-2 pr-4">{g.student}</td>
                    <td className="py-2 pr-4">
                      {g.module} <span className="text-xs text-neutral-500">· {g.platform}</span>
                    </td>
                    <td className="py-2 pr-4">{Math.round(g.score)}%</td>
                    <td className="py-2 pr-4">
                      <Badge tone={STATUS_TONE[g.status]}>{g.status.toLowerCase()}</Badge>
                      {g.lastError && g.status !== "SENT" && (
                        <p className="mt-1 max-w-xs text-xs text-red-600 dark:text-red-400">{g.lastError}</p>
                      )}
                    </td>
                    <td className="py-2 pr-4 text-neutral-500">{formatDate(g.createdAt)}</td>
                    <td className="py-2 text-right">
                      {g.status !== "SENT" && (
                        <Button variant="secondary" disabled={pending} onClick={() => run(() => retryGradeAction(g.id))}>
                          Retry
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
