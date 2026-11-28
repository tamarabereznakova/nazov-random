"use client";

import { useActionState } from "react";
import { Role } from "@prisma/client";
import { Button, Card, ErrorText, Input, Label, Select } from "@/components/ui";
import { createUserAction, type AdminState } from "./actions";

export function CreateUserForm() {
  const [state, formAction, pending] = useActionState<AdminState, FormData>(
    createUserAction,
    {},
  );

  return (
    <Card>
      <form action={formAction} className="grid gap-4 sm:grid-cols-4">
        <div>
          <Label htmlFor="admin-name">Name</Label>
          <Input id="admin-name" name="name" required />
        </div>
        <div>
          <Label htmlFor="admin-email">Email</Label>
          <Input id="admin-email" name="email" type="email" required />
        </div>
        <div>
          <Label htmlFor="admin-password">Temporary password</Label>
          <Input
            id="admin-password"
            name="password"
            type="password"
            required
            minLength={8}
          />
        </div>
        <div>
          <Label htmlFor="admin-role">Role</Label>
          <Select id="admin-role" name="role" defaultValue={Role.STUDENT}>
            <option value={Role.STUDENT}>Student</option>
            <option value={Role.TEACHER}>Teacher</option>
            <option value={Role.ADMIN}>Admin</option>
          </Select>
        </div>

        <div className="sm:col-span-4">
          <ErrorText>{state.error}</ErrorText>
          {state.message && (
            <p className="mb-2 text-sm text-emerald-600">{state.message}</p>
          )}
          <Button type="submit" disabled={pending}>
            {pending ? "Creating…" : "Create user"}
          </Button>
        </div>
      </form>
    </Card>
  );
}
