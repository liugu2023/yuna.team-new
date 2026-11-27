import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import http from "node:http";
import { ApiError, YunaApi } from "../dist/api.js";
import { runDoctor } from "../dist/commands/doctor.js";
import { shutdownProxy } from "../dist/net.js";

const exec = promisify(execFile);
const entry = fileURLToPath(new URL("../bin/yuna.mjs", import.meta.url));
const privateText = "private-cookie proxy-password";

async function cli(args) {
  try {
    return { code: 0, ...await exec(process.execPath, [entry, ...args], {
      timeout: 10000, windowsHide: true, env: { ...process.env, NO_COLOR: "1", YUNA_DEBUG: "1" },
    }) };
  } catch (error) {
    return { code: error.code, stdout: error.stdout || "", stderr: error.stderr || "" };
  }
}

function assertPrivate(result) {
  assert.doesNotMatch(result.stdout + result.stderr, /private-cookie|proxy-password|proxy-user/);
}

describe("discovery command entry", () => {
  let server, base, mode, requests, version;
  before(async () => {
    version = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8")).version;
    server = http.createServer((request, response) => {
      requests.push(request.url);
      response.setHeader("set-cookie", "session=private-cookie");
      response.setHeader("content-type", "application/json");
      if (mode === "http-error") {
        response.writeHead(503);
        response.end(JSON.stringify({ error: privateText }));
      } else if (mode === "format-error") {
        response.end(`<html>${privateText}</html>`);
      } else if (mode === "body-timeout") {
        response.writeHead(200);
        response.write('{"posts":');
      } else response.end('{"posts":[]}');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  beforeEach(() => { mode = "ok"; requests = []; });
  after(async () => {
    await shutdownProxy();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });

  test("doctor entry returns a successful JSON report from a real small public API request", async () => {
    const result = await cli(["doctor", "--json", "--base", base]);
    assert.equal(result.code, 0, result.stderr);
    assert.equal(result.stderr, "");
    const report = JSON.parse(result.stdout);
    assert.equal(report.ok, true);
    assert.equal(report.version, version);
    assert.equal(report.site, base);
    assert.equal(report.network.mode, "direct");
    assert.equal(report.publicApi.code, "OK");
    assert.equal(requests.length, 1);
    const request = new URL(requests[0], base);
    assert.equal(request.pathname, "/api/posts");
    assert.equal(request.searchParams.get("perPage"), "1");
    assertPrivate(result);
  });

  test("doctor entry keeps HTTP failures and non-JSON responses structured without exposing server content", async () => {
    for (const [failure, code] of [["http-error", "HTTP_ERROR"], ["format-error", "RESPONSE_FORMAT_ERROR"]]) {
      mode = failure;
      const result = await cli(["doctor", "--json", "--base", base]);
      assert.equal(result.code, 1);
      assert.equal(result.stderr, "");
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.publicApi.code, code);
      if (failure === "http-error") assert.equal(report.publicApi.status, 503);
      assertPrivate(result);
    }
  });

  test("doctor entry rejects credential-bearing base URLs without leaking credentials or requesting the API", async () => {
    for (const invalidBase of ["https://proxy-user:proxy-password@example.invalid", `${base}/?cookie=private-cookie`]) {
      const result = await cli(["doctor", "--json", "--base", invalidBase]);
      assert.equal(result.code, 1);
      assert.equal(result.stderr, "");
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.error.code, "CONFIGURATION_ERROR");
      assertPrivate(result);
    }
    assert.equal(requests.length, 0);
  });

  test("doctor entry reports invalid explicit proxies safely and never falls back to a direct request", async () => {
    for (const proxy of ["socks5://proxy-user:proxy-password@example.invalid:1080", "private-cookie"]) {
      const result = await cli(["doctor", "--json", "--base", base, "--proxy", proxy]);
      assert.equal(result.code, 1);
      assert.equal(result.stderr, "");
      const report = JSON.parse(result.stdout);
      assert.equal(report.ok, false);
      assert.equal(report.network.mode, "explicit-proxy");
      assert.equal(report.publicApi.code, "CONFIGURATION_ERROR");
      assertPrivate(result);
    }
    assert.equal(requests.length, 0);
  });

  test("open cli JSON resolves the introduction page without making a request", async () => {
    const result = await cli(["open", "cli", "--json", "--base", base]);
    assert.equal(result.code, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), { target: "cli", url: `${base}/cli` });
    assert.equal(requests.length, 0);
  });

  test("mistyped commands suggest the closest command without dumping full help", async () => {
    const postTypo = await cli(["post"]);
    assert.equal(postTypo.code, 1);
    assert.match(postTypo.stderr, /yuna posts/);
    assert.doesNotMatch(postTypo.stderr, /全局参数/);
    const gameTypo = await cli(["packet"]);
    assert.equal(gameTypo.code, 1);
    assert.match(gameTypo.stderr, /yuna play packet/);
    const editTypo = await cli(["docotr"]);
    assert.equal(editTypo.code, 1);
    assert.match(editTypo.stderr, /yuna doctor/);
    const helpTypo = await cli(["help", "lessons"]);
    assert.equal(helpTypo.code, 1);
    assert.match(helpTypo.stderr, /yuna lesson/);
  });

  test("FORCE_COLOR enables ANSI colors in piped output while NO_COLOR still disables them", async () => {
    const baseEnv = { ...process.env };
    delete baseEnv.NO_COLOR;
    delete baseEnv.COLORTERM;
    delete baseEnv.WT_SESSION;
    const forced = await exec(process.execPath, [entry, "--help"], {
      timeout: 10000, windowsHide: true, env: { ...baseEnv, TERM: "xterm", FORCE_COLOR: "1" },
    });
    assert.match(forced.stdout, /\u001b\[36m/);
    const extended = await exec(process.execPath, [entry, "--help"], {
      timeout: 10000, windowsHide: true, env: { ...baseEnv, TERM: "xterm-256color", FORCE_COLOR: "1" },
    });
    assert.match(extended.stdout, /\u001b\[38;5;39m/);
    const disabled = await exec(process.execPath, [entry, "--help"], {
      timeout: 10000, windowsHide: true, env: { ...baseEnv, FORCE_COLOR: "1", NO_COLOR: "1" },
    });
    assert.doesNotMatch(disabled.stdout, /\u001b\[/);
    const zero = await exec(process.execPath, [entry, "--help"], {
      timeout: 10000, windowsHide: true, env: { ...baseEnv, FORCE_COLOR: "0" },
    });
    assert.doesNotMatch(zero.stdout, /\u001b\[/);
  });

  test("an API body deadline produces a safe TIMEOUT diagnostic", async () => {
    mode = "body-timeout";
    const output = [];
    const code = await runDoctor({ api: new YunaApi({ base, timeoutMs: 500 }), flags: { json: true }, out: line => output.push(line) });
    assert.equal(code, 1);
    const report = JSON.parse(output.join("\n"));
    assert.equal(report.publicApi.code, "TIMEOUT");
    assert.match(report.publicApi.message, /超时/);
    assert.equal(requests.length, 1);
    server.closeAllConnections();
  });
});

test("API failure codes traverse nested causes and aggregates while doctor reports only allowlisted diagnostics", async () => {
  const originalFetch = globalThis.fetch;
  try {
    for (const [networkCode, expected, hint] of [
      ["ENOTFOUND", "DNS_ERROR", /域名解析/], ["EAI_AGAIN", "DNS_ERROR", /域名解析/],
      ["ECONNREFUSED", "CONNECTION_REFUSED", /连接被拒绝/],
      ["UND_ERR_HEADERS_TIMEOUT", "TIMEOUT", /超时/],
      ["CERT_HAS_EXPIRED", "CERTIFICATE_ERROR", /证书/],
      ["ERR_TLS_CERT_ALTNAME_INVALID", "CERTIFICATE_ERROR", /证书/],
      ["DEPTH_ZERO_SELF_SIGNED_CERT", "CERTIFICATE_ERROR", /证书/],
      ["UNEXPECTED_ERROR", "NETWORK_ERROR", /网络请求/],
    ]) {
      const cause = Object.assign(new Error(privateText), { code: networkCode });
      const aggregate = new AggregateError([cause], privateText);
      const failure = new Error(privateText, { cause: aggregate });
      cause.cause = failure; // Cyclic causes must not prevent a diagnostic.
      let calls = 0;
      globalThis.fetch = async () => { calls++; throw failure; };
      const api = new YunaApi({ base: "https://example.invalid" });
      await assert.rejects(api.listPostPage({ limit: 1 }), error => error instanceof ApiError && error.code === expected);
      const output = [];
      assert.equal(await runDoctor({ api, flags: { json: true }, out: line => output.push(line) }), 1);
      const report = JSON.parse(output.join("\n"));
      assert.equal(report.publicApi.code, expected);
      assert.match(report.publicApi.message, hint);
      assert.doesNotMatch(output.join("\n"), /private-cookie|proxy-password/);
      assert.equal(calls, 2, "each diagnostic must use only its normal public API request");
    }
    const output = [];
    const untrusted = new ApiError(privateText);
    untrusted.code = privateText;
    const api = { base: "https://example.invalid", listPostPage: async () => { throw untrusted; } };
    assert.equal(await runDoctor({ api, flags: { json: true }, out: line => output.push(line) }), 1);
    assert.equal(JSON.parse(output.join("\n")).publicApi.code, "API_CHECK_FAILED");
    assert.doesNotMatch(output.join("\n"), /private-cookie|proxy-password/);
  } finally {
    globalThis.fetch = originalFetch;
    await shutdownProxy();
  }
});
