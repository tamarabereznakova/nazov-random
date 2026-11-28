#!/bin/sh
# Migration entrypoint.
#
# Default: `prisma migrate deploy` — applies pending migrations from
# /app/prisma/migrations and exits. It never prompts, never resets data and
# never generates SQL, so `docker compose up` stays deterministic and safe in
# non-interactive environments (containers, CI).
#
# `migrate dev` is deliberately not the default: on drift it prompts for a
# full database reset (which aborts without a TTY, e.g. exit 130), and
# because schema.prisma cannot express the HNSW index on
# KnowledgeChunk.embedding, a dev run would generate a migration holding
# `DROP INDEX "KnowledgeChunk_embedding_hnsw_idx"` on every schema change.
# To create a migration after editing schema.prisma, run it explicitly from a
# machine with a TTY:
#
#   docker compose run --rm migrate migrate dev --name add_feature
#
# /app/prisma is bind-mounted to the repo's prisma/ folder, so the generated
# file lands back in the repo.
set -e

if [ "$1" != "" ]; then
  # explicit command passthrough: docker compose run --rm migrate <args>
  exec npx prisma "$@"
fi

npx prisma migrate deploy
