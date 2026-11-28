/**
 * Demo data: one user per role, a course with material already uploaded.
 * Ingestion is left to the UI so the demo shows the pipeline running.
 *
 *   npm run db:seed
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { CourseRole, PrismaClient, Role, SourceFileStatus } from "@prisma/client";
import bcrypt from "bcryptjs";

const prisma = new PrismaClient();

const PASSWORD = "password123";
const STORAGE_DIR = process.env.STORAGE_LOCAL_DIR ?? "./storage";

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

async function main() {
  const hashedPassword = await bcrypt.hash(PASSWORD, 10);

  const [, teacher, student, student2] = await Promise.all([
    upsertUser("admin@example.com", "Ada Admin", Role.ADMIN, hashedPassword),
    upsertUser("teacher@example.com", "Tom Teacher", Role.TEACHER, hashedPassword),
    upsertUser("student@example.com", "Sam Student", Role.STUDENT, hashedPassword),
    upsertUser("student2@example.com", "Zoe Student", Role.STUDENT, hashedPassword),
  ]);

  const course = await prisma.course.upsert({
    where: { id: "seed-course-biology" },
    update: {},
    create: {
      id: "seed-course-biology",
      title: "Introduction to Biology",
      description:
        "A short demo course. Upload material, process it into the knowledge base, then generate modules.",
      ownerId: teacher.id,
      isPublished: true,
    },
  });

  for (const [user, role] of [
    [teacher, CourseRole.TEACHER],
    [student, CourseRole.STUDENT],
    [student2, CourseRole.STUDENT],
  ] as const) {
    await prisma.enrollment.upsert({
      where: { userId_courseId: { userId: user.id, courseId: course.id } },
      update: { role },
      create: { userId: user.id, courseId: course.id, role },
    });
  }

  // one source file, written to storage so the pipeline can actually read it
  const bytes = Buffer.from(SAMPLE, "utf8");
  const checksum = createHash("sha256").update(bytes).digest("hex");
  const storageKey = join("courses", course.id, "seed-photosynthesis.md");

  const full = resolve(process.cwd(), STORAGE_DIR, storageKey);
  await mkdir(dirname(full), { recursive: true });
  await writeFile(full, bytes);

  await prisma.sourceFile.upsert({
    where: { courseId_checksum: { courseId: course.id, checksum } },
    update: { storageKey },
    create: {
      courseId: course.id,
      uploaderId: teacher.id,
      originalName: "photosynthesis.md",
      mimeType: "text/markdown",
      sizeBytes: bytes.byteLength,
      checksum,
      storageKey,
      status: SourceFileStatus.UPLOADED,
    },
  });

  console.log(`
Seed complete.

  admin@example.com     / ${PASSWORD}   (ADMIN)
  teacher@example.com   / ${PASSWORD}   (TEACHER, owns "Introduction to Biology")
  student@example.com   / ${PASSWORD}   (STUDENT, enrolled)
  student2@example.com  / ${PASSWORD}   (STUDENT, enrolled)

Next: sign in as the teacher, open the course and press "Process" on
photosynthesis.md to build the knowledge base, then create a module.
`);
}

async function upsertUser(
  email: string,
  name: string,
  role: Role,
  hashedPassword: string,
) {
  return prisma.user.upsert({
    where: { email },
    update: { role, name },
    create: { email, name, role, hashedPassword },
  });
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
