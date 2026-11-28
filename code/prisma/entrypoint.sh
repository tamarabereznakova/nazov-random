#!/bin/sh
# Dev-time migration entrypoint.
#
# `prisma migrate dev` diffs prisma/schema.prisma against the migration
# history (via a shadow database), writes any missing migration SQL into
# /app/prisma/migrations, and applies it. /app/prisma is bind-mounted to the
# repo's prisma/ folder in docker-compose.yml, so the generated file appears
# on the host. When the schema matches the recorded migrations, this degrades
# to the same behavior as `migrate deploy` (no files written).
set -e

PRISMA_ARGS="--skip-generate"
name_flag=""
if [ -n "$MIGRATION_NAME" ]; then
  name_flag="--name $MIGRATION_NAME"
fi

if [ "$1" != "" ]; then
  # explicit command passthrough: docker compose run --rm migrate <args>
  exec npx prisma "$@"
fi

npx prisma migrate dev $name_flag $PRISMA_ARGS
