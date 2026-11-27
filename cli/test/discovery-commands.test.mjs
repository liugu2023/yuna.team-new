import assert from "node:assert/strict";
import test, { after, before, describe } from "node:test";
import http from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { YunaApi } from "../dist/api.js";
import { COMMAND_SPECS, parseCli } from "../dist/args.js";
import { selectPosts } from "../dist/post-list.js";
import { runPosts } from "../dist/commands/posts.js";
import { runRead } from "../dist/commands/read.js";
import { runLesson } from "../dist/commands/lesson.js";
import { runDoctor } from "../dist/commands/doctor.js";
import { shutdownProxy } from "../dist/net.js";

function context(api, flags = {}, positionals = []) {
  const output = [];
  return { api, flags: { ...parseCli([]).flags, json: true, ...flags }, positionals, width: 88,
    out: (line = "") => output.push(line), output };
}

test("search and upcoming flags have an unambiguous command scope", () => {
  assert.ok(COMMAND_SPECS.play.offline);
  assert.deepEqual(parseCli(["posts", "Docker Compose", "--tag", "运维"]).positionals, ["posts", "Docker Compose"]);
  assert.equal(parseCli(["lesson", "--next", "--term", "2026"]).flags.next, true);
  assert.equal(parseCli(["lesson", "--next", "--department", "运维"]).flags.department, "运维");
  assert.equal(parseCli(["lesson", "-d", "开发部"]).flags.department, "开发部");
  assert.doesNotThrow(() => parseCli(["doctor", "--json", "--proxy", "http://localhost:7890"]));
  for (const args of [["posts", "one", "two"], ["posts", "--next"], ["posts", "-d", "运维"], ["doctor", "extra"], ["doctor", "--all"],
    ["lesson", "--next", "--all"], ["lesson", "--next", "-n", "1"], ["lesson", "--next", "--status", "planned"]]) {
    assert.throws(() => parseCli(args), /多余|不支持|不能/);
  }
});

test("keyword search spans later pages and combines fields, tag, kind and result limit", async () => {
  const posts = Array.from({ length: 600 }, (_, index) => ({ slug: `p${index}`, title: "常规文章", tag: "运维", kind: "article" }));
  posts[51].title = "Docker 网络";
  posts[130].excerpt = "介绍 DOCKER Compose";
  posts[300].author_name = "Docker 同学";
  posts[500].tag = "Docker 运维";
  posts[550].coauthors = [{ name: "docker 合作者" }];
  posts[599].coauthors = [null, { name: 5 }];
  posts.push({ slug: "knowledge", title: "Docker 手册", tag: "运维", kind: "knowledge" });
  const pages = [];
  const api = { listPostPage: async ({ page, limit, kind }) => {
    pages.push(page);
    const entries = posts.filter(post => !kind || post.kind === kind);
    return { posts: entries.slice((page - 1) * limit, page * limit), pagination: {
      page, perPage: limit, total: entries.length, totalPages: Math.ceil(entries.length / limit),
    } };
  } };
  assert.deepEqual((await selectPosts(api, { keyword: " DoCkEr ", tag: "运维", kind: "article" })).map(post => post.slug), ["p51", "p130", "p300", "p500", "p550"]);
  assert.equal(pages.at(-1), 12);
  pages.length = 0;
  assert.deepEqual((await selectPosts(api, { keyword: "docker", limit: 2 })).map(post => post.slug), ["p51", "p130"]);
  assert.equal(pages.at(-1), 3);
  assert.deepEqual((await selectPosts(api, { keyword: "docker", kind: "knowledge" })).map(post => post.slug), ["knowledge"]);
  assert.deepEqual(await selectPosts(api, { keyword: "missing" }), []);
});

test("searched lists retain numeric read snapshots and an empty search clears them", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "yuna-discovery-"));
  const previousCache = process.env.YUNA_CACHE_DIR;
  process.env.YUNA_CACHE_DIR = directory;
  let posts = [{ slug: "match", title: "Docker 指南" }, { slug: "other", title: "其它文章" }];
  const api = { base: "https://search.example.test", url: value => `https://search.example.test${value}`,
    listPostPage: async () => ({ posts }),
    getPost: async slug => ({ post: posts.find(post => post.slug === slug), markdown: "" }),
  };
  try {
    const listing = context(api, {}, ["docker"]);
    await runPosts(listing);
    assert.equal(JSON.parse(listing.output.join("\n"))[0].slug, "match");
    posts.unshift({ slug: "new", title: "Docker 新文章" });
    const reading = context(api, {}, ["1"]);
    await runRead(reading);
    assert.equal(JSON.parse(reading.output.join("\n")).post.slug, "match");
    const empty = context(api, { json: false }, ["missing"]);
    await runPosts(empty);
    assert.match(empty.output.join("\n"), /没有匹配该关键词/);
    await assert.rejects(runRead(context(api, {}, ["1"])), /只有 0 篇/);
  } finally {
    if (previousCache === undefined) delete process.env.YUNA_CACHE_DIR;
    else process.env.YUNA_CACHE_DIR = previousCache;
    assert.ok(path.resolve(directory).startsWith(path.join(path.resolve(os.tmpdir()), "yuna-discovery-")));
    await rm(directory, { recursive: true, force: true });
  }
});

const NOW = Date.parse("2026-10-03T02:00:00Z"); // 北京时间 10:00，和宿主系统时区无关。
const lesson = (topic, date = "2026-10-03", startTime = "11:00", extra = {}) => ({ topic, date, startTime, endTime: "12:00", status: "planned", ...extra });
const lessonContext = (terms, flags = {}) => context({ base: "https://lessons.example.test", getJsonRecord: async () => ({ terms }) }, flags);
const lessonResult = async (terms, flags = { next: true }, now = NOW) => {
  const ctx = lessonContext(terms, flags);
  await runLesson(ctx, now);
  return JSON.parse(ctx.output.join("\n"));
};

test("lesson preserves calendar IDs and exact Beijing times while accepting legacy records", async () => {
  const terms = [{ id: "term-id", label: "2026", lessons: [
    lesson("新课", "2026-10-03", "19:00", { id: "lesson-id", endTime: "21:00", timeZone: "Asia/Shanghai" }),
    { topic: "旧课", date: "2026/10/4", week: "第二次" },
    { topic: "日期错误", date: "2026-02-30", startTime: "25:00" },
  ] }];
  const result = await lessonResult(terms, {});
  assert.equal(result.terms[0].id, "term-id");
  const [modern, legacy, invalid] = result.terms[0].lessons;
  assert.deepEqual([modern.id, modern.startTime, modern.endTime, modern.timeZone], ["lesson-id", "19:00", "21:00", "Asia/Shanghai"]);
  assert.deepEqual([legacy.id, legacy.date, legacy.startTime, legacy.endTime, legacy.timeZone, legacy.session], ["legacy-lesson-1", "2026-10-04", "", "", "Asia/Shanghai", "第二次"]);
  assert.equal(invalid.date, "");
  assert.equal(invalid.startTime, "");
  const text = lessonContext(terms, { json: false });
  await runLesson(text, NOW);
  assert.match(text.output.join("\n"), /19:00–21:00（北京时间）/);
  assert.match(text.output.join("\n"), /具体时间待定/);
});

test("next lesson searches all terms by future start time and excludes completed, cancelled and undated entries", async () => {
  const terms = [
    { label: "置顶届次", order: 20, lessons: [lesson("明天", "2026-10-04"), lesson("已开始", undefined, "09:59"), lesson("此刻", undefined, "10:00"), lesson("已完成", undefined, "10:01", { status: "completed" }), lesson("取消", undefined, "10:02", { status: "cancelled" }), lesson("日期待定", ""), lesson("非本站时区", undefined, "10:03", { timeZone: "Europe/London" })] },
    { label: "旧届次", order: 0, lessons: [lesson("下一次", undefined, "10:30"), lesson("稍后", undefined, "11:30")] },
  ];
  const result = await lessonResult(terms);
  assert.equal(result.terms.length, 1);
  assert.equal(result.terms[0].label, "旧届次");
  assert.equal(result.terms[0].lessons[0].topic, "下一次");
  assert.equal(result.terms[0].total, 1);
  assert.equal((await lessonResult(terms, { next: true, term: "置顶" })).terms[0].lessons[0].topic, "明天");
});

test("next lesson keeps today's unspecified time, prefers confirmed future times, and rolls over at Beijing midnight", async () => {
  const terms = [{ label: "2026", lessons: [lesson("今天待定", undefined, "", { endTime: "" }), lesson("明天", "2026-10-04", "00:30"), lesson("昨晚", "2026-10-02", "23:50")] }];
  assert.equal((await lessonResult(terms)).terms[0].lessons[0].topic, "今天待定");
  terms[0].lessons.push(lesson("今天已定", undefined, "19:00"));
  assert.equal((await lessonResult(terms)).terms[0].lessons[0].topic, "今天已定");
  assert.equal((await lessonResult(terms, { next: true }, Date.parse("2026-10-03T16:00:00Z"))).terms[0].lessons[0].topic, "明天");
  assert.deepEqual((await lessonResult(terms, { next: true }, Date.parse("2026-10-04T16:00:00Z"))).terms, []);
  const text = lessonContext([], { next: true, json: false });
  await runLesson(text, NOW);
  assert.match(text.output.join("\n"), /暂无已确定日期的下一次课/);
});

test("lesson --department filters both regular schedules and --next across terms", async () => {
  const terms = [
    { label: "第10届", order: 10, lessons: [
      lesson("开发课", "2026-10-03", "11:00", { department: "开发部" }),
      lesson("运维课", "2026-10-03", "19:00", { department: "运维部" }),
      lesson("安全课", "2026-10-04", "19:00", { department: "网络安全部" }),
    ] },
    { label: "第9届", order: 1, lessons: [
      lesson("旧运维课", "2026-10-03", "14:00", { department: "运维部" }),
    ] },
  ];
  const opsList = await lessonResult(terms, { department: "运维" });
  assert.deepEqual(opsList.terms[0].lessons.map(item => item.topic), ["运维课"]);
  assert.equal(opsList.terms[0].total, 1);
  const opsNext = await lessonResult(terms, { next: true, department: "运维部" });
  assert.equal(opsNext.terms[0].label, "第9届");
  assert.equal(opsNext.terms[0].lessons[0].topic, "旧运维课");
  const missingNext = await lessonResult(terms, { next: true, department: "组宣部" });
  assert.deepEqual(missingNext.terms, []);
  await assert.rejects(runLesson(lessonContext(terms, { department: "   " }), NOW), /--department/);
});

describe("doctor public API diagnostics", () => {
  let server, base, requests, mode;
  before(async () => {
    server = http.createServer((request, response) => {
      requests.push(request.url);
      response.setHeader("content-type", "application/json");
      if (mode === "error") { response.writeHead(503); response.end('{"error":"password=private-cookie; http://user:secret@proxy.invalid"}'); }
      else if (mode === "malformed") response.end('{"posts":null}');
      else response.end('{"posts":[]}');
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  });
  after(async () => {
    await shutdownProxy();
    await new Promise(resolve => { server.close(resolve); server.closeAllConnections(); });
  });
  test("doctor uses one small real API request and reports the normalized site and runtime", async () => {
    requests = []; mode = "ok";
    const ctx = context(new YunaApi({ base: `${base}/` }));
    assert.equal(await runDoctor(ctx, { version: "0.3.0" }), 0);
    const result = JSON.parse(ctx.output.join("\n"));
    assert.equal(result.ok, true);
    assert.equal(result.site, base);
    assert.equal(result.version, "0.3.0");
    assert.equal(result.runtime.node, process.versions.node);
    assert.equal(result.network.mode, "direct");
    assert.equal(requests.length, 1);
    const request = new URL(requests[0], base);
    assert.equal(request.pathname, "/api/posts");
    assert.equal(request.searchParams.get("perPage"), "1");
  });
  test("doctor fails safely for HTTP errors, invalid responses and proxy setup failures", async () => {
    requests = []; mode = "error";
    const ctx = context(new YunaApi({ base }), { proxy: "http://user:secret@proxy.invalid" });
    assert.equal(await runDoctor(ctx, { version: "0.3.0", proxy: true }), 1);
    const result = JSON.parse(ctx.output.join("\n"));
    assert.equal(result.network.mode, "explicit-proxy");
    assert.equal(result.publicApi.code, "HTTP_ERROR");
    assert.equal(result.publicApi.status, 503);
    assert.doesNotMatch(ctx.output.join("\n"), /private-cookie|password|secret|proxy\.invalid/);
    mode = "malformed";
    const malformed = context(new YunaApi({ base }));
    assert.equal(await runDoctor(malformed), 1);
    assert.equal(JSON.parse(malformed.output.join("\n")).publicApi.code, "RESPONSE_FORMAT_ERROR");
    requests = [];
    const failed = context(new YunaApi({ base }), { json: false });
    assert.equal(await runDoctor(failed, { proxy: true, initializationError: new Error("secret") }), 1);
    assert.equal(requests.length, 0);
    assert.match(failed.output.join("\n"), /未发送接口请求/);
    assert.doesNotMatch(failed.output.join("\n"), /secret/);
  });
});
