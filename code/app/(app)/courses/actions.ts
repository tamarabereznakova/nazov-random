"use server";

import { CourseRole, Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireCourseAccess, requireRole, requireUser } from "@/lib/auth/guards";
import { visibleModulesWhere } from "@/lib/modules/policy";

export interface FormState {
  error?: string;
  ok?: boolean;
}

const courseSchema = z.object({
  title: z.string().trim().min(1, "Title is required").max(200),
  description: z.string().trim().max(2000).optional(),
});

export async function createCourseAction(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const user = await requireRole(Role.TEACHER, Role.ADMIN);

  const parsed = courseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const course = await prisma.course.create({
    data: {
      title: parsed.data.title,
      description: parsed.data.description || null,
      ownerId: user.id,
      // the owner is enrolled as a teacher so one query answers "my courses"
      enrollments: { create: { userId: user.id, role: CourseRole.TEACHER } },
    },
  });

  revalidatePath("/courses");
  redirect(`/courses/${course.id}`);
}

export async function updateCourseAction(
  courseId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCourseAccess(courseId, "teach");

  const parsed = courseSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  await prisma.course.update({
    where: { id: courseId },
    data: {
      title: parsed.data.title,
      description: parsed.data.description || null,
      isPublished: formData.get("isPublished") === "on",
    },
  });

  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function deleteCourseAction(courseId: string) {
  const { user } = await requireCourseAccess(courseId, "teach");
  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { ownerId: true },
  });
  // deleting a course throws away its files and knowledge — owner or admin only
  if (course.ownerId !== user.id && user.role !== Role.ADMIN) {
    throw new Error("Only the course owner can delete a course");
  }

  await prisma.course.delete({ where: { id: courseId } });
  revalidatePath("/courses");
  redirect("/courses");
}

const enrollSchema = z.object({
  email: z.string().email("Enter a valid email address"),
  role: z.nativeEnum(CourseRole).default(CourseRole.STUDENT),
});

export async function enrollUserAction(
  courseId: string,
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  await requireCourseAccess(courseId, "teach");

  const parsed = enrollSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const user = await prisma.user.findUnique({
    where: { email: parsed.data.email.toLowerCase() },
  });
  if (!user) return { error: "No user with that email address" };

  await prisma.enrollment.upsert({
    where: { userId_courseId: { userId: user.id, courseId } },
    create: { userId: user.id, courseId, role: parsed.data.role },
    update: { role: parsed.data.role },
  });

  revalidatePath(`/courses/${courseId}`);
  return { ok: true };
}

export async function removeEnrollmentAction(courseId: string, userId: string) {
  await requireCourseAccess(courseId, "teach");

  const course = await prisma.course.findUniqueOrThrow({
    where: { id: courseId },
    select: { ownerId: true },
  });
  if (course.ownerId === userId) {
    throw new Error("The course owner cannot be removed from their own course");
  }

  await prisma.enrollment.deleteMany({ where: { courseId, userId } });
  revalidatePath(`/courses/${courseId}`);
}

/** Courses visible to the signed-in user. */
export async function listVisibleCourses() {
  const user = await requireUser();
  return prisma.course.findMany({
    where:
      user.role === Role.ADMIN
        ? {}
        : {
            OR: [{ ownerId: user.id }, { enrollments: { some: { userId: user.id } } }],
          },
    orderBy: { updatedAt: "desc" },
    include: {
      owner: { select: { name: true, email: true } },
      _count: {
        select: {
          sourceFiles: true,
          // same rule as the course page's list: no counting other students'
          // private modules. See the note in dashboard/page.tsx.
          moduleInstances: {
            where: visibleModulesWhere({
              viewerId: user.id,
              viewerCanTeach: user.role === Role.ADMIN,
            }),
          },
          enrollments: true,
        },
      },
    },
  });
}
