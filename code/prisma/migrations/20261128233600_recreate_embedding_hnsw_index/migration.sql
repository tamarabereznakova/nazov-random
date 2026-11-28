-- Recreate the HNSW index on KnowledgeChunk.embedding.
--
-- Hand-written, like the other vector-index migrations: Prisma cannot express
-- a vector operator-class index, so every generated migration reads the index
-- as drift and drops it. 20261128195607_topic_mastery shipped with that DROP
-- left in, so the recorded history ends with the index gone while a live
-- database kept it — and the next `prisma migrate dev` offered to reset the
-- whole database to reconcile the two.
--
-- This migration records the index's existence in history, so history and a
-- provisioned database agree again. No DROP is needed: the topic_mastery
-- migration already removed it everywhere that history was applied.

CREATE INDEX IF NOT EXISTS "KnowledgeChunk_embedding_hnsw_idx"
  ON "KnowledgeChunk"
  USING hnsw ("embedding" vector_cosine_ops);
