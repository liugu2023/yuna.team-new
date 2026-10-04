import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { describe, it, after } from "node:test";
import vm from "node:vm";
import ts from "typescript";

// Compile only the imported Functions tree into an isolated directory. This
// keeps these tests runnable on Node 22 without experimental TS loader flags.
const root = fileURLToPath(new URL("../", import.meta.url));
const temporary = await mkdtemp(path.join(tmpdir(), "yuna-lesson-calendar-"));
const compiled = new Set();
async function compile(relative) {
  if (compiled.has(relative)) return;
  compiled.add(relative);
  const source = await readFile(path.join(root, relative), "utf8");
  let output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  }).outputText;
  const dependencies = [];
  output = output.replace(/(from\s*["'])(\.[^"']+)(["'])/g, (_, before, specifier, after) => {
    const dependency = path.normalize(path.join(path.dirname(relative), `${specifier}.ts`));
    dependencies.push(dependency);
    return `${before}${specifier}.mjs${after}`;
  });
  const target = path.join(temporary, relative.replace(/\.ts$/, ".mjs"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, output);
  await Promise.all(dependencies.map(compile));
}
await compile("functions/_shared/lesson-calendar.ts");
await compile("functions/api/lesson-calendar.ics.ts");
const { prepareLessonPlanCalendar: prepare, renderLessonCalendar: render } = await import(
  pathToFileURL(path.join(temporary, "functions/_shared/lesson-calendar.mjs"))
);
const { onRequestGet, onRequestHead } = await import(
  pathToFileURL(path.join(temporary, "functions/api/lesson-calendar.ics.mjs"))
);
const now = "2026-10-01T01:02:03.000Z";
const later = "2026-10-02T01:02:03.000Z";
const lesson = (overrides = {}) => ({
  id: "lesson-one", topic: "计算机基础", date: "2026-10-03", startTime: "00:30", endTime: "02:00",
  department: "开发部", instructor: "老师", location: "101", status: "planned", links: [], ...overrides,
});
const plan = (lessons = [lesson()]) => ({ title: "授课计划", terms: [{ id: "term-one", label: "2026 届", lessons }] });
const save = (value, previous = null, time = now) => prepare(JSON.stringify(value), previous, time);
const unfold = (text) => text.replace(/\r\n[ \t]/g, "");
const events = (text) => [...unfold(text).matchAll(/BEGIN:VEVENT\r\n([\s\S]*?)END:VEVENT/g)].map((match) => match[1]);
const property = (event, name) => event.match(new RegExp(`^${name}:(.*)$`, "m"))?.[1].trim();
const eventByTopic = (text, topic) => events(text).find((event) => property(event, "SUMMARY").includes(topic));

describe("lesson calendar", () => {
  after(async () => { await rm(temporary, { recursive: true, force: true }); });

  it("includes only courses with a confirmed date and both valid times", () => {
    const content = save(plan([
      lesson(), lesson({ id: "no-date", date: "", startTime: "", endTime: "" }),
      lesson({ id: "date-only", startTime: "", endTime: "" }),
    ]));
    const result = render(content, "term-one");
    assert.equal(events(result).length, 1);
    assert.match(result, /DTSTART:20261002T163000Z\r\n/);
    assert.match(result, /DTEND:20261002T180000Z\r\n/);
    assert.doesNotMatch(result, /VALUE=DATE/);
  });

  it("preserves legacy date-only plans without turning them into all-day events", () => {
    const old = { terms: [{ label: "旧课表", lessons: [{ topic: "旧课", date: "2026-10-03" }] }] };
    assert.equal(events(render(save(old), "legacy-term-0")).length, 0);
  });

  it("filters department subscriptions while preserving the combined calendar", () => {
    const content = save(plan([
      lesson(), lesson({ id: "security", topic: "安全基础", department: "网络安全部" }),
      lesson({ id: "public", topic: "公开分享", department: "公开课" }),
    ]));
    assert.equal(events(render(content, "term-one")).length, 3);
    const development = render(content, "term-one", "https://yuna.team", "开发部");
    assert.equal(events(development).length, 1);
    assert.match(unfold(development), /X-WR-CALNAME:2026 届 · 开发部 · 课表/);
    assert.match(development, /URL:https:\/\/yuna.team\/lesson-plan-dev/);
    assert.doesNotMatch(development, /安全基础|公开分享/);
    const publicCalendar = render(content, "term-one", "https://yuna.team", "公开课");
    assert.equal(events(publicCalendar).length, 1);
    assert.equal(events(render(content, "term-one", undefined, "运维部")).length, 0);
    assert.equal(render(content, "missing", undefined, "开发部"), null);
    assert.throws(() => render(content, "term-one", undefined, "不存在的部门"), /部门名称/);
  });

  it("preserves department semester themes and rejects malformed theme maps", () => {
    const value = plan();
    value.terms[0].departmentThemes = { "开发部": "从网页到完整应用", "网络安全部": "Web 安全基础", "运维部": "" };
    const first = save(value);
    assert.deepEqual(JSON.parse(first).terms[0].departmentThemes, value.terms[0].departmentThemes);
    const before = render(first, "term-one");
    value.terms[0].departmentThemes["开发部"] = "新的学期主题";
    const second = save(value, first, later);
    assert.equal(JSON.parse(second).terms[0].departmentThemes["开发部"], "新的学期主题");
    assert.equal(render(second, "term-one"), before);
    for (const themes of [null, [], "学期主题", { "开发部": 42 }, { "": "主题" }]) {
      value.terms[0].departmentThemes = themes;
      assert.throws(() => save(value), /学期授课主题格式无效/);
    }
  });

  it("migrates old snapshots and cancels moved lessons in their previous department", () => {
    const original = plan();
    const legacy = JSON.parse(save(original));
    delete legacy.calendarEvents[0].department;
    delete legacy.calendarEvents[0].previousDepartments;
    const first = JSON.stringify(legacy);
    const oldEvent = events(render(first, "term-one", undefined, "开发部"))[0];
    assert.equal(property(oldEvent, "STATUS"), "CONFIRMED");
    const next = structuredClone(original);
    next.terms[0].lessons[0].department = "运维部";
    const moved = save(next, first, later);
    const previous = events(render(moved, "term-one", undefined, "开发部"))[0];
    const current = events(render(moved, "term-one", undefined, "运维部"))[0];
    assert.equal(property(previous, "STATUS"), "CANCELLED");
    assert.equal(property(previous, "TRANSP"), "TRANSPARENT");
    assert.equal(property(previous, "UID"), property(oldEvent, "UID"));
    assert.ok(Number(property(previous, "SEQUENCE")) > Number(property(oldEvent, "SEQUENCE")));
    assert.equal(property(current, "UID"), property(oldEvent, "UID"));
    assert.equal(property(current, "STATUS"), "CONFIRMED");
    assert.equal(events(render(moved, "term-one")).length, 1);
    assert.equal(property(events(render(moved, "term-one"))[0], "STATUS"), "CONFIRMED");
    const unchanged = save(next, moved, "2026-10-03T01:02:03.000Z");
    assert.equal(render(unchanged, "term-one", undefined, "开发部"), render(moved, "term-one", undefined, "开发部"));
    const restored = save(original, unchanged, "2026-10-04T01:02:03.000Z");
    assert.equal(property(events(render(restored, "term-one", undefined, "开发部"))[0], "STATUS"), "CONFIRMED");
    assert.equal(property(events(render(restored, "term-one", undefined, "运维部"))[0], "STATUS"), "CANCELLED");
    const removed = save({ terms: [] }, restored, "2026-10-05T01:02:03.000Z");
    for (const department of ["开发部", "运维部"]) {
      assert.equal(property(events(render(removed, "term-one", undefined, department))[0], "STATUS"), "CANCELLED");
    }
    const legacyRemoved = save({ terms: [] }, first, later);
    assert.equal(property(events(render(legacyRemoved, "term-one", undefined, "开发部"))[0], "STATUS"), "CANCELLED");
  });

  it("rejects impossible dates, clock values, and backwards intervals", () => {
    for (const override of [
      { date: "2026-02-29" }, { date: "2026-04-31" }, { date: "2026-13-01" },
      { startTime: "24:00" }, { endTime: "02:60" }, { startTime: "03:00", endTime: "02:00" },
      { startTime: "02:00", endTime: "02:00" },
      { date: "" }, { startTime: "" }, { endTime: "" }, { timeZone: "Europe/London" },
    ]) assert.throws(() => save(plan([lesson(override)])), JSON.stringify(override));
    assert.equal(events(render(save(plan([lesson({ date: "2028-02-29" })])), "term-one")).length, 1);
  });

  it("keeps UIDs through course edits, reordering and term renaming", () => {
    const original = plan([lesson(), lesson({ id: "lesson-two", topic: "网络" })]);
    const first = save(original);
    const firstEvent = eventByTopic(render(first, "term-one"), "计算机基础");
    const next = structuredClone(original);
    next.terms[0].label = "重新命名";
    next.terms[0].lessons.reverse();
    next.terms[0].lessons[1].topic = "新的主题";
    next.terms[0].lessons[1].location = "202";
    const second = save(next, first, later);
    const secondEvent = eventByTopic(render(second, "term-one"), "新的主题");
    assert.equal(property(secondEvent, "UID"), property(firstEvent, "UID"));
    assert.ok(Number(property(secondEvent, "SEQUENCE")) > Number(property(firstEvent, "SEQUENCE")));
    assert.equal(render(save(next, second, "2026-10-03T01:02:03.000Z"), "term-one"), render(second, "term-one"));
  });

  it("retains cancellation tombstones for removed courses and unconfirmed times", () => {
    for (const change of [
      (value) => { value.terms[0].lessons = []; },
      (value) => { value.terms[0].lessons[0].startTime = ""; value.terms[0].lessons[0].endTime = ""; },
      (value) => { value.terms[0].lessons[0].status = "cancelled"; },
    ]) {
      const original = plan();
      const first = save(original);
      const prior = events(render(first, "term-one"))[0];
      change(original);
      const result = save(original, first, later);
      const cancelled = events(render(result, "term-one"))[0];
      assert.equal(property(cancelled, "STATUS"), "CANCELLED");
      assert.equal(property(cancelled, "UID"), property(prior, "UID"));
      assert.ok(Number(property(cancelled, "SEQUENCE")) > Number(property(prior, "SEQUENCE")));
      assert.equal(property(cancelled, "DTSTART"), property(prior, "DTSTART"));
    }
  });

  it("keeps a deleted term subscribed and restores its original event identity", () => {
    const original = plan();
    const first = save(original);
    const initial = events(render(first, "term-one"))[0];
    const removed = save({ title: "授课计划", terms: [] }, first, later);
    const cancellation = events(render(removed, "term-one"))[0];
    assert.equal(property(cancellation, "STATUS"), "CANCELLED");
    const stillRemoved = save({ title: "授课计划", terms: [] }, removed, "2026-10-03T01:02:03.000Z");
    assert.equal(render(stillRemoved, "term-one"), render(removed, "term-one"));
    const restored = events(render(save(original, stillRemoved, "2026-10-04T01:02:03.000Z"), "term-one"))[0];
    assert.equal(property(restored, "UID"), property(initial, "UID"));
    assert.equal(property(restored, "STATUS"), "CONFIRMED");
    assert.ok(Number(property(restored, "SEQUENCE")) > Number(property(cancellation, "SEQUENCE")));
  });

  it("escapes calendar text and folds UTF-8 without corrupting multibyte characters", () => {
    const title = "中文🙂".repeat(30) + ",;\\\nBEGIN:VEVENT\nSUMMARY:injected";
    const result = render(save(plan([lesson({ topic: title })])), "term-one");
    assert.equal(events(result).length, 1);
    assert.ok(result.endsWith("\r\n"));
    assert.doesNotMatch(result.replaceAll("\r\n", ""), /[\r\n]/);
    for (const line of result.split("\r\n")) assert.ok(Buffer.byteLength(line) <= 75, line);
    assert.ok(unfold(result).includes("中文🙂".repeat(30)));
    assert.ok(unfold(result).includes("\\,\\;\\\\\\nBEGIN:VEVENT\\nSUMMARY:injected"));
  });

  it("ignores client-supplied calendar snapshots", () => {
    const value = plan();
    value.calendarEvents = [{ uid: "attacker", sequence: 999, summary: "injected" }];
    const result = render(save(value), "term-one");
    assert.equal(events(result).length, 1);
    assert.doesNotMatch(result, /attacker|injected|SEQUENCE:999/);
    const legitimate = save(plan());
    value.calendarEvents = [];
    assert.equal(render(save(value, legitimate, later), "term-one"), render(legitimate, "term-one"));
    const duplicateLessons = plan([lesson(), lesson()]);
    assert.throws(() => save(duplicateLessons));
    const duplicateTerms = plan();
    duplicateTerms.terms.push(structuredClone(duplicateTerms.terms[0]));
    assert.throws(() => save(duplicateTerms));
  });

  it("accepts old empty records and rejects malformed stored identities", () => {
    const initial = save(plan(), "{}");
    assert.equal(events(render(initial, "term-one")).length, 1);
    for (const value of [null, 42, undefined]) {
      const corrupt = JSON.parse(initial);
      corrupt.calendarEvents[0].lessonId = value;
      assert.throws(() => render(JSON.stringify(corrupt), "term-one"), /订阅数据无效/);
    }
  });

  it("resolves lesson resources against the configured site and makes cancellation transparent", () => {
    const value = plan([lesson({ status: "cancelled", session: "第 3 次课", links: [
      { label: "课件", url: "/media/notes.pdf" }, { label: "invalid", url: "javascript:alert(1)" },
    ] })]);
    const event = events(render(JSON.stringify(value), "term-one", "https://calendar.example"))[0];
    assert.match(event, /https:\/\/calendar.example\/media\/notes.pdf/);
    assert.match(event, /URL:https:\/\/calendar.example\/lesson-plan/);
    assert.match(event, /TRANSP:TRANSPARENT/);
    assert.doesNotMatch(event, /javascript:|第 第/);
  });

  it("keeps frontend IDs and time eligibility consistent through normalization", async () => {
    const context = vm.createContext({ window: { blog: {}, location: { origin: "https://yuna.team" } }, URL });
    vm.runInContext(await readFile(path.join(root, "public/js/lesson-plan.js"), "utf8"), context);
    const value = plan([lesson(), lesson({ id: "second", startTime: "", endTime: "" })]);
    const normalized = context.normalizeLessonPlan(value);
    normalized.terms[0].label = "新的届次名称";
    normalized.terms[0].lessons.reverse();
    const result = context.normalizeLessonPlan(normalized);
    assert.equal(result.terms[0].id, "term-one");
    assert.equal(result.terms[0].lessons[1].id, "lesson-one");
    assert.match(context.lessonTimeLabel(result.terms[0].lessons[1]), /00:30.*02:00.*北京时间/);
    assert.equal(context.lessonTimeLabel(result.terms[0].lessons[0]), "具体时间待定");
    assert.equal(context.lessonDateValue("2026-02-29"), "");
    assert.equal(context.lessonDateValue("2028-02-29"), "2028-02-29");
  });

  it("serves matching GET and HEAD headers, conditional requests and explicit endpoint failures", async () => {
    const content = save(plan([lesson(), lesson({ id: "ops", topic: "Linux", department: "运维部" })]));
    const record = { key: "lesson-plan", kind: "json", title: "课表", content, updated_at: now };
    const request = async (query = "?term=term-one", value = record, headers = {}, method = "GET") => (method === "HEAD" ? onRequestHead : onRequestGet)({
      request: new Request(`https://yuna.team/api/lesson-calendar.ics${query}`, { headers, method }),
      env: { BLOG_DB: { prepare: () => ({ bind: () => ({ first: async () => {
        if (value instanceof Error) throw value;
        return value;
      } }) }) } },
    });
    const response = await request();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/calendar/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.ok(response.headers.get("cache-control"));
    const etag = response.headers.get("etag");
    assert.ok(etag);
    assert.equal(events(await response.text()).length, 2);
    const departmentResponse = await request("?term=term-one&department=开发部");
    assert.equal(departmentResponse.status, 200);
    assert.equal(events(await departmentResponse.text()).length, 1);
    const departmentEtag = departmentResponse.headers.get("etag");
    assert.notEqual(departmentEtag, etag);
    assert.equal((await request("?term=term-one&department=开发部", record, { "if-none-match": departmentEtag })).status, 304);
    assert.equal((await request("?term=term-one&department=运维部", record, { "if-none-match": departmentEtag })).status, 200);
    const unchanged = await request("?term=term-one", record, { "if-none-match": etag });
    assert.equal(unchanged.status, 304);
    assert.equal(await unchanged.text(), "");
    assert.equal((await request("?term=term-one", record, { "if-none-match": `"different", W/${etag}` })).status, 304);
    assert.equal((await request("?term=term-one", record, { "if-none-match": '"different"' })).status, 200);
    assert.equal((await request("")).status, 400);
    assert.equal((await request("?term=%0Ainvalid")).status, 400);
    assert.equal((await request("?term=unknown")).status, 404);
    assert.equal((await request("?term=term-one", null)).status, 503);
    assert.equal((await request("?term=term-one", { ...record, content: "{" })).status, 503);
    assert.equal((await request("?term=term-one", new Error("D1 unavailable"))).status, 503);

    for (const [query, value, headers, status] of [
      ["?term=term-one", record, {}, 200],
      ["?term=term-one&department=开发部", record, {}, 200],
      ["?term=term-one&department=开发部", record, { "if-none-match": departmentEtag }, 304],
      ["?term=term-one&department=公开课", record, {}, 200],
      ["?term=term-one&department=unknown", record, {}, 400],
      ["?term=term-one&department=", record, {}, 400],
      ["?term=term-one", record, { "if-none-match": etag }, 304],
      ["?term=term-one", record, { "if-none-match": `"different", W/${etag}` }, 304],
      ["?term=term-one", record, { "if-none-match": "*" }, 304],
      ["?term=term-one", record, { "if-none-match": '"different"' }, 200],
      ["", record, {}, 400],
      ["?term=%0Ainvalid", record, {}, 400],
      ["?term=unknown", record, {}, 404],
      ["?term=term-one", null, {}, 503],
      ["?term=term-one", { ...record, kind: "markdown" }, {}, 503],
      ["?term=term-one", { ...record, content: "{" }, {}, 503],
      ["?term=term-one", new Error("D1 unavailable"), {}, 503],
    ]) {
      const get = await request(query, value, headers);
      const head = await request(query, value, headers, "HEAD");
      assert.equal(get.status, status);
      assert.equal(head.status, get.status);
      assert.deepEqual([...head.headers], [...get.headers]);
      assert.equal(head.body, null);
      assert.equal(await head.text(), "");
    }
  });
});
