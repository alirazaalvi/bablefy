import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const MAX_ENTRIES = 200;

/** Where downloaded responses are kept: BABLEFY_CACHE_DIR, else the user's cache directory (XDG on Linux, ~/.cache). */
export function cacheDir(env = {}) {
  if (env.BABLEFY_CACHE_DIR) return env.BABLEFY_CACHE_DIR;
  return path.join(env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "bablefy");
}

/**
 * A response cache in one JSON file per API address and key. The file name is a hash, so the key itself is never
 * written; the file is readable only by its owner. A read-only or full disk never breaks a command.
 */
export function fileCache({ dir, scope }) {
  const file = path.join(
    dir,
    `${createHash("sha256").update(scope).digest("hex").slice(0, 32)}.json`,
  );
  let entries = null;
  const load = () => {
    if (entries) return entries;
    try {
      const parsed = JSON.parse(readFileSync(file, "utf8"));
      entries = parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch {
      entries = {};
    }
    return entries;
  };
  const save = () => {
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(entries), { mode: 0o600 });
      renameSync(tmp, file);
    } catch {
      /* the cache is an optimization */
    }
  };
  return {
    get: (id) => load()[id],
    set(id, entry) {
      const all = load();
      delete all[id]; // most recently used goes last
      all[id] = entry;
      const ids = Object.keys(all);
      for (const old of ids.slice(0, Math.max(0, ids.length - MAX_ENTRIES))) delete all[old];
      save();
    },
    clear() {
      entries = {};
      save();
    },
  };
}
