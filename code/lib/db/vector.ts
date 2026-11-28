/**
 * pgvector literal encoding. Kept apart from the ingest pipeline so the
 * knowledge layer can build vector queries without importing the parsers,
 * the storage adapter or mammoth.
 */
export function toVectorLiteral(vector: number[]): string {
  return `[${vector.join(",")}]`;
}
