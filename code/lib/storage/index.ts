import { env } from "@/lib/env";
import { createLocalStorage } from "./local";
import type { StorageAdapter } from "./types";

let adapter: StorageAdapter | null = null;

/**
 * Single entry point for file bytes. Swapping in S3 means adding one module
 * here — nothing else in the app knows where files live.
 */
export function storage(): StorageAdapter {
  if (adapter) return adapter;
  switch (env.STORAGE_DRIVER) {
    case "local":
      adapter = createLocalStorage(env.STORAGE_LOCAL_DIR);
      return adapter;
    case "s3":
      throw new Error(
        "S3 storage driver is not implemented yet — set STORAGE_DRIVER=local.",
      );
  }
}

export { buildStorageKey } from "./local";
export type { StorageAdapter, StoredObject } from "./types";
