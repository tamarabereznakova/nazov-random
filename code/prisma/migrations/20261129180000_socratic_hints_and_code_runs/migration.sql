-- Socratic tutoring and coding exercises. Purely additive.
--
-- Question gets the hint ladder (hintLevel 1-3) and the concept the student
-- was stuck on; CodeRun records each "Run tests" of a coding module, written
-- only by the server. Written by hand, without the DROP INDEX of the HNSW
-- index that `prisma migrate diff` always emits (see
-- 20261128233600_recreate_embedding_hnsw_index).

-- AlterTable
ALTER TABLE "Question" ADD COLUMN "concept" TEXT,
ADD COLUMN "hintLevel" INTEGER;

-- CreateTable
CREATE TABLE "CodeRun" (
    "id" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "moduleInstanceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "passed" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "results" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CodeRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CodeRun_moduleInstanceId_userId_createdAt_idx" ON "CodeRun"("moduleInstanceId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "CodeRun_courseId_idx" ON "CodeRun"("courseId");

-- AddForeignKey
ALTER TABLE "CodeRun" ADD CONSTRAINT "CodeRun_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodeRun" ADD CONSTRAINT "CodeRun_moduleInstanceId_fkey" FOREIGN KEY ("moduleInstanceId") REFERENCES "ModuleInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CodeRun" ADD CONSTRAINT "CodeRun_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
