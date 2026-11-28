"use server";

import { Role } from "@prisma/client";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireRole } from "@/lib/auth/guards";
import { hashPassword } from "@/lib/auth/password";

export interface AdminState {
  error?: string;
  message?: string;
}

export async function setUserRoleAction(userId: string, role: Role) {
  const admin = await requireRole(Role.ADMIN);

  // an admin demoting themselves could leave the platform with none
  if (userId === admin.id && role !== Role.ADMIN) {
    const otherAdmins = await prisma.user.count({
      where: { role: Role.ADMIN, id: { not: admin.id } },
    });
    if (otherAdmins === 0) {
      throw new Error("You are the only admin — promote someone else first");
    }
  }

  await prisma.user.update({ where: { id: userId }, data: { role } });
  revalidatePath("/admin");
}

const createUserSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(100),
  email: z.string().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.nativeEnum(Role),
});

export async function createUserAction(
  _prev: AdminState,
  formData: FormData,
): Promise<AdminState> {
  await requireRole(Role.ADMIN);

  const parsed = createUserSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0].message };

  const email = parsed.data.email.toLowerCase();
  if (await prisma.user.findUnique({ where: { email } })) {
    return { error: "An account with that email already exists" };
  }

  await prisma.user.create({
    data: {
      email,
      name: parsed.data.name,
      role: parsed.data.role,
      hashedPassword: await hashPassword(parsed.data.password),
    },
  });

  revalidatePath("/admin");
  return { message: `Created ${email}.` };
}

export async function deleteUserAction(userId: string) {
  const admin = await requireRole(Role.ADMIN);
  if (userId === admin.id) throw new Error("You cannot delete your own account");

  await prisma.user.delete({ where: { id: userId } });
  revalidatePath("/admin");
}
