"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Role } from "@prisma/client";
import { Card, Select } from "@/components/ui";
import { formatDate } from "@/lib/utils";
import { deleteUserAction, setUserRoleAction } from "./actions";

export function UsersTable({
  users,
  currentUserId,
}: {
  currentUserId: string;
  users: {
    id: string;
    name: string | null;
    email: string;
    role: Role;
    ownedCourses: number;
    enrollments: number;
    createdAt: string;
  }[];
}) {
  const [pending, startTransition] = useTransition();

  return (
    <Card className="overflow-x-auto p-0">
      <table className="w-full text-sm">
        <thead className="border-b border-neutral-200 text-left text-xs uppercase tracking-wide text-neutral-500 dark:border-neutral-800">
          <tr>
            <th className="px-5 py-3 font-medium">User</th>
            <th className="px-5 py-3 font-medium">Role</th>
            <th className="px-5 py-3 font-medium">Courses</th>
            <th className="px-5 py-3 font-medium">Joined</th>
            <th className="px-5 py-3" />
          </tr>
        </thead>
        <tbody>
          {users.map((user) => (
            <tr
              key={user.id}
              className="border-b border-neutral-100 last:border-0 dark:border-neutral-800/60"
            >
              <td className="px-5 py-3">
                <p className="font-medium">{user.name ?? "—"}</p>
                <p className="text-xs text-neutral-500">{user.email}</p>
              </td>
              <td className="px-5 py-3">
                <Select
                  value={user.role}
                  disabled={pending}
                  className="w-36"
                  onChange={(e) =>
                    startTransition(() =>
                      setUserRoleAction(user.id, e.target.value as Role),
                    )
                  }
                >
                  <option value={Role.STUDENT}>Student</option>
                  <option value={Role.TEACHER}>Teacher</option>
                  <option value={Role.ADMIN}>Admin</option>
                </Select>
              </td>
              <td className="px-5 py-3 text-neutral-500">
                {user.ownedCourses} owned · {user.enrollments} enrolled
              </td>
              <td className="px-5 py-3 text-neutral-500">
                {formatDate(user.createdAt)}
              </td>
              <td className="px-5 py-3 text-right">
                {user.id !== currentUserId && (
                  <button
                    disabled={pending}
                    onClick={() => {
                      if (
                        !confirm(
                          `Delete ${user.email}? Their courses, uploads, progress and any study material they created go with them. This cannot be undone.`,
                        )
                      )
                        return;
                      startTransition(() => deleteUserAction(user.id));
                    }}
                    className="text-neutral-400 hover:text-red-600 disabled:opacity-50"
                    aria-label={`Delete ${user.email}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}
