"use client";

import { useActionState, useState, useTransition } from "react";
import { KeyRound, Plug, RefreshCw, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ErrorText,
  Input,
  Label,
} from "@/components/ui";
import { formatDate } from "@/lib/utils";
import type { AiSettingsView } from "@/lib/ai/settings";
import type { ModelCatalog } from "@/lib/ai/catalog";
import {
  clearAiKeyAction,
  refreshModelsAction,
  saveAiConfigAction,
  testAiConfigAction,
  type AiConfigState,
} from "./ai-actions";

/**
 * Admin-facing provider settings. The API key is write-only here: the server
 * never sends it back, so the field shows a hint and an empty box means
 * "leave the stored key as it is".
 */
export function AiConfigForm({
  settings,
  models,
}: {
  settings: AiSettingsView;
  models: ModelCatalog;
}) {
  const [state, formAction, saving] = useActionState<AiConfigState, FormData>(
    saveAiConfigAction,
    {},
  );
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<AiConfigState>({});

  const busy = saving || pending;

  return (
    <Card>
      <div className="mb-5 flex flex-wrap items-center gap-2">
        <h3 className="font-medium">AI provider</h3>
        {settings.effectiveMocked ? (
          <Badge tone="amber">mock mode</Badge>
        ) : (
          <Badge tone="green">live</Badge>
        )}
        {settings.apiKeyConfigured && (
          <Badge tone="neutral">
            key from {settings.apiKeySource === "db" ? "this page" : "environment"}
          </Badge>
        )}
        {settings.verifiedDimensions !== null && (
          <Badge
            tone={
              settings.columnDimensions === null ||
              settings.verifiedDimensions === settings.columnDimensions
                ? "blue"
                : "red"
            }
          >
            {settings.verifiedDimensions} dims
          </Badge>
        )}
      </div>

      {settings.keyError && (
        <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800 dark:bg-red-950/40 dark:text-red-300">
          {settings.keyError}
        </div>
      )}

      <form action={formAction} className="space-y-4">
        <div>
          <Label htmlFor="baseUrl">Base URL</Label>
          <Input
            id="baseUrl"
            name="baseUrl"
            defaultValue={settings.baseUrl}
            placeholder="https://api.openai.com/v1 (leave blank for the OpenAI default)"
          />
          <p className="mt-1 text-xs text-neutral-500">
            Any OpenAI-compatible endpoint — Azure OpenAI, OpenRouter, a local Ollama or
            vLLM server.
          </p>
        </div>

        <div>
          <Label htmlFor="apiKey">API key</Label>
          <Input
            id="apiKey"
            name="apiKey"
            type="password"
            autoComplete="off"
            placeholder={
              settings.apiKeyHint
                ? `stored, ending …${settings.apiKeyHint} — type a new key to replace it`
                : settings.envDefaults.hasEnvKey
                  ? "set in the environment — type a key here to override it"
                  : "not configured"
            }
          />
          <p className="mt-1 text-xs text-neutral-500">
            Encrypted before it is stored and never sent back to this page. Leave blank to
            keep the current key.
          </p>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <ModelField
            id="chatModel"
            label="Chat model"
            defaultValue={settings.chatModel}
            placeholder={settings.envDefaults.chatModel}
            options={models.chat}
            known={models.all}
            emptyHint={
              settings.effectiveMocked
                ? "Save a key to load the provider's models."
                : "No list available — type the model name."
            }
          />
          <ModelField
            id="embeddingModel"
            label="Embedding model"
            defaultValue={settings.embeddingModel}
            placeholder={settings.envDefaults.embeddingModel}
            options={models.embedding}
            known={models.all}
            help={
              settings.columnDimensions
                ? `Must return ${settings.columnDimensions} dimensions to match the database column.`
                : "Must match the database column's width."
            }
            emptyHint={
              settings.effectiveMocked
                ? "Save a key to load the provider's models."
                : "No list available — type the model name."
            }
          />
        </div>

        {models.all.length > 0 && (
          <p className="text-xs text-neutral-500">
            {models.all.length} model(s) offered by the provider
            {models.chat.length + models.embedding.length < models.all.length &&
              ` (${models.all.length - models.chat.length - models.embedding.length} audio/image model(s) hidden)`}
            .
          </p>
        )}

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="mockMode"
            defaultChecked={settings.mockMode}
            className="h-4 w-4"
          />
          Mock mode — serve offline fixtures and make no provider calls
        </label>

        <ErrorText>{state.error}</ErrorText>
        {state.message && <p className="text-sm text-emerald-600">{state.message}</p>}

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="submit" disabled={busy}>
            <KeyRound className="h-4 w-4" />
            {saving ? "Saving…" : "Save provider settings"}
          </Button>

          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              startTransition(async () => {
                setResult({ message: undefined, error: undefined });
                setResult(await testAiConfigAction());
              })
            }
          >
            <Plug className="h-4 w-4" />
            {pending ? "Testing…" : "Test connection"}
          </Button>

          <Button
            type="button"
            variant="secondary"
            disabled={busy || settings.effectiveMocked}
            onClick={() =>
              startTransition(async () => setResult(await refreshModelsAction()))
            }
          >
            <RefreshCw className="h-4 w-4" />
            {models.all.length > 0 ? "Reload models" : "Load models"}
          </Button>

          {settings.apiKeySource === "db" && (
            <Button
              type="button"
              variant="danger"
              disabled={busy}
              onClick={() => {
                if (!confirm("Remove the stored API key?")) return;
                startTransition(async () => setResult(await clearAiKeyAction()));
              }}
            >
              <Trash2 className="h-4 w-4" /> Remove stored key
            </Button>
          )}
        </div>
      </form>

      {(result.message || result.error) && (
        <div className="mt-4">
          <ErrorText>{result.error}</ErrorText>
          {result.message && (
            <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
              {result.message}
            </p>
          )}
        </div>
      )}

      <dl className="mt-5 grid gap-1.5 border-t border-neutral-200 pt-4 text-xs text-neutral-500 dark:border-neutral-800">
        {settings.verifiedAt && (
          <div className="flex justify-between gap-4">
            <dt>Last verified</dt>
            <dd>{formatDate(settings.verifiedAt)}</dd>
          </div>
        )}
        {settings.updatedAt && (
          <div className="flex justify-between gap-4">
            <dt>Last changed</dt>
            <dd>
              {formatDate(settings.updatedAt)}
              {settings.updatedBy ? ` by ${settings.updatedBy}` : ""}
            </dd>
          </div>
        )}
        <div className="flex justify-between gap-4">
          <dt>Environment fallback</dt>
          <dd>
            {settings.envDefaults.chatModel} · {settings.envDefaults.embeddingModel} ·
            key {settings.envDefaults.hasEnvKey ? "set" : "not set"}
          </dd>
        </div>
      </dl>
    </Card>
  );
}

/**
 * A model name with the provider's catalog attached as suggestions.
 *
 * Deliberately an input with a datalist rather than a select: providers vary,
 * /models is often incomplete or absent, and a select would make a valid model
 * unreachable. The list is a convenience, not a constraint.
 */
function ModelField({
  id,
  label,
  defaultValue,
  placeholder,
  options,
  known,
  help,
  emptyHint,
}: {
  id: string;
  label: string;
  defaultValue: string;
  placeholder: string;
  options: string[];
  /** Everything the provider listed, used to spot a model it does not serve. */
  known: string[];
  help?: string;
  emptyHint: string;
}) {
  const listId = `${id}-options`;
  // Only meaningful once the provider returned a list. An untouched default
  // like "text-embedding-3-small" is the classic case: it looks configured, but
  // a provider that serves different model names rejects it.
  const notOffered = known.length > 0 && defaultValue !== "" && !known.includes(defaultValue);

  return (
    <div>
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        name={id}
        required
        defaultValue={defaultValue}
        placeholder={placeholder}
        list={options.length > 0 ? listId : undefined}
        autoComplete="off"
      />
      {options.length > 0 && (
        <datalist id={listId}>
          {options.map((model) => (
            <option key={model} value={model} />
          ))}
        </datalist>
      )}
      {notOffered && (
        <p className="mt-1 text-xs font-medium text-amber-600 dark:text-amber-400">
          &quot;{defaultValue}&quot; is not offered by this provider. Pick one from the
          list.
        </p>
      )}
      <p className="mt-1 text-xs text-neutral-500">
        {help ? `${help} ` : ""}
        {options.length > 0
          ? `${options.length} available — click the field to choose.`
          : emptyHint}
      </p>
    </div>
  );
}
