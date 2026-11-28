import { createHash } from "node:crypto";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import { dirname, normalize } from "node:path";
import type { StorageAdapter, StoredObject } from "./types";

/**
 * Filesystem-backed storage for local development. Keys are relative paths
 * under the configured root; traversal outside the root is rejected.
 *
 * Paths are assembled by string joining rather than path.resolve(): a
 * resolve() against process.cwd() with a non-literal argument makes the
 * bundler trace the whole project into the server output.
 */
export function createLocalStorage(rootDir: string): StorageAdapter {
  function rootPath(): string {
    const dir = rootDir.replace(/^\.\//, "").replace(/\/+$/, "");
    return normalize(dir.startsWith("/") ? dir : `${process.cwd()}/${dir}`);
  }

  function pathFor(key: string): string {
    const root = rootPath();
    const full = normalize(`${root}/${key}`);
    if (full !== root && !full.startsWith(`${root}/`)) {
      throw new Error(`Refusing to access storage key outside root: ${key}`);
    }
    return full;
  }

  return {
    async put(key, data): Promise<StoredObject> {
      const full = pathFor(key);
      await mkdir(dirname(full), { recursive: true });
      await writeFile(full, data);
      return {
        key,
        sizeBytes: data.byteLength,
        checksum: createHash("sha256").update(data).digest("hex"),
      };
    },
    async get(key) {
      return readFile(pathFor(key));
    },
    async delete(key) {
      await unlink(pathFor(key)).catch((err: NodeJS.ErrnoException) => {
        if (err.code !== "ENOENT") throw err;
      });
    },
  };
}

/** Storage key for an uploaded file: stable, collision-free, filename-safe. */
export function buildStorageKey(
  courseId: string,
  fileId: string,
  originalName: string,
) {
  const safeName = originalName.replace(/[^a-zA-Z0-9._-]/g, "_").slice(-80);
  return `courses/${courseId}/${fileId}-${safeName}`;
}
