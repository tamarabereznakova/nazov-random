import { prisma } from "@/lib/db";

/**
 * How wide the embedding column actually is.
 *
 * The database is the authority, not a constant in the code: the width is fixed
 * when the column is created (`vector(N)`), so a second copy of N in TypeScript
 * can only ever drift from it. Asking Postgres means switching embedding models
 * needs a migration and nothing else.
 *
 * pgvector stores the declared dimension as the column's type modifier, so it
 * can be read straight from the catalog.
 */

/** Used only when the catalog cannot be read (database unreachable). It sizes
 *  mock vectors and skips nothing important: real embeddings are still checked
 *  against the column by Postgres itself on insert. */
export const FALLBACK_EMBEDDING_DIMENSIONS = 1024;

// Cached once found: the width only changes through a migration, which restarts
// the process. A failed lookup is deliberately not cached.
let cached: number | null = null;

export async function embeddingColumnDimensions(): Promise<number | null> {
  if (cached !== null) return cached;
  try {
    const rows = await prisma.$queryRaw<{ dims: number }[]>`
      SELECT a.atttypmod AS dims
      FROM pg_attribute a
      WHERE a.attrelid = '"KnowledgeChunk"'::regclass
        AND a.attname = 'embedding'
        AND NOT a.attisdropped
    `;
    const dims = Number(rows[0]?.dims);
    if (Number.isInteger(dims) && dims > 0) cached = dims;
  } catch {
    // leave cached as null so the next call tries again
  }
  return cached;
}
