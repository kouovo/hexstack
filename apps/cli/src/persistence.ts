export type PersistenceModule = typeof import("@app/common/db");

let persistence: Promise<PersistenceModule> | undefined;

/** Loads the database module on first use; a failed import is cached (retried only by a new process). */
export function loadPersistence(): Promise<PersistenceModule> {
  persistence ??= import("@app/common/db");
  return persistence;
}
