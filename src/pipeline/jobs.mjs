import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

/** Simple on-disk job store; each job gets its own folder under work/. */
export function createJobStore(appRoot) {
  const root = path.join(appRoot, "work");
  const jobs = new Map();

  async function ensureRoot() {
    await fs.mkdir(root, { recursive: true });
  }

  async function create(inputPath) {
    await ensureRoot();
    const id = crypto.randomUUID().slice(0, 8);
    const dir = path.join(root, id);
    await fs.mkdir(dir, { recursive: true });
    const job = {
      id,
      dir,
      inputPath,
      createdAt: Date.now(),
      pagesDir: path.join(dir, "pages"),
      omrDir: path.join(dir, "omr"),
      mxlPath: null,
      score: null,
      engine: null,
    };
    await fs.mkdir(job.pagesDir, { recursive: true });
    jobs.set(id, job);
    return job;
  }

  function get(id) {
    return jobs.get(id) ?? null;
  }

  async function remove(id) {
    const job = jobs.get(id);
    if (!job) return;
    jobs.delete(id);
    try {
      await fs.rm(job.dir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
  }

  async function cleanupOlderThan(maxAgeMs) {
    try {
      const entries = await fs.readdir(root, { withFileTypes: true });
      const cutoff = Date.now() - maxAgeMs;
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        const full = path.join(root, entry.name);
        const stat = await fs.stat(full);
        if (stat.mtimeMs < cutoff) await fs.rm(full, { recursive: true, force: true });
      }
    } catch {
      /* nothing to clean */
    }
  }

  return { root, create, get, remove, cleanupOlderThan };
}
