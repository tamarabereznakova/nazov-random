import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { CourseRole, type PrismaClient, SourceFileStatus } from "@prisma/client";

/**
 * The e2e check's own course: a short English biology text whose sections the
 * checks search for ("the Calvin cycle"). It used to come from the demo seed;
 * the demo is now a Python course, so the e2e brings its fixture along.
 * Needs the seeded teacher and students. Idempotent.
 */
const COURSE_ID = "e2e-course-biology";

const SAMPLE = `# Photosynthesis

Photosynthesis is the process by which green plants, algae and some bacteria
convert light energy into chemical energy stored as glucose. It takes place
mainly in the leaves, inside organelles called chloroplasts.

## Light-dependent reactions

The light-dependent reactions occur in the thylakoid membranes. Chlorophyll
absorbs light, mostly in the blue and red parts of the spectrum, and uses that
energy to split water molecules. This releases oxygen as a by-product and
produces ATP and NADPH, which carry energy to the next stage.

## The Calvin cycle

The Calvin cycle takes place in the stroma and does not require light directly.
Carbon dioxide from the atmosphere is fixed by the enzyme RuBisCO and, using the
ATP and NADPH from the light-dependent reactions, is converted into glucose.
Because it does not need light itself, this stage is often called the
light-independent stage.

## Limiting factors

Three factors commonly limit the rate of photosynthesis: light intensity, carbon
dioxide concentration and temperature. Increasing light intensity raises the rate
until another factor becomes limiting. Temperature affects enzyme activity, so
very high temperatures denature RuBisCO and the rate falls sharply.

## Why it matters

Photosynthesis is the entry point for almost all energy in the biosphere. It also
produces the atmospheric oxygen that aerobic respiration depends on, which links
plant physiology directly to the carbon and oxygen cycles.
`;

export async function ensureBiologyFixture(prisma: PrismaClient): Promise<void> {
  const users = await prisma.user.findMany({
    where: { email: { in: ["teacher@example.com", "student@example.com", "student2@example.com"] } },
  });
  const byEmail = (email: string) => {
    const user = users.find((u) => u.email === email);
    if (!user) throw new Error(`${email} is missing — run the seed first`);
    return user;
  };
  const teacher = byEmail("teacher@example.com");

  await prisma.course.upsert({
    where: { id: COURSE_ID },
    update: {},
    create: {
      id: COURSE_ID,
      title: "Introduction to Biology (e2e)",
      description: "Fixture for scripts/e2e-check.ts.",
      ownerId: teacher.id,
      isPublished: true,
    },
  });
  for (const [email, role] of [
    ["teacher@example.com", CourseRole.TEACHER],
    ["student@example.com", CourseRole.STUDENT],
    ["student2@example.com", CourseRole.STUDENT],
  ] as const) {
    const user = byEmail(email);
    await prisma.enrollment.upsert({
      where: { userId_courseId: { userId: user.id, courseId: COURSE_ID } },
      update: { role },
      create: { userId: user.id, courseId: COURSE_ID, role },
    });
  }

  const bytes = Buffer.from(SAMPLE, "utf8");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const storageKey = join("courses", COURSE_ID, "photosynthesis.md");
  const full = resolve(process.cwd(), process.env.STORAGE_LOCAL_DIR ?? "./storage", storageKey);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);

  await prisma.sourceFile.upsert({
    where: { courseId_checksum: { courseId: COURSE_ID, checksum } },
    update: { storageKey },
    create: {
      courseId: COURSE_ID,
      uploaderId: teacher.id,
      originalName: "photosynthesis.md",
      mimeType: "text/markdown",
      sizeBytes: bytes.byteLength,
      checksum,
      storageKey,
      status: SourceFileStatus.UPLOADED,
    },
  });
}
