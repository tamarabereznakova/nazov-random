-- HNSW index for cosine-distance similarity search over knowledge chunks.
-- Prisma cannot express vector index operator classes, so this migration is hand-written.
CREATE INDEX IF NOT EXISTS "KnowledgeChunk_embedding_hnsw_idx"
  ON "KnowledgeChunk"
  USING hnsw ("embedding" vector_cosine_ops);
