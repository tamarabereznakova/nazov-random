-- Embedding width: 1536 -> 1024.
--
-- The hackathon provider serves bge-m3 (1,024 numbers per vector) and
-- qwen3-embedding-4b (2,560); nothing is 1,536 wide, which was OpenAI's
-- text-embedding-3-small.
--
-- Hand-written. `prisma migrate dev` cannot see this change at all: it does not
-- diff `Unsupported(...)` columns, so it generated only a DROP INDEX (the
-- hand-made HNSW index reads as drift). Everything below is therefore explicit.

-- The index is tied to the old width and must go before the column can change.
DROP INDEX IF EXISTS "KnowledgeChunk_embedding_hnsw_idx";

-- Existing vectors are 1536 wide and cannot be cast to 1024. The knowledge layer
-- is a rebuildable cache by design, so they are cleared; the chunks, headings and
-- concepts all stay. Re-process each source file to embed them again. Until then
-- vector search simply returns nothing for those chunks (it skips NULL vectors).
UPDATE "KnowledgeChunk" SET "embedding" = NULL;

ALTER TABLE "KnowledgeChunk" ALTER COLUMN "embedding" TYPE vector(1024);

-- Recreated at the new width. Without it every search is a sequential scan.
CREATE INDEX "KnowledgeChunk_embedding_hnsw_idx"
  ON "KnowledgeChunk"
  USING hnsw ("embedding" vector_cosine_ops);
