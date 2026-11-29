import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { allowInsecure, moodleEnabled, toolUrls } from "./config";
import { parseRoleMap } from "./identity";

/**
 * What the Administration page shows about the Moodle integration. Plain,
 * serialisable data (dates as strings) so it can cross to a client component.
 * Never includes the tool's private key or any secret: platforms have none.
 */
export interface MoodleOverview {
  enabled: boolean;
  adapter: string;
  allowInsecure: boolean;
  urls: { login: string; launch: string; jwks: string };
  platforms: {
    id: string;
    name: string;
    issuer: string;
    clientId: string;
    deploymentId: string;
    authUrl: string;
    tokenUrl: string;
    jwksUrl: string;
    roleMap: Record<string, string>;
    roleMapValid: boolean;
    gradePassback: boolean;
    enabled: boolean;
    users: number;
    courses: number;
    placements: number;
  }[];
  grades: {
    id: string;
    status: "PENDING" | "SENT" | "FAILED";
    score: number;
    attempts: number;
    lastError: string | null;
    createdAt: string;
    student: string;
    module: string;
    platform: string;
  }[];
  gradeCounts: { pending: number; sent: number; failed: number };
  courses: { courseId: string; title: string; platform: string; hasRoster: boolean }[];
}

export async function getMoodleOverview(origin: string): Promise<MoodleOverview> {
  const [platforms, grades, byStatus, courses] = await Promise.all([
    prisma.lmsPlatform.findMany({
      orderBy: { createdAt: "asc" },
      include: { _count: { select: { userLinks: true, courseLinks: true, resourceLinks: true } } },
    }),
    prisma.lmsGradeSync.findMany({
      orderBy: { createdAt: "desc" },
      take: 15,
      include: {
        user: { select: { name: true, email: true } },
        resourceLink: {
          include: {
            moduleInstance: { select: { title: true } },
            platform: { select: { name: true } },
          },
        },
      },
    }),
    prisma.lmsGradeSync.groupBy({ by: ["status"], _count: { _all: true } }),
    prisma.lmsCourseLink.findMany({
      orderBy: { createdAt: "asc" },
      take: 50,
      include: { course: { select: { id: true, title: true } }, platform: { select: { name: true } } },
    }),
  ]);

  const count = (s: string) => byStatus.find((r) => r.status === s)?._count._all ?? 0;

  return {
    enabled: moodleEnabled(),
    adapter: env.MOODLE_ADAPTER,
    allowInsecure: allowInsecure(),
    urls: toolUrls(origin),
    platforms: platforms.map((p) => {
      const { map, valid } = parseRoleMap(p.roleMap);
      return {
        id: p.id,
        name: p.name,
        issuer: p.issuer,
        clientId: p.clientId,
        deploymentId: p.deploymentId,
        authUrl: p.authUrl,
        tokenUrl: p.tokenUrl,
        jwksUrl: p.jwksUrl,
        roleMap: map,
        roleMapValid: valid,
        gradePassback: p.gradePassback,
        enabled: p.enabled,
        users: p._count.userLinks,
        courses: p._count.courseLinks,
        placements: p._count.resourceLinks,
      };
    }),
    grades: grades.map((g) => ({
      id: g.id,
      status: g.status,
      score: g.score,
      attempts: g.attempts,
      lastError: g.lastError,
      createdAt: g.createdAt.toISOString(),
      student: g.user.name ?? g.user.email,
      module: g.resourceLink.moduleInstance.title,
      platform: g.resourceLink.platform.name,
    })),
    gradeCounts: { pending: count("PENDING"), sent: count("SENT"), failed: count("FAILED") },
    courses: courses.map((c) => ({
      courseId: c.course.id,
      title: c.course.title,
      platform: c.platform.name,
      hasRoster: Boolean(c.membershipsUrl),
    })),
  };
}
