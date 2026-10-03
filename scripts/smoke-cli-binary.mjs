// Test the actual release archive on its native runner, or use --node for a local source smoke.
// All API requests stay on a temporary loopback fixture; no browser or remote service is opened.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { chmod, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const [mode, input, ...extra] = process.argv.slice(2);
assert.ok(["--artifacts", "--binary", "--node"].includes(mode) && input && !extra.length,
  "Usage: node scripts/smoke-cli-binary.mjs --artifacts <directory> | --binary <executable> | --node <entry.mjs>");
const version = JSON.parse(await readFile(path.join(root, "cli/package.json"), "utf8")).version;
const temporaryRoot = await realpath(os.tmpdir());
const directory = await mkdtemp(path.join(temporaryRoot, "yuna-binary-smoke-"));
const sockets = new Set();
let server;

try {
  let executable = path.resolve(input);
  let prefix = [];
  if (mode === "--node") {
    executable = process.execPath;
    prefix = [path.resolve(input)];
  } else if (mode === "--artifacts") {
    const platform = process.platform === "win32" ? "windows" : process.platform;
    assert.ok(["windows", "darwin", "linux"].includes(platform), `Unsupported platform: ${platform}`);
    assert.ok(["x64", "arm64"].includes(process.arch), `Unsupported architecture: ${process.arch}`);
    const stem = `yuna-${platform}-${process.arch}`;
    const archive = `${stem}${platform === "windows" ? ".zip" : ".tar.gz"}`;
    const artifactDirectory = path.resolve(input);
    const checksumLines = (await readFile(path.join(artifactDirectory, "SHA256SUMS.txt"), "utf8")).trim().split(/\r?\n/);
    const checksums = checksumLines.map(line => /^([a-f0-9]{64})\s+\*?([^\s]+)$/.exec(line));
    assert.ok(checksums.every(Boolean), "Malformed SHA256SUMS.txt");
    const matches = checksums.filter(item => item[2] === archive);
    assert.equal(matches.length, 1, `Expected one checksum for ${archive}`);
    const actual = createHash("sha256").update(await readFile(path.join(artifactDirectory, archive))).digest("hex");
    assert.equal(actual, matches[0][1], `Checksum mismatch for ${archive}`);
    // Windows hosted runners include BSD tar, which also extracts the Windows zip archive.
    await exec("tar", ["-xf", path.join(artifactDirectory, archive), "-C", directory], { windowsHide: true, timeout: 60000 });
    executable = path.join(directory, `${stem}${platform === "windows" ? ".exe" : ""}`);
    if (platform !== "windows") await chmod(executable, 0o755);
    console.log(`Verified archive: ${archive} (${process.platform}/${process.arch})`);
  }

  const posts = Array.from({ length: 51 }, (_, index) => ({
    id: `smoke-${index + 1}`, slug: `smoke-${index + 1}`, title: `冒烟文章 ${index + 1}`,
    kind: "article", status: "published", tag: "运维", author_name: "YUNA",
  }));
  const markdown = "# 冒烟正文\n\n[本地附件](/media/smoke.pdf)";
  const lessonPlan = { title: "冒烟课表", terms: [{
    id: "smoke-term", label: "2030", order: 1, lessons: [{
      id: "smoke-lesson", date: "2030-10-01", startTime: "19:00", endTime: "21:00", timeZone: "Asia/Shanghai",
      topic: "终端与网络", status: "planned", links: [{ label: "课件", url: "/media/smoke.pdf" }],
    }],
  }] };
  const requests = [];
  server = http.createServer((request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    requests.push(url.pathname);
    response.setHeader("content-type", "application/json; charset=utf-8");
    if (request.method !== "GET") {
      response.writeHead(405);
      response.end(JSON.stringify({ error: "Fixture only accepts GET" }));
    } else if (url.pathname === "/api/posts") {
      const page = Number(url.searchParams.get("page") || 1);
      const perPage = Math.min(50, Number(url.searchParams.get("perPage") || 10));
      response.end(JSON.stringify({ posts: posts.slice((page - 1) * perPage, page * perPage), pagination: {
        page, perPage, total: posts.length, totalPages: Math.ceil(posts.length / perPage),
      } }));
    } else if (url.pathname === "/api/posts/smoke-1") {
      response.end(JSON.stringify({ post: posts[0], markdown }));
    } else if (url.pathname === "/api/site") {
      response.end(JSON.stringify({ records: { "lesson-plan": { kind: "json", content: JSON.stringify(lessonPlan) } } }));
    } else {
      response.writeHead(404);
      response.end(JSON.stringify({ error: "Fixture route not found" }));
    }
  });
  server.on("connection", socket => {
    sockets.add(socket);
    socket.on("close", () => sockets.delete(socket));
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const env = { ...process.env, NO_COLOR: "1", YUNA_CACHE_DIR: path.join(directory, "cache"), YUNA_API_BASE: base };
  for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy", "NODE_OPTIONS"]) delete env[key];
  async function cli(args, expectedCode = 0) {
    let result;
    try {
      result = { code: 0, ...await exec(executable, [...prefix, ...args], {
        cwd: root, env, windowsHide: true, timeout: 20000, maxBuffer: 2 * 1024 * 1024,
      }) };
    } catch (error) {
      result = { code: error.code, stdout: error.stdout ?? "", stderr: error.stderr ?? "" };
    }
    assert.equal(result.code, expectedCode, `${args.join(" ")}\n${result.stderr}`);
    if (expectedCode === 0) assert.equal(result.stderr, "", `Unexpected warning: ${result.stderr}`);
    return result;
  }
  assert.equal((await cli(["--version"])).stdout.trim(), `yuna ${version}`);
  assert.match((await cli(["--help"])).stdout, /yuna <命令>/);
  assert.deepEqual(JSON.parse((await cli(["open", "cli", "--json"])).stdout), { target: "cli", url: `${base}/cli` });
  const game = JSON.parse((await cli(["play", "packet", "--seed", "yuna", "--json"])).stdout);
  assert.equal(game.game, "packet");
  assert.equal(game.seed, "yuna");
  assert.equal(game.status, "playing");
  assert.equal(game.moves, 0);
  assert.equal(game.grid[game.position.y][game.position.x], "S");
  assert.notEqual((await cli(["posts", "--nope"], 1)).stderr, "");
  assert.equal(requests.length, 0, "Offline and usage commands must not contact the fixture");
  const listed = JSON.parse((await cli(["posts", "-n", "51", "--json"])).stdout);
  assert.equal(listed.length, 51);
  assert.equal(requests.filter(item => item === "/api/posts").length, 2);
  assert.deepEqual(JSON.parse((await cli(["read", "1", "--json"])).stdout), { post: posts[0], markdown });
  assert.match((await cli(["read", "1"])).stdout, new RegExp(`${base}/media/smoke\\.pdf`));
  const lessons = JSON.parse((await cli(["lesson", "--json"])).stdout);
  assert.equal(lessons.title, lessonPlan.title);
  assert.equal(lessons.terms[0].lessons[0].startTime, "19:00");
  assert.equal(lessons.terms[0].lessons[0].endTime, "21:00");
  assert.equal(lessons.terms[0].lessons[0].timeZone, "Asia/Shanghai");
  assert.equal(lessons.terms[0].lessons[0].links[0].url, `${base}/media/smoke.pdf`);
  assert.match((await cli(["lesson"])).stdout, /19:00–21:00/);
  console.log(`CLI smoke passed: version, help, links, offline game, errors, pagination, history, reading and lessons (${process.platform}/${process.arch}).`);
} finally {
  if (server) {
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
  }
  const resolvedDirectory = await realpath(directory);
  assert.equal(path.dirname(resolvedDirectory), temporaryRoot, "Cleanup must stay in the temporary directory");
  assert.ok(path.basename(resolvedDirectory).startsWith("yuna-binary-smoke-"), "Unexpected cleanup target");
  await rm(resolvedDirectory, { recursive: true, force: true });
}
