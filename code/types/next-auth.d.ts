import type { Role } from "@prisma/client";
import type { DefaultSession } from "next-auth";

/**
 * Session and JWT carry the user id and platform role, so guards can authorize
 * without a database round trip on every request.
 */
declare module "next-auth" {
  interface Session {
    user: { id: string; role: Role } & DefaultSession["user"];
  }
  interface User {
    role: Role;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    id: string;
    role: Role;
  }
}
