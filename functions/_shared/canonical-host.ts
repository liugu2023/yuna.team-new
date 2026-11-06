import { effectiveOrigin } from "./oidc";
import type { Env } from "./types";

// 规范域名是 PUBLIC_BASE_URL（www.yuna.team）。裸域 yuna.team 的页面请求 301 过去，
// 免得同一页面以两个地址被收录、分享。裸域经阿里云 CDN 回源时 request.url 是 pages.dev，
// 所以用 effectiveOrigin（采信名单内的 X-Forwarded-Host）判断用户实际访问的域名。
// /api/ 与 /auth/ 不跳：跳转会丢掉 POST 请求体，也会让裸域上进行到一半的登录拿不到 state Cookie。
export function apexRedirect(env: Env, request: Request): Response | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  let canonical: URL;
  try {
    canonical = new URL(env.PUBLIC_BASE_URL);
  } catch {
    return null;
  }
  if (!canonical.hostname.startsWith("www.")) return null;
  const visited = new URL(effectiveOrigin(env, request));
  if (visited.hostname !== canonical.hostname.slice(4)) return null;
  const url = new URL(request.url);
  if (/^\/(api|auth)\//.test(url.pathname)) return null;
  return new Response(null, {
    status: 301,
    headers: { location: `${canonical.origin}${url.pathname}${url.search}` },
  });
}
