import { Role } from "@prisma/client";
import { prisma } from "@/lib/db";
import { headers } from "next/headers";
import { requireRole } from "@/lib/auth/guards";
import { toolOrigin } from "@/lib/lms/config";
import { getMoodleOverview } from "@/lib/lms/overview";
import { Card, PageHeader } from "@/components/ui";
import { getAiSettingsView } from "@/lib/ai/settings";
import { ai } from "@/lib/ai/client";
import type { ModelCatalog } from "@/lib/ai/catalog";
import { PIPELINE_VERSION } from "@/lib/ai/models";
import { listModules } from "@/lib/modules/registry";
import { AiConfigForm } from "./ai-config-form";
import { MoodlePanel } from "./moodle-panel";
import { UsersTable } from "./users-table";
import { CreateUserForm } from "./create-user-form";

export default async function AdminPage() {
  const admin = await requireRole(Role.ADMIN);

  const [users, counts, aiSettings] = await Promise.all([
    prisma.user.findMany({
      orderBy: [{ role: "asc" }, { createdAt: "asc" }],
      include: {
        _count: { select: { ownedCourses: true, enrollments: true, progress: true } },
      },
    }),
    Promise.all([
      prisma.course.count(),
      prisma.sourceFile.count(),
      prisma.knowledgeDocument.count(),
      prisma.knowledgeChunk.count(),
      prisma.moduleInstance.count(),
    ]),
    getAiSettingsView(),
  ]);

  // A provider that is down, or has no /models endpoint, must not take the
  // whole admin page with it — the form falls back to free text.
  const models: ModelCatalog = await ai
    .models()
    .catch(() => ({ chat: [], embedding: [], all: [] }));

  const [courses, files, documents, chunks, modules] = counts;

  // The address Moodle should be told to use for this app: AUTH_URL when set,
  // otherwise the one this very request came in on.
  const h = await headers();
  const origin = toolOrigin(
    `${h.get("x-forwarded-proto") ?? "http"}://${h.get("x-forwarded-host") ?? h.get("host") ?? "localhost"}/`,
  );
  const moodle = await getMoodleOverview(origin);

  return (
    <>
      <PageHeader
        title="Administration"
        description="Users, roles and platform state."
      />

      <div className="mb-8 grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          ["Users", users.length],
          ["Courses", courses],
          ["Source files", files],
          ["Documents", documents],
          ["Chunks", chunks],
          ["Modules", modules],
        ].map(([label, value]) => (
          <Card key={String(label)} className="p-4">
            <p className="text-xs text-neutral-500">{label}</p>
            <p className="mt-1 text-xl font-semibold">{value}</p>
          </Card>
        ))}
      </div>

      <Card className="mb-8">
        <h2 className="mb-3 font-medium">Pipeline</h2>
        <dl className="grid gap-2 text-sm sm:grid-cols-2">
          <div className="flex justify-between gap-4">
            <dt className="text-neutral-500">Ingestion pipeline version</dt>
            <dd>{PIPELINE_VERSION}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-neutral-500">AI mode</dt>
            <dd>{aiSettings.effectiveMocked ? "mock (offline fixtures)" : "live"}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-neutral-500">Registered module types</dt>
            <dd>{listModules().map((m) => m.key).join(", ")}</dd>
          </div>
        </dl>
      </Card>

      <section className="mb-8">
        <h2 className="mb-4 text-lg font-medium">AI configuration</h2>
        <AiConfigForm settings={aiSettings} models={models} />
      </section>

      <section className="mb-8">
        <h2 className="mb-4 text-lg font-medium">Moodle</h2>
        <MoodlePanel overview={moodle} />
      </section>

      <section className="mb-8">
        <h2 className="mb-4 text-lg font-medium">Create user</h2>
        <CreateUserForm />
      </section>

      <section>
        <h2 className="mb-4 text-lg font-medium">Users</h2>
        <UsersTable
          currentUserId={admin.id}
          users={users.map((u) => ({
            id: u.id,
            name: u.name,
            email: u.email,
            role: u.role,
            ownedCourses: u._count.ownedCourses,
            enrollments: u._count.enrollments,
            createdAt: u.createdAt.toISOString(),
          }))}
        />
      </section>
    </>
  );
}
