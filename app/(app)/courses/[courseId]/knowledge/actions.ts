"use server";

import { requireCourseAccess } from "@/lib/auth/guards";
import { searchChunks } from "@/lib/knowledge";

export interface SearchState {
  query?: string;
  error?: string;
  hits?: {
    id: string;
    documentTitle: string;
    headingPath: string[];
    content: string;
    distance: number;
  }[];
}

/** Vector search over a course's knowledge base. */
export async function searchKnowledgeAction(
  courseId: string,
  _prev: SearchState,
  formData: FormData,
): Promise<SearchState> {
  await requireCourseAccess(courseId, "view");

  const query = String(formData.get("query") ?? "").trim();
  if (!query) return { error: "Enter something to search for" };

  try {
    const hits = await searchChunks({ query, courseId, limit: 10 });
    return {
      query,
      hits: hits.map((h) => ({
        id: h.id,
        documentTitle: h.documentTitle,
        headingPath: h.headingPath,
        content: h.content,
        distance: h.distance,
      })),
    };
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Search failed" };
  }
}
