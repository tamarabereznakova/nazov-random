import { conceptNameKey } from "@/lib/mastery/rules";

export interface ConceptFields {
  name: string;
  definition: string;
  importance: number;
}

export interface ConceptPlan {
  /** Concepts that still exist after re-processing: same row, fresh text. */
  updates: { id: string; data: ConceptFields }[];
  creates: ConceptFields[];
  /** Concepts the new extraction no longer has. */
  deleteIds: string[];
}

/**
 * How to turn a document's stored concepts into a fresh extraction.
 *
 * A concept that survives re-processing (same name, compared loosely) keeps
 * its row and id. Students' mastery is stored per concept id and is deleted
 * with the concept, so deleting and recreating every concept on each
 * re-process silently wiped everyone's progress on that material.
 *
 * Pure, so it is unit-tested on its own.
 */
export function planConceptChanges(
  existing: { id: string; name: string }[],
  incoming: ConceptFields[],
): ConceptPlan {
  const byName = new Map<string, string>();
  for (const concept of existing) {
    const key = conceptNameKey(concept.name);
    if (!byName.has(key)) byName.set(key, concept.id);
  }

  const kept = new Set<string>();
  const plan: ConceptPlan = { updates: [], creates: [], deleteIds: [] };

  for (const concept of incoming) {
    const id = byName.get(conceptNameKey(concept.name));
    if (id && !kept.has(id)) {
      kept.add(id);
      plan.updates.push({ id, data: concept });
    } else {
      plan.creates.push(concept);
    }
  }

  plan.deleteIds = existing.map((c) => c.id).filter((id) => !kept.has(id));
  return plan;
}
