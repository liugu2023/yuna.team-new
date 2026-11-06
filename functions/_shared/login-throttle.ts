// 备用账密登录的失败限流：按 IP 与全站两级计数，存 D1 的 login_failures 表。
// 备用账号只有一个，单靠按 IP 计数挡不住换 IP 的分布式爆破，所以另设全站上限；
// 全站上限触发后正常管理员也要等窗口过去——备用登录本就只在 SSO 故障时用，可以接受。
import type { Env } from "./types";

export const LOGIN_WINDOW_SECONDS = 15 * 60;
export const LOGIN_IP_LIMIT = 5;
export const LOGIN_GLOBAL_LIMIT = 30;

async function ipKey(request: Request): Promise<string> {
  // Pages 上 CF-Connecting-IP 由 Cloudflare 写入，客户端无法伪造；不回退到 X-Forwarded-For。
  const ip = request.headers.get("CF-Connecting-IP") || "unknown";
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`yuna-login:${ip}`));
  return `ip:${Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("")}`;
}

/** 已被限流时返回需要等待的秒数，否则返回 0。 */
export async function loginRetryAfter(env: Env, request: Request, now = Date.now()): Promise<number> {
  const key = await ipKey(request);
  const since = Math.floor(now / 1000) - LOGIN_WINDOW_SECONDS;
  const { results } = await env.BLOG_DB
    .prepare("SELECT key, failures, window_start FROM login_failures WHERE key IN (?, 'global') AND window_start > ?")
    .bind(key, since)
    .all<{ key: string; failures: number; window_start: number }>();
  let wait = 0;
  for (const row of results || []) {
    const limit = row.key === "global" ? LOGIN_GLOBAL_LIMIT : LOGIN_IP_LIMIT;
    if (row.failures >= limit) wait = Math.max(wait, row.window_start - since);
  }
  return wait;
}

export async function recordLoginFailure(env: Env, request: Request, now = Date.now()): Promise<void> {
  const key = await ipKey(request);
  const current = Math.floor(now / 1000);
  const statement = env.BLOG_DB.prepare(
    `INSERT INTO login_failures (key, failures, window_start) VALUES (?1, 1, ?2)
     ON CONFLICT(key) DO UPDATE SET
       failures = CASE WHEN window_start <= ?2 - ?3 THEN 1 ELSE failures + 1 END,
       window_start = CASE WHEN window_start <= ?2 - ?3 THEN ?2 ELSE window_start END`,
  );
  await env.BLOG_DB.batch([
    statement.bind(key, current, LOGIN_WINDOW_SECONDS),
    statement.bind("global", current, LOGIN_WINDOW_SECONDS),
  ]);
}

export async function clearLoginFailures(env: Env, request: Request): Promise<void> {
  await env.BLOG_DB.prepare("DELETE FROM login_failures WHERE key = ?").bind(await ipKey(request)).run();
}
