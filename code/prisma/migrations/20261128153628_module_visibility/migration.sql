-- Study material is becoming student-owned and private by default. The owner
-- chose to discard the existing teacher-created modules rather than migrate
-- them: cascades remove their ModuleContent and ModuleProgress too.
DELETE FROM "ModuleInstance";

-- CreateEnum
CREATE TYPE "ModuleVisibility" AS ENUM ('PRIVATE', 'SHARED');

-- NOTE: `prisma migrate dev` also emits DROP INDEX
-- "KnowledgeChunk_embedding_hnsw_idx" here, because a vector operator-class index
-- cannot be expressed in schema.prisma and reads as drift. Removed by hand —
-- losing it would turn every vector search into a sequential scan.

-- AlterTable
ALTER TABLE "ModuleInstance" ADD COLUMN     "visibility" "ModuleVisibility" NOT NULL DEFAULT 'PRIVATE';

-- CreateIndex
CREATE INDEX "ModuleInstance_courseId_createdById_idx" ON "ModuleInstance"("courseId", "createdById");
