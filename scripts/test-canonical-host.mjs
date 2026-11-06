import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import ts from "typescript";

// 裸域 → www 的 301 规则（functions/_shared/canonical-host.ts）。
const temporary = await mkdtemp(path.join(tmpdir(), "yuna-canonical-"));
after(() => rm(temporary, { recursive: true, force: true }));
for (const name of ["canonical-host", "oidc"]) {
  const source = await readFile(new URL(`../functions/_shared/${name}.ts`, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } });
  await writeFile(path.join(temporary, `${name}.mjs`), outputText.replace(/from "\.\/(\w[\w-]*)"/g, 'from "./$1.mjs"'));
}
const { apexRedirect } = await import(pathToFileURL(path.join(temporary, "canonical-host.mjs")).href);

const env = {
  PUBLIC_BASE_URL: "https://www.yuna.team",
  SSO_ALLOWED_HOSTS: "https://www.yuna.team/auth/callback,https://yuna-team-new.pages.dev/auth/callback,https://yuna.team/auth/callback",
};
const request = (url, { method = "GET", host } = {}) =>
  new Request(url, { method, headers: host ? { "X-Forwarded-Host": host } : {} });

describe("apex redirect", () => {
  it("sends apex page requests to www with the path and query intact", () => {
    const response = apexRedirect(env, request("https://yuna.team/post?slug=abc"));
    assert.equal(response.status, 301);
    assert.equal(response.headers.get("location"), "https://www.yuna.team/post?slug=abc");
  });

  it("recognises the apex behind the CDN through the trusted forwarded host", () => {
    const response = apexRedirect(env, request("https://yuna-team-new.pages.dev/team", { host: "yuna.team" }));
    assert.equal(response.headers.get("location"), "https://www.yuna.team/team");
  });

  it("leaves www, previews, APIs, auth callbacks and writes alone", () => {
    assert.equal(apexRedirect(env, request("https://www.yuna.team/")), null);
    assert.equal(apexRedirect(env, request("https://yuna-team-new.pages.dev/")), null);
    assert.equal(apexRedirect(env, request("https://yuna.team/api/posts")), null);
    assert.equal(apexRedirect(env, request("https://yuna.team/auth/callback?code=x")), null);
    assert.equal(apexRedirect(env, request("https://yuna.team/", { method: "POST" })), null);
  });

  it("does nothing when the canonical host is not a www host", () => {
    assert.equal(apexRedirect({ ...env, PUBLIC_BASE_URL: "https://yuna.team" }, request("https://yuna.team/")), null);
  });
});
