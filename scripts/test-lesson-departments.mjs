import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import vm from "node:vm";

const source = await readFile(new URL("../public/js/lesson-plan.js", import.meta.url), "utf8");
const editableSource = await readFile(new URL("../public/js/editable-blocks.js", import.meta.url), "utf8");
const plain = (value) => JSON.parse(JSON.stringify(value));
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

// Exercise the real renderer and filter callbacks with only the browser surface
// they need; no browser launch or screenshots are involved.
function frontend(department = "", search = "") {
  const location = new URL(`/lesson-plan-dev.html${search}`, "https://yuna.team");
  const history = {
    state: { source: "lesson-tests" },
    replacements: [],
    replaceState(state, title, url) {
      this.state = state;
      this.replacements.push(String(url));
      location.href = new URL(url, location).href;
    },
  };
  const context = vm.createContext({
    window: { blog: {}, location, history },
    document: {
      body: { dataset: { lessonDepartment: department } },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    URL,
    URLSearchParams,
    escapeHtml,
    safeContactLinkUrl: (link) => link.url,
    setButtonBusy: (button, busy) => { if (button) button.disabled = Boolean(busy); },
  });
  vm.runInContext(source, context);
  return context;
}

const course = (id, department, overrides = {}) => ({
  id, department, topic: `${id} 课程`, date: "", status: "planned", links: [], ...overrides,
});
const fixture = () => ({
  title: "协会授课计划",
  terms: [
    {
      id: "autumn", label: "2026 秋季", subtitle: "全协会学期说明", order: 20,
      departmentThemes: { 开发部: "Web 开发", 网络安全部: "网络攻防", 运维部: "Linux 运维" },
      lessons: [
        course("dev-1", "开发部"), course("dev-2", "开发部"), course("security-1", "网络安全部"),
        course("unknown-1", "旧部门"), course("unassigned-1", ""),
      ],
    },
    {
      id: "spring", label: "2026 春季", subtitle: "上学期说明", order: 10,
      departmentThemes: { 开发部: "JavaScript 基础", 网络安全部: "安全入门" },
      lessons: [course("old-dev", "开发部"), course("old-security", "网络安全部")],
    },
    {
      id: "future", label: "2027 春季", subtitle: "新学期计划", order: 30,
      departmentThemes: { 开发部: "工程实践" }, lessons: [],
    },
  ],
});
const termById = (plan, id) => plan.terms.find((term) => term.id === id);
const lessonIds = (term) => plain(term.lessons.map((lesson) => lesson.id)).sort();
function paint(context, plan) {
  const container = { innerHTML: "", querySelector: () => null, querySelectorAll: () => [] };
  context.paintLessonPlan(container, context.normalizeLessonPlan(plan));
  return container.innerHTML;
}
function calendarUrls(html) {
  return [...html.matchAll(/(?:href|data-copy-lesson-calendar|value)="([^"]+)"/g)]
    .map((match) => match[1].replaceAll("&amp;", "&"))
    .filter((value) => value.includes("/api/lesson-calendar.ics"))
    .map((value) => new URL(value));
}
function renderedPanels(html) {
  const starts = [...html.matchAll(/<section\b[^>]*\bdata-lesson-term-panel="([^"]+)"[^>]*>/g)];
  return starts.map((match, index) => ({
    id: match[1],
    hidden: /\shidden(?:\s|>|=)/.test(match[0]),
    html: html.slice(match.index, starts[index + 1]?.index ?? html.length),
  }));
}

function editorForm(terms, department) {
  const input = (value = "") => ({ value, classList: { toggle() {} } });
  const fieldsets = terms.map((term) => {
    const rows = term.lessons.map((lesson) => ({
      dataset: { lessonId: lesson.id },
      querySelector: (selector) => input({
        "[data-lesson-topic]": lesson.topic,
        "[data-lesson-date]": lesson.date,
        "[data-lesson-start-time]": lesson.startTime,
        "[data-lesson-end-time]": lesson.endTime,
        "[data-lesson-session]": lesson.session,
        "[data-lesson-department]": lesson.department,
        "[data-lesson-instructor]": lesson.instructor,
        "[data-lesson-location]": lesson.location,
        "[data-lesson-status]": lesson.status,
      }[selector] || ""),
    }));
    const theme = { ...input(term.departmentThemes[department] || ""), dataset: { lessonTermTheme: department } };
    const fields = {
      "[data-lesson-term-label]": input(term.label),
      "[data-lesson-term-note]": input(term.subtitle),
      "[data-add-lesson]": {}, "[data-remove-term]": {},
      "[data-lesson-rows]": { addEventListener() {} },
    };
    return {
      dataset: { lessonTermId: term.id },
      querySelector: (selector) => fields[selector] || null,
      querySelectorAll: (selector) => selector === "[data-lesson-row]" ? rows
        : selector === "[data-lesson-term-theme]" ? [theme] : [],
    };
  });
  const title = input();
  title.closest = () => ({});
  const save = {};
  const fields = {
    "[data-lesson-plan-title]": title,
    "[data-lesson-plan-terms]": { innerHTML: "", querySelectorAll: () => fieldsets },
    "[data-lesson-plan-save]": save,
  };
  return { save, modal: { querySelector: (selector) => fields[selector] ||= input() } };
}

// Extract actual button/link markup instead of inventing resource entry fixtures.
// The small DOM surface below is enough for the real editable-block loader,
// text/href setters and editor-state collector, including decorative children.
function editableActions(html, key) {
  const opening = [...html.matchAll(/<([a-z][\w-]*)\b[^>]*\bdata-editable-block="([^"]+)"[^>]*>/g)]
    .find((match) => match[2] === key);
  assert.ok(opening, `missing editable block ${key}`);
  const tags = new RegExp(`<(/?)${opening[1]}\\b[^>]*>`, "g");
  tags.lastIndex = opening.index + opening[0].length;
  let depth = 1;
  let closing;
  while (depth && (closing = tags.exec(html))) depth += closing[1] ? -1 : 1;
  assert.equal(depth, 0, `unclosed editable block ${key}`);
  const content = html.slice(opening.index + opening[0].length, closing.index);
  const nodes = [];
  const block = {
    dataset: { editableBlock: key },
    classList: { add() {} },
    querySelectorAll(selector) {
      const attributes = [...selector.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
      assert.ok(attributes.length, `unsupported selector: ${selector}`);
      return nodes.filter((node) => attributes.every(([, name, value]) =>
        node.hasAttribute(name) && (value === undefined || node.getAttribute(name) === value)));
    },
  };
  for (const [, tag, attributes, inner] of content.matchAll(/<(a|button)\b([^>]*\bdata-block-field="[^"]+"[^>]*)>([\s\S]*?)<\/\1>/g)) {
    const attrs = new Map([...attributes.matchAll(/([^\s=]+)(?:="([^"]*)")?/g)]
      .map(([, name, value]) => [name, value ?? ""]));
    const children = [...inner.matchAll(/<span\b[^>]*>[\s\S]*?<\/span>/g)]
      .map(([markup]) => ({ nodeType: 1, textContent: markup.replace(/<[^>]*>/g, "") }));
    const textNode = { nodeType: 3, textContent: inner.replace(/<span\b[^>]*>[\s\S]*?<\/span>/g, "") };
    const node = {
      tagName: tag.toUpperCase(),
      dataset: Object.fromEntries([...attrs].filter(([name]) => name.startsWith("data-"))
        .map(([name, value]) => [name.slice(5).replace(/-([a-z])/g, (_, letter) => letter.toUpperCase()), value])),
      children,
      childNodes: [textNode, ...children],
      get textContent() { return this.childNodes.map((child) => child.textContent).join(""); },
      set textContent(value) { this.children = []; this.childNodes = [{ nodeType: 3, textContent: value }]; },
      hasAttribute: (name) => attrs.has(name),
      getAttribute: (name) => attrs.get(name) ?? null,
      setAttribute: (name, value) => attrs.set(name, String(value)),
      removeAttribute: (name) => attrs.delete(name),
      closest: () => block,
    };
    nodes.push(node);
  }
  assert.equal(nodes.length, 2, `expected both hero actions in ${key}`);
  return block;
}

function assertResourceAction(node, path, label) {
  assert.ok(node, `${label}: resource action is present`);
  if (path) {
    assert.equal(node.tagName, "A", label);
    assert.equal(node.getAttribute("href"), `https://docs.yuna.team${path}`, label);
    assert.equal(node.hasAttribute("disabled"), false, label);
    assert.equal(node.getAttribute("aria-disabled"), null, label);
  } else {
    assert.equal(node.tagName, "BUTTON", label);
    assert.equal(node.getAttribute("type"), "button", label);
    assert.equal(node.hasAttribute("disabled"), true, label);
    assert.equal(node.getAttribute("href"), null, label);
    assert.equal(node.textContent.trim(), "暂无内容", label);
  }
}

describe("department lesson plans", () => {
  it("preserves separate themes and never derives them from the shared term subtitle", () => {
    const context = frontend();
    const value = fixture();
    value.terms[0].departmentThemes = {
      开发部: "  Web 开发  ", 网络安全部: "网络攻防", 旧部门: "历史课程",
      运维部: " ", 组宣部: null, 公开课: { title: "invalid" },
    };
    delete value.terms[1].departmentThemes;
    value.terms[2].departmentThemes = ["invalid"];
    const normalized = context.normalizeLessonPlan(value);
    assert.deepEqual(plain(normalized.terms[0].departmentThemes), {
      开发部: "Web 开发", 网络安全部: "网络攻防", 旧部门: "历史课程",
    });
    assert.deepEqual(plain(normalized.terms[1].departmentThemes), {});
    assert.deepEqual(plain(normalized.terms[2].departmentThemes), {});
    assert.equal(normalized.terms[1].subtitle, "上学期说明");
  });

  it("keeps legacy IDs, dates, and session values stable while adding department themes", () => {
    const context = frontend();
    const normalized = context.normalizeLessonPlan({ terms: [{
      label: "旧课表", subtitle: "旧说明", lessons: [
        { topic: "旧课程", date: "2026/2/3", week: 4, department: " 开发部 " },
        { topic: "无效日期", date: "2026-02-29" },
      ],
    }] });
    assert.equal(normalized.terms[0].id, "legacy-term-0");
    assert.equal(normalized.terms[0].lessons[0].id, "legacy-lesson-0");
    assert.equal(normalized.terms[0].lessons[0].date, "2026-02-03");
    assert.equal(normalized.terms[0].lessons[0].session, "4");
    assert.equal(normalized.terms[0].lessons[0].department, "开发部");
    assert.equal(normalized.terms[0].lessons[1].date, "");
    assert.deepEqual(plain(normalized.terms[0].departmentThemes), {});
    normalized.terms[0].lessons.reverse();
    assert.equal(context.normalizeLessonPlan(normalized).terms[0].lessons[1].id, "legacy-lesson-0");
  });

  it("scopes courses by exact department while retaining empty semesters and the full overview", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    full.terms[0].lessons.push(course("similar-name", "开发部联合课"));
    const before = plain(full);
    const scoped = context.lessonPlanForDepartment(full, "开发部");
    assert.deepEqual(plain(scoped.terms.map((term) => term.id)), ["autumn", "spring", "future"]);
    assert.deepEqual(lessonIds(scoped.terms[0]), ["dev-1", "dev-2"]);
    assert.deepEqual(lessonIds(scoped.terms[2]), []);
    assert.equal(scoped.terms[2].departmentThemes.开发部, "工程实践");
    assert.deepEqual(plain(context.lessonPlanForDepartment(full, "")), before);
    assert.deepEqual(plain(full), before);
  });

  it("merges by term ID without changing another department or shared term metadata", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    const edited = plain(context.lessonPlanForDepartment(full, "开发部"));
    const autumn = termById(edited, "autumn");
    edited.title = "不应覆盖协会标题";
    autumn.label = "部门误改名称";
    autumn.subtitle = "部门误改说明";
    autumn.order = 999;
    autumn.departmentThemes.开发部 = "全栈开发";
    autumn.departmentThemes.网络安全部 = "旧的安全主题";
    autumn.lessons = [course("dev-1", "开发部", { topic: "更新后的课程" }), course("dev-new", "开发部")];
    // The full record may have received changes from another department since
    // the editor opened. Those fresh values must survive the scoped save.
    full.terms[0].departmentThemes.网络安全部 = "安全部最新主题";
    full.terms[0].lessons.find((lesson) => lesson.id === "security-1").location = "最新教室";
    const original = plain(full);
    edited.terms.reverse();
    const merged = context.mergeDepartmentLessonPlan(full, edited, "开发部");
    const actual = termById(merged, "autumn");
    assert.equal(merged.title, full.title);
    assert.equal(actual.label, "2026 秋季");
    assert.equal(actual.subtitle, "全协会学期说明");
    assert.equal(actual.order, 20);
    assert.equal(actual.departmentThemes.开发部, "全栈开发");
    assert.equal(actual.departmentThemes.网络安全部, "安全部最新主题");
    assert.equal(actual.departmentThemes.运维部, "Linux 运维");
    assert.deepEqual(lessonIds(actual), ["dev-1", "dev-new", "security-1", "unassigned-1", "unknown-1"]);
    assert.equal(actual.lessons.find((lesson) => lesson.id === "dev-1").topic, "更新后的课程");
    assert.deepEqual(plain(actual.lessons.filter((lesson) => lesson.department !== "开发部")),
      original.terms[0].lessons.filter((lesson) => lesson.department !== "开发部"));
    assert.deepEqual(plain(full), original);
  });

  it("removing a semester from one department clears only that department's theme and courses", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    const edited = plain(context.lessonPlanForDepartment(full, "开发部"));
    edited.terms = edited.terms.filter((term) => term.id !== "spring");
    const merged = context.mergeDepartmentLessonPlan(full, edited, "开发部");
    const retained = termById(merged, "spring");
    assert.ok(retained, "shared semesters remain available to other departments");
    assert.equal(retained.departmentThemes.开发部, undefined);
    assert.equal(retained.departmentThemes.网络安全部, "安全入门");
    assert.deepEqual(lessonIds(retained), ["old-security"]);
    assert.equal(retained.label, "2026 春季");
  });

  it("allows a department theme to be cleared without clearing another department's theme", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    const edited = plain(context.lessonPlanForDepartment(full, "开发部"));
    delete edited.terms[0].departmentThemes.开发部;
    const merged = context.mergeDepartmentLessonPlan(full, edited, "开发部");
    const autumn = termById(merged, "autumn");
    assert.equal(autumn.departmentThemes.开发部, undefined);
    assert.equal(autumn.departmentThemes.网络安全部, "网络攻防");
    assert.deepEqual(lessonIds(autumn), lessonIds(full.terms[0]));
  });

  it("adds a new semester with only the current department's data", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    const edited = plain(context.lessonPlanForDepartment(full, "开发部"));
    edited.terms.unshift({
      id: "new-term", label: "2027 秋季", subtitle: "新学期", order: 40,
      departmentThemes: { 开发部: "新的开发主题", 网络安全部: "不应写入" },
      lessons: [course("new-dev", "开发部"), course("foreign-course", "网络安全部")],
    });
    const merged = context.mergeDepartmentLessonPlan(full, edited, "开发部");
    assert.equal(merged.terms.length, 4);
    const added = termById(merged, "new-term");
    assert.deepEqual(plain(added.departmentThemes), { 开发部: "新的开发主题" });
    assert.deepEqual(lessonIds(added), ["new-dev"]);
    const normalized = context.normalizeLessonPlan(merged);
    assert.equal(termById(normalized, "new-term").lessons[0].id, "new-dev");
  });

  it("the editor saves through a fresh full plan, retaining another department's latest changes", async () => {
    const context = frontend("开发部");
    const initial = context.normalizeLessonPlan(fixture());
    const scoped = plain(context.lessonPlanForDepartment(initial, "开发部"));
    scoped.terms[0].departmentThemes.开发部 = "编辑后的开发主题";
    scoped.terms[0].lessons[0].topic = "编辑后的开发课程";
    const fresh = plain(initial);
    fresh.terms[0].departmentThemes.网络安全部 = "刚刚保存的安全主题";
    fresh.terms[0].lessons.find((lesson) => lesson.id === "security-1").location = "刚刚更新的安全教室";
    const { modal, save } = editorForm(scoped.terms, "开发部");
    context.ensureLessonPlanEditorModal = () => modal;
    context.setupModalDismiss = () => () => {};
    context.document.body.classList = { add() {}, remove() {} };
    let saved;
    let loads = 0;
    context.loadLessonPlan = async () => { loads += 1; return saved || fresh; };
    context.saveSiteJsonRecord = async (key, title, value) => {
      assert.equal(key, "lesson-plan");
      assert.equal(title, initial.title);
      saved = plain(value);
    };
    let rendered;
    context.openLessonPlanEditor(initial, (value) => { rendered = value; });
    await save.onclick();
    assert.ok(saved, "the save callback submitted the edited plan");
    assert.equal(loads, 2, "the record is loaded before merging and again after saving");
    assert.equal(termById(saved, "autumn").departmentThemes.开发部, "编辑后的开发主题");
    assert.equal(termById(saved, "autumn").lessons.find((lesson) => lesson.id === "dev-1").topic, "编辑后的开发课程");
    assert.equal(termById(saved, "autumn").departmentThemes.网络安全部, "刚刚保存的安全主题");
    for (const term of fresh.terms) {
      const actual = termById(saved, term.id);
      assert.deepEqual(actual.lessons.filter((lesson) => lesson.department !== "开发部"),
        term.lessons.filter((lesson) => lesson.department !== "开发部"));
      assert.equal(actual.label, term.label);
      assert.equal(actual.subtitle, term.subtitle);
    }
    assert.equal(rendered, saved);
  });

  it("the department editor exposes only its own theme and locks shared fields and the department selector", () => {
    const context = frontend("开发部");
    const scoped = context.lessonPlanForDepartment(context.normalizeLessonPlan(fixture()), "开发部");
    const html = context.lessonEditorTermHtml(scoped.terms[0], "开发部", true);
    assert.match(html, /data-lesson-term-theme="开发部"/);
    assert.doesNotMatch(html, /data-lesson-term-theme="网络安全部"/);
    assert.doesNotMatch(html, /security-1 课程/);
    assert.match(html, /data-lesson-term-label[^>]* readonly/);
    assert.match(html, /data-lesson-term-note[^>]* readonly/);
    const departmentSelectors = [...html.matchAll(/<select[^>]*data-lesson-department[^>]*>/g)];
    assert.equal(departmentSelectors.length, 2);
    assert.ok(departmentSelectors.every(([tag]) => tag.includes(" disabled")));
    assert.match(html, /<option value="开发部" selected>/);
    const overview = context.lessonEditorTermHtml(context.normalizeLessonPlan(fixture()).terms[0]);
    assert.match(overview, /data-lesson-term-theme="网络安全部"/);
    assert.match(overview, /<option value="旧部门" selected>/);
    assert.match(overview, /<option value="" selected>未分配部门<\/option>/);
  });

  it("renders a department's semester theme even before any courses are scheduled", () => {
    const html = paint(frontend("开发部"), { terms: [{
      id: "theme-only", label: "2027 春季", departmentThemes: { 开发部: "浏览器与工程实践" }, lessons: [],
    }] });
    assert.match(html, /浏览器与工程实践/);
    assert.match(html, /data-lesson-term-panel="theme-only"/);
    assert.match(html, /开发部本学期还没有安排课次/);
    assert.doesNotMatch(html, /data-editable-block="lesson-plan-empty"/);
  });

  it("shows a pending theme instead of using another department's theme or the shared subtitle", () => {
    const html = paint(frontend("组宣部"), { terms: [{
      id: "pending-theme", label: "2027 春季", subtitle: "共享说明不是主题",
      departmentThemes: { 开发部: "只属于开发部的主题" }, lessons: [],
    }] });
    assert.match(html, /本学期授课主题待公布/);
    assert.doesNotMatch(html, /<h3>共享说明不是主题<\/h3>/);
    assert.doesNotMatch(html, /只属于开发部的主题/);
  });

  it("keeps public courses and subscriptions while omitting public semester themes from pages and editors", () => {
    const context = frontend("公开课");
    const departmentThemes = {
      开发部: "Web 开发实践", 网络安全部: "网络攻防训练", 运维部: "Linux 服务维护", 组宣部: "视觉与传播",
      公开课: "旧公开课学期主题不应显示",
    };
    const value = { terms: [{
      id: "open-term", label: "2026 秋季", departmentThemes,
      lessons: [course("open-1", "公开课", {
        topic: "开源协作公开课", date: "2026-10-10", startTime: "19:00", endTime: "20:30",
      })],
    }] };
    const html = paint(context, value);
    assert.doesNotMatch(html, /旧公开课学期主题不应显示|学期授课主题|主题待公布/);
    assert.doesNotMatch(html, /class="(?:[^"]*\s)?lesson-term-theme(?:\s[^"]*)?"/);
    assert.match(html, /开源协作公开课/);
    assert.match(html, /19:00–20:30（北京时间）/);
    const subscriptions = calendarUrls(html);
    assert.equal(subscriptions.length, 4);
    assert.ok(subscriptions.every((url) => url.searchParams.get("department") === "公开课"
      && url.searchParams.get("term") === "open-term"));

    const overview = paint(frontend(), value);
    assert.doesNotMatch(overview, /旧公开课学期主题不应显示/);
    for (const [department, theme] of Object.entries(departmentThemes)) {
      if (department !== "公开课") assert.ok(overview.includes(theme), `${department} retains its own theme`);
    }
    const publicCard = overview.match(/<a\b[^>]*href="\/lesson-plan-public\.html\?term=[^"]*"[^>]*>[\s\S]*?<\/a>/)?.[0];
    assert.ok(publicCard, "the public course entry remains in the overview");
    assert.doesNotMatch(publicCard, /学期授课主题|主题待公布/);

    const term = context.normalizeLessonPlan(value).terms[0];
    const editor = context.lessonEditorTermHtml(term, "公开课", true);
    assert.doesNotMatch(editor, /data-lesson-term-theme|学期授课主题|旧公开课学期主题不应显示/);
    assert.match(editor, /data-lesson-topic value="开源协作公开课"/);
    assert.match(editor, /data-lesson-start-time[^>]*value="19:00"/);
    const overviewEditor = context.lessonEditorTermHtml(term);
    assert.doesNotMatch(overviewEditor, /data-lesson-term-theme="公开课"|旧公开课学期主题不应显示/);
    for (const department of ["开发部", "网络安全部", "运维部", "组宣部"]) {
      assert.ok(overviewEditor.includes(`data-lesson-term-theme="${department}"`));
    }
  });

  it("keeps unknown and unassigned courses visible in the overview but off department pages", () => {
    const value = fixture();
    const departmentHtml = paint(frontend("开发部"), value);
    assert.match(departmentHtml, /dev-1 课程/);
    assert.doesNotMatch(departmentHtml, /security-1 课程|unknown-1 课程|unassigned-1 课程/);
    const overviewHtml = paint(frontend(), value);
    for (const id of ["dev-1", "security-1", "unknown-1", "unassigned-1"]) {
      assert.ok(overviewHtml.includes(`${id} 课程`), `${id} remains visible in the overview`);
    }
  });

  it("shows each semester's themes once in its own department directory and preserves the semester in links", () => {
    const html = paint(frontend(), fixture());
    const panels = renderedPanels(html);
    assert.equal(panels.length, 3);
    for (const panel of panels) {
      const term = termById(fixture(), panel.id);
      for (const other of fixture().terms) {
        for (const theme of Object.values(other.departmentThemes)) {
          assert.equal(panel.html.split(theme).length - 1, other.id === term.id ? 1 : 0,
            `${theme} belongs only to ${other.id} and is not repeated below its directory`);
        }
      }
      const links = [...panel.html.matchAll(/href="([^"#]+)"/g)]
        .map((match) => new URL(match[1].replaceAll("&amp;", "&"), "https://yuna.team"))
        .filter((url) => /^\/lesson-plan-(dev|security|ops|publicity|public)\.html$/.test(url.pathname));
      assert.equal(links.length, 5, "the four departments and public lessons all have an entry");
      assert.ok(links.every((url) => url.searchParams.get("term") === term.id));
    }
  });

  it("opens the requested historical semester and falls back to the latest for empty or unknown IDs", () => {
    for (const [search, expected] of [
      ["?term=spring", "spring"], ["?term=missing", "future"], ["?term=", "future"], ["", "future"],
    ]) {
      const html = paint(frontend("开发部", search), fixture());
      const panels = renderedPanels(html);
      assert.deepEqual(panels.filter((panel) => !panel.hidden).map((panel) => panel.id), [expected]);
      const pressed = [...html.matchAll(/<button\b[^>]*data-lesson-term-button="([^"]+)"[^>]*aria-pressed="true"[^>]*>/g)];
      assert.deepEqual(pressed.map((match) => decodeURIComponent(match[1])), [expected]);
    }
  });

  it("switches the visible semester and URL together while preserving other query parameters and the hash", () => {
    const context = frontend("开发部", "?source=mail&term=autumn#course-list");
    const ids = ["autumn", "spring & 夏季"];
    const buttons = ids.map((id, index) => {
      const classes = new Set(index === 0 ? ["is-active"] : []);
      const attributes = new Map([["aria-pressed", index === 0 ? "true" : "false"]]);
      return {
        dataset: { lessonTermButton: encodeURIComponent(id) }, classes, attributes,
        classList: { toggle(name, active) { if (active) classes.add(name); else classes.delete(name); } },
        setAttribute(name, value) { attributes.set(name, value); },
        addEventListener(type, callback) { assert.equal(type, "click"); this.click = callback; },
      };
    });
    const panels = ids.map((id, index) => ({ dataset: { lessonTermPanel: id }, hidden: index !== 0 }));
    context.bindLessonPlanFilters({
      querySelectorAll: (selector) => selector === "[data-lesson-term-button]" ? buttons : panels,
    });
    buttons[1].click();
    assert.deepEqual(panels.map((panel) => panel.hidden), [true, false]);
    assert.deepEqual(buttons.map((button) => button.attributes.get("aria-pressed")), ["false", "true"]);
    assert.deepEqual(buttons.map((button) => button.classes.has("is-active")), [false, true]);
    assert.equal(context.window.location.searchParams.get("term"), ids[1]);
    assert.equal(context.window.location.searchParams.get("source"), "mail");
    assert.equal(context.window.location.hash, "#course-list");
    assert.equal(context.window.history.replacements.length, 1);
    buttons[0].click();
    assert.deepEqual(panels.map((panel) => panel.hidden), [false, true]);
    assert.equal(context.window.location.searchParams.get("term"), "autumn");
  });

  it("keeps each highlighted course inside its own semester panel", () => {
    const context = frontend("开发部");
    context.lessonToday = () => "2026-10-04";
    const value = fixture();
    value.terms[0].lessons = [course("autumn-next", "开发部", { date: "2026-10-10" })];
    value.terms[1].lessons = [course("spring-latest", "开发部", { date: "2026-04-10", status: "completed" })];
    const html = paint(context, value);
    const panels = renderedPanels(html);
    const highlightedCourse = /<article\b[^>]*class="(?:[^"]*\s)?lesson-highlight(?:\s[^"]*)?"[^>]*>/;
    assert.doesNotMatch(html.slice(0, html.indexOf(panels[0].html)), highlightedCourse);
    for (const [id, own, other] of [
      ["autumn", "autumn-next", "spring-latest"], ["spring", "spring-latest", "autumn-next"],
    ]) {
      const panel = panels.find((item) => item.id === id);
      assert.match(panel.html, highlightedCourse);
      assert.ok(panel.html.includes(`${own} 课程`));
      assert.ok(!panel.html.includes(`${other} 课程`));
    }
    assert.doesNotMatch(panels.find((panel) => panel.id === "future").html, highlightedCourse);
  });

  it("highlights only planned upcoming courses and excludes cancelled courses from the latest fallback", () => {
    const context = frontend();
    context.lessonToday = () => "2026-10-04";
    const term = { label: "本学期", lessons: [
      course("already-completed", "开发部", { date: "2026-10-04", status: "completed" }),
      course("cancelled-next", "开发部", { date: "2026-10-05", status: "cancelled" }),
      course("planned-later", "开发部", { date: "2026-10-06", startTime: "20:00" }),
      course("planned-next", "开发部", { date: "2026-10-06", startTime: "19:00" }),
      course("cancelled-latest", "开发部", { date: "2026-10-03", status: "cancelled" }),
      course("completed-latest", "开发部", { date: "2026-10-02", status: "completed" }),
    ] };
    const upcoming = context.highlightLesson({ terms: [term] });
    assert.equal(upcoming.lesson.id, "planned-next");
    assert.equal(upcoming.upcoming, true);
    term.lessons = term.lessons.filter((lesson) => lesson.status !== "planned");
    const today = context.highlightLesson({ terms: [term] });
    assert.equal(today.lesson.id, "already-completed");
    assert.equal(today.upcoming, false, "today's completed course is recent, not upcoming");
    term.lessons = term.lessons.filter((lesson) => lesson.id !== "already-completed");
    const latest = context.highlightLesson({ terms: [term] });
    assert.equal(latest.lesson.id, "completed-latest");
    assert.equal(latest.upcoming, false);
    term.lessons = term.lessons.filter((lesson) => lesson.id !== "completed-latest");
    assert.equal(context.highlightLesson({ terms: [term] }), null);
  });

  it("marks only one next course when departments share a topic and date", () => {
    const context = frontend();
    context.lessonToday = () => "2026-10-04";
    const html = paint(context, { terms: [{
      id: "shared-date", label: "本学期", lessons: [
        course("dev-intro", "开发部", { topic: "入门介绍", date: "2026-10-10", startTime: "19:00", endTime: "20:00" }),
        course("security-intro", "网络安全部", { topic: "入门介绍", date: "2026-10-10", startTime: "20:00", endTime: "21:00" }),
      ],
    }] });
    const next = [...html.matchAll(/<li\b[^>]*class="[^"]*\bis-next\b[^"]*"[^>]*>/g)];
    assert.equal(next.length, 1);
    assert.match(next[0][0], /data-lesson-department="开发部"/);
  });

  it("puts the same exact department in every subscription, download, and copy URL", () => {
    const context = frontend();
    const full = context.normalizeLessonPlan(fixture());
    full.terms[0].id = "2026 秋季 & 学期";
    const department = "网络安全部";
    const scoped = context.lessonPlanForDepartment(full, department);
    const html = context.renderLessonSubscription(scoped.terms[0], department);
    assert.match(html, /<details\b[^>]*class="(?:[^"]*\s)?lesson-subscription(?:\s[^"]*)?"/);
    assert.match(html, /<summary\b/);
    const urls = calendarUrls(html);
    assert.equal(urls.length, 4);
    assert.ok(urls.some((url) => url.protocol === "webcal:"));
    for (const url of urls) {
      assert.equal(url.searchParams.get("term"), "2026 秋季 & 学期");
      assert.equal(url.searchParams.get("department"), department);
    }
    assert.match(html, /订阅包含本学期网络安全部的课程/);
    const overviewUrls = calendarUrls(context.renderLessonSubscription(full.terms[0]));
    assert.ok(overviewUrls.length);
    assert.ok(overviewUrls.every((url) => !url.searchParams.has("department")));
  });
});

describe("teaching resource entries", () => {
  const directions = [
    { slug: "", department: "", path: "/lessons" },
    { slug: "public", department: "公开课", path: "/lessons/public" },
    { slug: "dev", department: "开发部", path: "/lessons/dev" },
    { slug: "security", department: "网络安全部", path: "/lessons/security" },
    { slug: "ops", department: "运维部", path: "/lessons/ops" },
    { slug: "publicity", department: "组宣部", path: "/lessons/publicity" },
  ];
  const entries = [
    { file: "index.html", key: "home-hero-copy", field: "secondaryAction", path: "/lessons" },
    ...directions.map(({ slug, path }) => ({
      file: `lesson-plan${slug ? `-${slug}` : ""}.html`,
      key: `lesson-plan-${slug ? `${slug}-` : ""}hero`, field: "primaryAction", path,
    })),
  ];
  const action = (block, field) => block.querySelectorAll(`[data-block-field="${field}"]`)[0];

  it("routes homepage and lesson-page resources while keeping ordinary knowledge navigation", async () => {
    for (const entry of entries) {
      const html = await readFile(new URL(`../public/${entry.file}`, import.meta.url), "utf8");
      assertResourceAction(action(editableActions(html, entry.key), entry.field), entry.path, entry.file);
      const navigation = [...html.matchAll(/<a\b([^>]*)>\s*知识库\s*<\/a>/g)];
      assert.ok(navigation.length, `${entry.file}: keeps knowledge navigation`);
      assert.ok(navigation.every(([, attributes]) => /\bhref="https:\/\/docs\.yuna\.team\/"/.test(attributes)),
        `${entry.file}: ordinary knowledge navigation still opens the knowledge homepage`);
      if (entry.file === "index.html") {
        const statistic = html.slice(html.indexOf('data-editable-block="home-stat-knowledge"'));
        const link = statistic.match(/<a\b[^>]*href="([^"]+)"[^>]*>/);
        assert.equal(link?.[1], "https://docs.yuna.team/lessons", "the homepage resource statistic opens the hub");
      }
    }
  });

  it("keeps historical public resources clickable with an empty schedule and disables empty departments", () => {
    for (const { slug, department, path } of directions) {
      const context = frontend(department);
      let editableRenders = 0;
      context.window.blog.renderEditableBlocks = () => { editableRenders += 1; };
      const html = paint(context, { terms: [] });
      const key = `lesson-plan-${slug ? `${slug}-` : ""}empty`;
      const block = editableActions(html, key);
      assertResourceAction(action(block, "primaryAction"), path, key);
      assert.equal(editableRenders, 1, `${key}: inserted copy loads its editable record`);
      assert.equal(action(block, "secondaryAction").getAttribute("href"), "/departments.html");
    }
  });

  it("ignores stale stored resource links during async loading and excludes locked fields from the editor", async () => {
    const blocks = [];
    for (const entry of entries) {
      const html = await readFile(new URL(`../public/${entry.file}`, import.meta.url), "utf8");
      blocks.push({ ...entry, block: editableActions(html, entry.key) });
    }
    for (const { slug, department, path } of directions) {
      const key = `lesson-plan-${slug ? `${slug}-` : ""}empty`;
      blocks.push({ key, field: "primaryAction", path, block: editableActions(paint(frontend(department), { terms: [] }), key) });
    }
    for (const { key, field, path, block } of blocks) {
      const context = frontend();
      context.Node = { TEXT_NODE: 3 };
      context.location = context.window.location;
      context.safeLinkUrl = (value) => value;
      vm.runInContext(editableSource, context);
      const otherField = field === "primaryAction" ? "secondaryAction" : "primaryAction";
      const resource = action(block, field);
      const ordinary = action(block, otherField);
      const decoration = ordinary.children[0];
      let release;
      context.fetchSiteRecord = (requestedKey) => {
        assert.equal(requestedKey, key);
        return new Promise((resolve) => { release = resolve; });
      };
      const loading = context.loadEditableBlockRecord(block);
      assert.equal(block.dataset.editableLoaded, undefined, `${key}: record is still pending`);
      assertResourceAction(resource, path, key);
      release({ record: { kind: "json", content: JSON.stringify({
        fields: { [field]: "旧资料按钮", [otherField]: "更新后的普通按钮" },
        hrefs: { [field]: "https://docs.yuna.team/lessons#public", [otherField]: "/team.html" },
      }) } });
      await loading;
      assert.equal(block.dataset.editableLoaded, "1", `${key}: completed the async load`);
      assertResourceAction(resource, path, `${key}: after stored overrides`);
      assert.equal(ordinary.textContent.trim(), "更新后的普通按钮", `${key}: ordinary text remains editable`);
      assert.equal(ordinary.getAttribute("href"), "/team.html", `${key}: ordinary href remains editable`);
      if (decoration) assert.equal(ordinary.children[0], decoration, `${key}: retains the decorative arrow`);
      const collected = context.collectEditableBlockState(block);
      const resourceMeta = collected.fieldMeta.find((meta) => meta.name === field);
      if (path) {
        assert.equal(resource.textContent.trim(), "旧资料按钮", `${key}: available resource text remains editable`);
        assert.equal(resourceMeta?.href, null, `${key}: fixed destination has no editable href`);
      } else {
        assert.equal(resourceMeta, undefined, `${key}: unavailable action has no editor field`);
        assert.equal(Object.hasOwn(collected.fields, field), false, `${key}: excludes the fixed label from saves`);
      }
      assert.equal(collected.fieldMeta.find((meta) => meta.name === otherField)?.href, "/team.html");
      context.applyEditableBlockState(block, {
        fields: { [field]: "后续编辑值" }, hrefs: { [field]: "https://docs.yuna.team/" },
      });
      assertResourceAction(resource, path, `${key}: after another edit`);
    }
  });

  it("switches every resource action from the knowledge-base manifest and keeps links when it is unavailable", () => {
    const manifest = {
      hub: "https://docs.yuna.team/lessons",
      departments: ["dev", "security", "ops", "publicity", "public"].map((id) => ({
        id, url: `https://docs.yuna.team/lessons/${id}`, count: id === "ops" ? 2 : 0,
      })),
    };
    for (const { slug, department, path } of directions) {
      const key = `lesson-plan-${slug ? `${slug}-` : ""}empty`;
      const context = frontend(department);
      assertResourceAction(action(editableActions(paint(context, { terms: [] }), key), "primaryAction"), path, `${key}: before manifest`);
      vm.runInContext(`lessonResources = ${JSON.stringify(manifest)}`, context);
      const expected = slug === "" || slug === "ops" ? path : null;
      const block = editableActions(paint(context, { terms: [] }), key);
      assertResourceAction(action(block, "primaryAction"), expected, `${key}: after manifest`);
    }
    const hub = frontend("");
    vm.runInContext(`lessonResources = ${JSON.stringify(manifest)}`, hub);
    assert.match(hub.lessonResourceActionHtml("", "授课资料"), /title="知识库已收录 2 篇讲义"/);
    assert.match(hub.lessonResourceActionHtml("ops", "运维资料"), />运维资料<span class="arrow"/);
  });

  it("renders specific course notes and attachment links directly without routing through the resource hub", () => {
    const notes = "https://docs.yuna.team/tech-Uri%27sFJ";
    const slides = "https://www.yuna.team/media/lesson-slides.pdf";
    const html = paint(frontend("公开课"), { terms: [{
      id: "archive", label: "往期课程", lessons: [course("public-notes", "公开课", {
        links: [{ label: "课程讲义", url: notes }, { label: "课件附件", url: slides }],
      })],
    }] });
    const urls = [...html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    assert.ok(urls.includes(notes), "the original public lecture URL stays available");
    assert.ok(urls.includes(slides), "the direct attachment URL stays available");
  });
});
