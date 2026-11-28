import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { env } from "@/lib/env";
import { verifyPassword } from "./password";

export const credentialsSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  adapter: PrismaAdapter(prisma),
  secret: env.AUTH_SECRET,
  // Outside dev, Auth.js rejects requests whose Host header it was not told to
  // trust, which breaks any containerised or proxied deployment. Next already
  // terminates the request, so the host it reports is the one to honour. Set
  // AUTH_URL when running behind a proxy that rewrites the host.
  trustHost: true,
  // JWT sessions: the role travels in the token, so guards do not hit the
  // database on every request. The adapter is still used for user records.
  session: { strategy: "jwt" },
  pages: { signIn: "/sign-in" },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(raw) {
        const parsed = credentialsSchema.safeParse(raw);
        if (!parsed.success) return null;

        const user = await prisma.user.findUnique({
          where: { email: parsed.data.email.toLowerCase() },
        });
        if (!user?.hashedPassword) return null;

        const ok = await verifyPassword(parsed.data.password, user.hashedPassword);
        if (!ok) return null;

        return { id: user.id, email: user.email, name: user.name, role: user.role };
      },
    }),
  ],
  callbacks: {
    // The token carries identity only. It is never the authority on whether
    // the account still exists or what role it has: both are re-read from the
    // database by getSessionUser() in lib/auth/guards.ts, so deleting or
    // demoting a user takes effect on their very next request rather than
    // whenever their JWT happens to expire.
    async jwt({ token, user }) {
      if (user) {
        token.id = user.id as string;
        token.role = user.role;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.id) {
        session.user.id = token.id;
        session.user.role = token.role;
      }
      return session;
    },
  },
});
