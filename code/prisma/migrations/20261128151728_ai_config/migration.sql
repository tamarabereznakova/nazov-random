-- NOTE: `prisma migrate dev` wants to drop KnowledgeChunk_embedding_hnsw_idx on
-- every migration, because a vector operator-class index cannot be expressed in
-- schema.prisma and so looks like drift. The DROP was removed by hand. Check for
-- it in each new migration: losing the index does not break queries, it just
-- makes every search a sequential scan.

-- CreateTable
CREATE TABLE "AiConfig" (
    "id" TEXT NOT NULL DEFAULT 'singleton',
    "baseUrl" TEXT,
    "apiKeyCipher" TEXT,
    "apiKeyHint" TEXT,
    "chatModel" TEXT,
    "embeddingModel" TEXT,
    "mockMode" BOOLEAN NOT NULL DEFAULT false,
    "verifiedDimensions" INTEGER,
    "verifiedAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedById" TEXT,

    CONSTRAINT "AiConfig_pkey" PRIMARY KEY ("id")
);

-- AddForeignKey
ALTER TABLE "AiConfig" ADD CONSTRAINT "AiConfig_updatedById_fkey" FOREIGN KEY ("updatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
