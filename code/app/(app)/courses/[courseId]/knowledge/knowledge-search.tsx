"use client";

import { useActionState } from "react";
import { Search } from "lucide-react";
import { Button, Card, ErrorText, Input } from "@/components/ui";
import { searchKnowledgeAction, type SearchState } from "./actions";

export function KnowledgeSearch({ courseId }: { courseId: string }) {
  const [state, formAction, pending] = useActionState<SearchState, FormData>(
    searchKnowledgeAction.bind(null, courseId),
    {},
  );

  return (
    <div className="space-y-4">
      <form action={formAction} className="flex gap-2">
        <Input name="query" placeholder="Ask the course material a question…" />
        <Button type="submit" disabled={pending} className="shrink-0">
          <Search className="h-4 w-4" />
          {pending ? "Searching…" : "Search"}
        </Button>
      </form>

      <ErrorText>{state.error}</ErrorText>

      {state.hits && (
        <div className="space-y-3">
          <p className="text-sm text-neutral-500">
            {state.hits.length} passage(s) for &ldquo;{state.query}&rdquo;, closest first.
          </p>
          {state.hits.map((hit) => (
            <Card key={hit.id} className="p-4">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs text-neutral-500">
                <span>
                  {hit.documentTitle}
                  {hit.headingPath.length > 0 && ` › ${hit.headingPath.join(" › ")}`}
                </span>
                <span>distance {hit.distance.toFixed(3)}</span>
              </div>
              <p className="text-sm whitespace-pre-wrap text-neutral-700 dark:text-neutral-300">
                {hit.content.slice(0, 600)}
                {hit.content.length > 600 && "…"}
              </p>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
