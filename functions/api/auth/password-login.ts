import { timingSafeStringEqual } from "../../_shared/cookies";
import { json, readJson } from "../../_shared/http";
import { clearLoginFailures, loginRetryAfter, recordLoginFailure } from "../../_shared/login-throttle";
import { createSession } from "../../_shared/session";
import type { Env } from "../../_shared/types";

interface LoginBody {
  username?: string;
  password?: string;
}

// 备用账密登录:仅在同时配置了 FALLBACK_ADMIN_USER / FALLBACK_ADMIN_PASSWORD 时启用,
// 供 Zitadel 网关不可用时进入后台。凭据核对通过后走与 OIDC 回调完全相同的会话通道,
// 用户组直接写入 CONTROL_GROUP,后台权限判定、退出登录均复用现有逻辑。
export const onRequestPost: PagesFunction<Env> = async ({ env, request }) => {
  const expectedUser = (env.FALLBACK_ADMIN_USER || "").trim();
  const expectedPassword = env.FALLBACK_ADMIN_PASSWORD || "";
  if (!expectedUser || !expectedPassword) {
    return json({ error: "备用登录未启用" }, { status: 404 });
  }

  const retryAfter = await loginRetryAfter(env, request);
  if (retryAfter > 0) {
    return json(
      { error: `尝试次数过多，请 ${Math.ceil(retryAfter / 60)} 分钟后再试` },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  const body = await readJson<LoginBody>(request);
  const username = typeof body?.username === "string" ? body.username.trim() : "";
  const password = typeof body?.password === "string" ? body.password : "";

  const userOk = username.length > 0 && timingSafeStringEqual(username, expectedUser);
  const passwordOk = password.length > 0 && timingSafeStringEqual(password, expectedPassword);
  if (!userOk || !passwordOk) {
    // 失败统一延迟、统一文案:不区分账号还是密码错;按 IP 与全站计数,超限后返回 429。
    await recordLoginFailure(env, request);
    await new Promise((resolve) => setTimeout(resolve, 800));
    return json({ error: "账号或密码不正确" }, { status: 401 });
  }

  await clearLoginFailures(env, request);
  const controlGroup = (env.CONTROL_GROUP || "").trim();
  const sessionCookie = await createSession(env, {
    email: expectedUser,
    name: "备用管理员",
    groups: controlGroup ? [controlGroup] : [],
  });

  return json({ ok: true }, { headers: { "set-cookie": sessionCookie } });
};
