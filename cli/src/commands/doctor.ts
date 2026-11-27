// 诊断复用普通命令的 API 与代理；只报告安全的分类，不输出响应正文或原始异常。
import { ApiError } from "../api.js";
import type { CommandContext } from "../context.js";
import { keyValueRows, style } from "../ui.js";

export interface DoctorOptions {
  version?: string;
  proxy?: boolean;
  initializationError?: unknown;
}

const FAILURE_MESSAGES = {
  DNS_ERROR: "域名解析失败。请检查站点或显式代理地址是否拼写正确，并确认当前网络可解析该域名。",
  CONNECTION_REFUSED: "连接被拒绝。请确认站点或显式代理服务已启动，且端口正确。",
  TIMEOUT: "接口请求超时。请检查网络或显式代理是否可用，稍后重试。",
  CERTIFICATE_ERROR: "TLS 证书校验失败。请检查系统时间，以及站点或显式代理的证书配置。",
  NETWORK_ERROR: "网络请求失败。请检查站点地址、网络连接和显式代理配置。",
  RESPONSE_FORMAT_ERROR: "接口响应格式无效。请确认站点地址指向 YUNA 网站，或检查站点服务是否正常。",
  CONFIGURATION_ERROR: "接口配置无效。请检查站点地址与显式代理配置。",
  API_CHECK_FAILED: "公开文章接口检查失败。请检查站点地址、网络和显式代理配置。",
};

export async function runDoctor(ctx: CommandContext, options: DoctorOptions = {}): Promise<number> {
  const [major, minor] = process.versions.node.split(".").map(Number);
  const runtimeOk = major > 18 || (major === 18 && minor >= 17);
  const proxy = options.proxy ?? ctx.flags.proxy !== undefined;
  const report = {
    ok: false,
    version: options.version ?? "unknown",
    runtime: { node: process.versions.node, minimum: "18.17.0", ok: runtimeOk },
    site: ctx.api.base,
    network: { mode: proxy ? "explicit-proxy" : "direct", systemProxyEnvironment: "not-used" },
    publicApi: { path: "/api/posts", ok: false, code: "NOT_CHECKED", message: "", status: undefined as number | undefined },
  };
  if (options.initializationError !== undefined) {
    report.publicApi.code = "CONFIGURATION_ERROR";
    report.publicApi.message = "网络配置未能初始化，未发送接口请求。请检查 --proxy 的 HTTP(S) 地址及本地代理服务。";
  } else {
    try {
      await ctx.api.listPostPage({ limit: 1, page: 1 });
      report.publicApi.ok = true;
      report.publicApi.code = "OK";
      report.publicApi.message = "公开文章接口连接正常，响应格式有效。";
    } catch (error) {
      const status = error instanceof ApiError && Number.isInteger(error.status) && error.status! >= 100 && error.status! <= 599
        ? error.status : undefined;
      report.publicApi.status = status;
      const safeCode = error instanceof ApiError && error.code && Object.hasOwn(FAILURE_MESSAGES, error.code)
        ? error.code as keyof typeof FAILURE_MESSAGES : "API_CHECK_FAILED";
      report.publicApi.code = status !== undefined && status >= 400 ? "HTTP_ERROR" : safeCode;
      report.publicApi.message = status !== undefined && status >= 400
        ? `公开文章接口返回 HTTP ${status}；请检查站点服务是否可用。`
        : FAILURE_MESSAGES[safeCode];
    }
  }
  report.ok = runtimeOk && report.publicApi.ok;
  if (ctx.flags.json) {
    ctx.out(JSON.stringify(report, null, 2));
  } else {
    const badge = (ok: boolean, label: string): string => ok ? `${style.green("✓")} ${label}` : `${style.red("✗")} ${label}`;
    ctx.out();
    ctx.out(`  ${style.bold(style.brand("环境诊断"))} ${style.dim(`· yuna v${report.version}`)}`);
    ctx.out();
    for (const row of keyValueRows([
      ["Node.js", badge(runtimeOk, `${report.runtime.node}（${runtimeOk ? "满足" : "不满足"}最低版本 ${report.runtime.minimum}）`)],
      ["站点", report.site],
      ["网络", `${proxy ? "显式代理（不显示代理地址或凭据）" : "直连"}；不读取系统 HTTP_PROXY / HTTPS_PROXY 环境变量`],
      ["公开 API", badge(report.publicApi.ok, `${report.publicApi.ok ? "通过" : "失败"} · ${report.publicApi.message}`)],
    ], "  ")) {
      ctx.out(row);
    }
    ctx.out();
    ctx.out(`  ${report.ok ? style.green("✓ 诊断通过。") : style.red("✗ 诊断未通过。完成上述检查后可重新运行 yuna doctor。")}`);
  }
  return report.ok ? 0 : 1;
}
