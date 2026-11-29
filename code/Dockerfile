# syntax=docker/dockerfile:1

# ---------------------------------------------------------------- deps
FROM node:24-slim AS deps
WORKDIR /app

# openssl is required by Prisma's query engine
RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
COPY prisma ./prisma
# postinstall runs `prisma generate`, so the schema must be in place first
RUN npm ci

# ---------------------------------------------------------------- build
FROM node:24-slim AS builder
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# The build only type-checks and compiles; it never connects to the database.
# These are placeholders so lib/env.ts validation passes at build time.
ENV DATABASE_URL="postgresql://placeholder:placeholder@localhost:5432/placeholder"
ENV AUTH_SECRET="build-time-placeholder"
ENV NEXT_TELEMETRY_DISABLED=1

RUN npx prisma generate && npx next build

# ---------------------------------------------------------------- migrator
# Schema changes and seeding run as a one-shot job, not on app start. This
# stage keeps the full node_modules because the Prisma CLI and tsx have real
# dependency trees — cherry-picking packages into the runtime image does not
# work, and the runtime image should not carry a CLI it never uses.
FROM node:24-slim AS migrator
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV STORAGE_LOCAL_DIR=/app/storage

COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/package.json ./package.json
COPY --from=builder /app/tsconfig.json ./tsconfig.json
COPY --from=builder /app/prisma ./prisma
COPY --from=builder /app/lib ./lib
# the seed builds demo modules from the modules' own schemas
COPY --from=builder /app/modules ./modules

# With no arguments the entrypoint runs `prisma migrate deploy` (applies
# pending migrations and exits); with arguments it runs `npx prisma <args>`,
# e.g. `migrate dev --name x` to generate a migration. prisma/entrypoint.sh
# and docker-compose.yml explain why `migrate dev` is not the default. The
# compose file bind-mounts the repo's prisma/ folder over /app/prisma so
# generated migration SQL lands on the host.
COPY prisma/entrypoint.sh /usr/local/bin/migrate-entrypoint
# A Windows checkout can give the script CRLF line endings, and then Linux
# cannot run it ("/bin/sh^M: not found"). Strip them, whatever git did.
RUN sed -i 's/\r$//' /usr/local/bin/migrate-entrypoint \
  && chmod +x /usr/local/bin/migrate-entrypoint
ENTRYPOINT ["/usr/local/bin/migrate-entrypoint"]

# The same uid/gid as the runtime image's `nextjs` user. The seed job runs as
# this user (see docker-compose.yml), so the files it writes into the shared
# storage volume stay writable by the app — when it ran as root, the app could
# no longer create folders there and every upload failed with EACCES.
RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs --create-home nextjs \
  && mkdir -p /app/storage \
  && chown nextjs:nodejs /app/storage

# No CMD: with the entrypoint, "no arguments" means `prisma migrate deploy`.
# Pass arguments explicitly for anything else.

# ---------------------------------------------------------------- runtime
FROM node:24-slim AS runner
WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends openssl \
  && rm -rf /var/lib/apt/lists/*

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV STORAGE_LOCAL_DIR=/app/storage

RUN groupadd --system --gid 1001 nodejs \
  && useradd --system --uid 1001 --gid nodejs nextjs

# standalone output carries its own minimal node_modules — no npm install here
COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public

# uploaded source files live here; the compose volume keeps them across rebuilds
RUN mkdir -p /app/storage && chown nextjs:nodejs /app/storage
VOLUME ["/app/storage"]

USER nextjs
EXPOSE 3000

CMD ["node", "server.js"]
