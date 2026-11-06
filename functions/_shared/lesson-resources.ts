// 授课资料清单的字段校验（知识库 /lessons-manifest.json → 官网前台）。
// 知识库那边的字段约定见 knowledgeBase-new/shared/lessons-manifest.mjs。
import type { Env } from "./types";

export const DEFAULT_KNOWLEDGE_BASE_URL = "https://docs.yuna.team";
const SUPPORTED_SCHEMA = 1;
const DEPARTMENT_IDS = ["dev", "security", "ops", "publicity", "public"] as const;

export interface LessonResource {
  id: (typeof DEPARTMENT_IDS)[number];
  url: string;
  count: number;
}

export function knowledgeBaseUrl(env: Pick<Env, "KNOWLEDGE_BASE_URL">): string {
  return (env.KNOWLEDGE_BASE_URL || DEFAULT_KNOWLEDGE_BASE_URL).replace(/\/+$/, "");
}

/** 只取前台用得到的字段，并确认链接仍指向知识库站点。不合约定时返回 null。 */
export function normalizeLessonManifest(value: unknown, base: string): { hub: string; departments: LessonResource[] } | null {
  if (!value || typeof value !== "object") return null;
  const { schema, departments } = value as { schema?: unknown; departments?: unknown };
  if (schema !== SUPPORTED_SCHEMA || !Array.isArray(departments)) return null;
  const origin = new URL(base).origin;
  const result: LessonResource[] = [];
  for (const id of DEPARTMENT_IDS) {
    const entry = departments.find((item) => item && typeof item === "object" && (item as { id?: unknown }).id === id) as
      | { url?: unknown; count?: unknown }
      | undefined;
    if (!entry) return null;
    const count = Number(entry.count);
    let url = `${base}/lessons/${id}`;
    try {
      if (typeof entry.url === "string" && new URL(entry.url).origin === origin) url = entry.url;
    } catch {
      // 非法地址沿用默认分类页
    }
    result.push({ id, url, count: Number.isInteger(count) && count >= 0 ? count : 0 });
  }
  return { hub: `${base}/lessons`, departments: result };
}
