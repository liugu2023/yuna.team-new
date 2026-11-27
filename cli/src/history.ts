import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { resolveCacheDir, writeAtomicFile } from "./cache.js";

function historyPath(base: string): string {
  return path.join(resolveCacheDir(), `posts-${createHash("sha256").update(base).digest("hex")}.json`);
}

/** 只存最近一次列表的 slug；新文章插入、标签筛选都不会改变已展示编号的含义。 */
export async function savePostHistory(base: string, slugs: string[]): Promise<boolean> {
  try {
    await writeAtomicFile(historyPath(base), JSON.stringify({ version: 1, base, slugs }));
    return true;
  } catch {
    return false;
  }
}

export async function loadPostHistory(base: string): Promise<string[] | null> {
  try {
    const data = JSON.parse(await readFile(historyPath(base), "utf8"));
    if (data?.version !== 1 || data.base !== base || !Array.isArray(data.slugs) || !data.slugs.every((slug: unknown) => typeof slug === "string" && slug.length > 0)) return null;
    return data.slugs;
  } catch {
    return null;
  }
}
