"use client";

import { useActionState, useState } from "react";
import { Sparkles } from "lucide-react";
import type { ConfigField } from "@/lib/modules/types";
import { Button, Card, ErrorText, Input, Label, Select } from "@/components/ui";
import { createModuleAction, type ModuleFormState } from "@/app/(app)/modules/actions";

interface ModuleOption {
  key: string;
  name: string;
  description: string;
  configFields: ConfigField[];
}

/**
 * Module creation, for any member of the course. The options form is built from
 * each module's declared configFields, so a new module type appears here
 * automatically.
 *
 * `canTeach` only changes the wording: whether the result is private or shared
 * is decided on the server from the caller's access, never from this prop.
 */
export function CreateModulePanel({
  courseId,
  canTeach,
  documents,
  modules,
}: {
  courseId: string;
  canTeach: boolean;
  documents: { id: string; title: string; chunkCount: number }[];
  modules: ModuleOption[];
}) {
  const [state, formAction, pending] = useActionState<ModuleFormState, FormData>(
    createModuleAction.bind(null, courseId),
    {},
  );
  const [selectedKey, setSelectedKey] = useState(modules[0]?.key ?? "");
  const selected = modules.find((m) => m.key === selectedKey) ?? modules[0];

  const heading = canTeach ? "Create class material" : "Create your own study material";
  const visibilityNote = canTeach
    ? "Everyone in the course will be able to use this."
    : "Only you will see this. Your teacher can view it too.";

  if (documents.length === 0) {
    return (
      <section>
        <h2 className="mb-4 text-lg font-medium">{heading}</h2>
        <Card>
          <p className="text-sm text-neutral-500">
            {canTeach
              ? "Process at least one source file first — modules are generated from the knowledge base, not from raw uploads."
              : "Your teacher has not added any course material yet. Once they have, you can generate flashcards and quizzes from it here."}
          </p>
        </Card>
      </section>
    );
  }

  return (
    <section>
      <div className="mb-4">
        <h2 className="text-lg font-medium">{heading}</h2>
        <p className="text-xs text-neutral-500">{visibilityNote}</p>
      </div>
      <Card>
        <form action={formAction} className="space-y-5">
          <div>
            <Label htmlFor="moduleType">Module type</Label>
            <Select
              id="moduleType"
              name="moduleType"
              value={selectedKey}
              onChange={(e) => setSelectedKey(e.target.value)}
            >
              {modules.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.name}
                </option>
              ))}
            </Select>
            {selected && (
              <p className="mt-1.5 text-xs text-neutral-500">{selected.description}</p>
            )}
          </div>

          <div>
            <Label htmlFor="title">Title</Label>
            <Input
              id="title"
              name="title"
              required
              placeholder={`${selected?.name ?? "Module"} — week 1`}
            />
          </div>

          <div>
            <Label>Generate from</Label>
            <div className="space-y-1.5">
              {documents.map((doc, i) => (
                <label key={doc.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    name="documentIds"
                    value={doc.id}
                    defaultChecked={i === 0}
                    className="h-4 w-4"
                  />
                  <span>{doc.title}</span>
                  <span className="text-xs text-neutral-500">
                    ({doc.chunkCount} chunks)
                  </span>
                </label>
              ))}
            </div>
          </div>

          {selected && selected.configFields.length > 0 && (
            <div className="space-y-3 rounded-lg bg-neutral-50 p-4 dark:bg-neutral-800/50">
              <p className="text-xs font-medium uppercase tracking-wide text-neutral-500">
                {selected.name} options
              </p>
              {selected.configFields.map((field) => (
                <ConfigFieldInput key={`${selected.key}.${field.name}`} field={field} />
              ))}
            </div>
          )}

          <ErrorText>{state.error}</ErrorText>

          <Button type="submit" disabled={pending}>
            <Sparkles className="h-4 w-4" />
            {pending ? "Generating…" : "Create & generate"}
          </Button>
        </form>
      </Card>
    </section>
  );
}

function ConfigFieldInput({ field }: { field: ConfigField }) {
  const name = `config.${field.name}`;

  if (field.type === "checkbox") {
    return (
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          name={name}
          defaultChecked={Boolean(field.defaultValue)}
          className="h-4 w-4"
        />
        {field.label}
      </label>
    );
  }

  if (field.type === "select") {
    return (
      <div>
        <Label htmlFor={name}>{field.label}</Label>
        <Select id={name} name={name} defaultValue={String(field.defaultValue ?? "")}>
          {field.options?.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
        {field.help && <p className="mt-1 text-xs text-neutral-500">{field.help}</p>}
      </div>
    );
  }

  return (
    <div>
      <Label htmlFor={name}>{field.label}</Label>
      <Input
        id={name}
        name={name}
        type={field.type === "number" || field.type === "date" ? field.type : "text"}
        min={field.min}
        max={field.max}
        defaultValue={
          field.defaultValue === undefined ? undefined : String(field.defaultValue)
        }
      />
      {field.help && <p className="mt-1 text-xs text-neutral-500">{field.help}</p>}
    </div>
  );
}
