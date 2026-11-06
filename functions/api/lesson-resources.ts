// 授课资料清单：代理知识库构建出的 /lessons-manifest.json。
//
// 知识库（docs.yuna.team）是讲义的唯一来源；分类页里列了几篇讲义，
// 这里就返回几篇，前台据此决定「授课资料」按钮是可点击还是「暂无内容」。
// 走同源接口而不是让浏览器直接跨域读：CSP 的 connect-src 保持 'self'，
// 也能在这里统一做缓存、字段校验和故障兜底。
import { json } from "../_shared/http";
import { knowledgeBaseUrl, normalizeLessonManifest } from "../_shared/lesson-resources";
import type { Env } from "../_shared/types";

const CACHE_SECONDS = 300;

export const onRequestGet: PagesFunction<Env> = async ({ env }) => {
  const base = knowledgeBaseUrl(env);
  try {
    const response = await fetch(`${base}/lessons-manifest.json`, {
      headers: { Accept: "application/json" },
      cf: { cacheTtl: CACHE_SECONDS, cacheEverything: true },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const manifest = normalizeLessonManifest(await response.json(), base);
    if (!manifest) throw new Error("清单格式不符");
    return json(manifest, { headers: { "Cache-Control": `public, max-age=60, s-maxage=${CACHE_SECONDS}` } });
  } catch {
    // 前台拿不到清单时保留默认的知识库链接，不会误显示「暂无内容」
    return json({ error: "授课资料清单暂不可用" }, { status: 502, headers: { "Cache-Control": "no-store" } });
  }
};
