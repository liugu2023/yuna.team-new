// 授课计划页。依赖 core.js。

// ===== 授课计划 =====
// 一条 site_records 记录（key: lesson-plan, kind: json）承载整页数据，前台直接渲染成课表。
// 拆成两次赋值：先给 bindLessonPlanFilters 用，最后统一挂到 window.blog 上。
const LESSON_PLAN_KEY = "lesson-plan";

const DEFAULT_LESSON_PLAN_TITLE = "授课计划";

const LESSON_STATUS_LABELS = {
  planned: "待授课",
  completed: "已完成",
  cancelled: "已取消",
};

// 协会四个部门加公开课，顺序与部门一览页一致。
const LESSON_DEPARTMENTS = ["开发部", "网络安全部", "运维部", "组宣部", "公开课"];
const LESSON_THEME_DEPARTMENTS = LESSON_DEPARTMENTS.filter((department) => department !== "公开课");
const LESSON_DEPARTMENT_PAGES = ["dev", "security", "ops", "publicity", "public"];

// ===== 授课资料按钮 =====
// 讲义只维护在知识库：它构建时把五个分类页的清单汇总成 lessons-manifest.json，
// 官网经同源接口 /api/lesson-resources 读取。按钮默认是指向知识库分类页的链接
// （分类页始终存在，拿不到清单也不会是死链）；清单显示该部门 0 篇讲义时换成禁用的「暂无内容」。
const KNOWLEDGE_BASE_URL = "https://docs.yuna.team";
let lessonResources = null;

function lessonResourceInfo(page) {
  const fallback = { url: `${KNOWLEDGE_BASE_URL}/lessons${page ? `/${page}` : ""}`, count: null };
  if (!lessonResources) return fallback;
  if (!page) {
    const count = lessonResources.departments.reduce((sum, entry) => sum + entry.count, 0);
    return { url: lessonResources.hub || fallback.url, count };
  }
  const entry = lessonResources.departments.find((item) => item.id === page);
  return entry ? { url: entry.url, count: entry.count } : fallback;
}

function lessonResourceActionHtml(page = "", label = "授课资料") {
  const department = page ? LESSON_DEPARTMENTS[LESSON_DEPARTMENT_PAGES.indexOf(page)] : "";
  const { url, count } = lessonResourceInfo(page);
  if (page && count === 0) {
    return `<button type="button" class="btn primary" disabled data-lesson-resource="${escapeHtml(page)}" data-block-field="primaryAction" data-block-href="fixed" data-block-fixed data-block-label="主按钮" aria-label="${escapeHtml(department)}授课资料：暂无内容">暂无内容</button>`;
  }
  const title = count ? ` title="知识库已收录 ${count} 篇讲义"` : "";
  return `<a class="btn primary" href="${escapeHtml(url)}" target="_blank" rel="noopener"${title} data-lesson-resource="${escapeHtml(page)}" data-block-field="primaryAction" data-block-href="fixed" data-block-label="主按钮">${escapeHtml(label)}<span class="arrow" aria-hidden="true"></span></a>`;
}

async function loadLessonResources() {
  try {
    const response = await fetch("/api/lesson-resources", { headers: { Accept: "application/json" } });
    if (!response.ok) return null;
    const data = await response.json();
    return Array.isArray(data?.departments) ? data : null;
  } catch {
    return null;
  }
}

// 按最新清单重绘页面上所有资料按钮；链接文字可能被可编辑块改过，沿用当前文字。
function paintLessonResources(root = document) {
  root.querySelectorAll("[data-lesson-resource]").forEach((node) => {
    const label = node.tagName === "A"
      ? [...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.textContent).join("").trim()
      : "";
    const template = document.createElement("template");
    template.innerHTML = lessonResourceActionHtml(node.dataset.lessonResource || "", label || "授课资料").trim();
    node.replaceWith(template.content.firstElementChild);
  });
}

async function syncLessonResources() {
  const resources = await loadLessonResources();
  if (!resources) return;
  lessonResources = resources;
  paintLessonResources();
}

function lessonPageDepartment() {
  return document.body.dataset.lessonDepartment || "";
}

function normalizeLessonDepartmentThemes(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value)
    .filter(([, theme]) => typeof theme === "string" && theme.trim())
    .map(([department, theme]) => [department, theme.trim()]));
}

function lessonPlanForDepartment(plan, department) {
  if (!department) return plan;
  return {
    ...plan,
    terms: plan.terms.map((term) => ({
      ...term,
      lessons: term.lessons.filter((lesson) => lesson.department === department),
    })),
  };
}

// 部门页只改本部门的主题与课次；同一学期的其它部门数据保持完整。
function mergeDepartmentLessonPlan(plan, editedPlan, department) {
  const editedById = new Map(editedPlan.terms.map((term) => [term.id, term]));
  const existingIds = new Set(plan.terms.map((term) => term.id));
  const existingTerms = sortedLessonTerms(plan).map((term) => {
    const edited = editedById.get(term.id);
    const departmentThemes = { ...term.departmentThemes };
    delete departmentThemes[department];
    const theme = edited?.departmentThemes?.[department];
    if (theme) departmentThemes[department] = theme;
    return {
      ...term,
      departmentThemes,
      lessons: [
        ...term.lessons.filter((lesson) => lesson.department !== department),
        ...(edited?.lessons || []).filter((lesson) => lesson.department === department),
      ],
    };
  });
  const addedTerms = editedPlan.terms.filter((term) => !existingIds.has(term.id));
  const newestOrder = Math.max(0, ...plan.terms.map((term) => term.order || 0));
  const newTerms = addedTerms.map((term, index) => ({
    ...term,
    order: newestOrder + addedTerms.length - index,
    departmentThemes: normalizeLessonDepartmentThemes({ [department]: term.departmentThemes?.[department] }),
    lessons: term.lessons.filter((lesson) => lesson.department === department),
  }));
  return { ...plan, terms: [...newTerms, ...existingTerms] };
}

// D1 里没有记录（或内容为空/解析失败）时使用的兜底数据：标题是文案，terms 为空则渲染兜底提示。
function defaultLessonPlan() {
  return { title: DEFAULT_LESSON_PLAN_TITLE, terms: [] };
}

function normalizeLessonLinks(value) {
  const list = Array.isArray(value) ? value : [];
  return list
    .map((link) => ({ label: String(link?.label || "").trim(), url: String(link?.url || "").trim() }))
    .filter((link) => link.url);
}

// 授课时间不是必填：还没定哪天上课的课次也能先排进计划里，date 为空即“时间待定”。
// 届次内的教学进度按“第几次课”记，不与学校教学周同步。
function normalizeLessonPlan(value) {
  const source = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  const terms = (Array.isArray(source.terms) ? source.terms : [])
    .map((term, termIndex) => {
      const rawTerm = term && typeof term === "object" ? term : {};
      const lessons = (Array.isArray(rawTerm.lessons) ? rawTerm.lessons : [])
        .map((lesson, lessonIndex) => {
          const rawLesson = lesson && typeof lesson === "object" ? lesson : {};
          const topic = String(rawLesson.topic || "").trim();
          if (!topic) return null;
          const status = LESSON_STATUS_LABELS[String(rawLesson.status || "").trim()]
            ? String(rawLesson.status).trim()
            : "planned";
          return {
            id: String(rawLesson.id || `legacy-lesson-${lessonIndex}`),
            date: lessonDateValue(rawLesson.date),
            startTime: lessonTimeValue(rawLesson.startTime),
            endTime: lessonTimeValue(rawLesson.endTime),
            timeZone: "Asia/Shanghai",
            session: String(rawLesson.session ?? rawLesson.week ?? "").trim(),
            topic,
            department: String(rawLesson.department || "").trim(),
            instructor: String(rawLesson.instructor || "").trim(),
            location: String(rawLesson.location || "").trim(),
            status,
            links: normalizeLessonLinks(rawLesson.links),
          };
        })
        .filter(Boolean);
      return {
        id: String(rawTerm.id || `legacy-term-${termIndex}`),
        label: String(rawTerm.label || "").trim(),
        subtitle: String(rawTerm.subtitle || "").trim(),
        departmentThemes: normalizeLessonDepartmentThemes(rawTerm.departmentThemes),
        order: Number.isFinite(Number(rawTerm.order)) ? Number(rawTerm.order) : 0,
        editedOrder: 0,
        lessons,
      };
    })
    .filter((term) => term.label);

  return { title: String(source.title || "").trim() || DEFAULT_LESSON_PLAN_TITLE, terms };
}

function lessonTimeValue(value) {
  const raw = String(value || "").trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw) ? raw : "";
}

function lessonTimeLabel(lesson) {
  return lessonDateValue(lesson.date) && lessonTimeValue(lesson.startTime) && lessonTimeValue(lesson.endTime) && lesson.endTime > lesson.startTime
    ? `${lesson.startTime}–${lesson.endTime}（北京时间）`
    : "具体时间待定";
}

// 只接受 YYYY-MM-DD：纯字典序即时间序，不受时区影响。
function lessonDateValue(value) {
  const raw = String(value || "").trim();
  const loose = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(raw);
  if (!loose) return "";
  const date = `${loose[1]}-${loose[2].padStart(2, "0")}-${loose[3].padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

// 排课用的是自然日，不是时刻，因此按字符串逐段比较，避免 UTC 解析把跨零点的课挪到前一天。
function lessonToday() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function lessonDateWithWeekday(date) {
  const parsed = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return date;
  const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "short" }).format(parsed);
  return `${date} ${weekday}`;
}

function lessonPlanHasContent(plan) {
  return plan.terms.length > 0;
}

function termLessonCount(term) {
  return term.lessons.length;
}

function sortedLessonTerms(plan) {
  return [...plan.terms].sort((a, b) => {
    // editedOrder 是编辑弹窗里“从上到下”的序号（最上面最新），用于抵消标签的字典序。
    if (a.editedOrder !== b.editedOrder) return (a.editedOrder ?? 0) - (b.editedOrder ?? 0);
    if (a.order !== b.order) return (b.order || 0) - (a.order || 0);
    return b.label.localeCompare(a.label, "zh-Hans-CN", { numeric: true });
  });
}

// 每届内课次按时间正序（第 1 次在最前，和 yuna lesson 命令、日历订阅的顺序一致）：
// 同一天先按开始时间、再按“第几次”排；没有日期的排在最后，保持写入顺序。
function sortedTermLessons(term) {
  return [...term.lessons].sort((a, b) => {
    if (!a.date && !b.date) return 0;
    if (!a.date) return 1;
    if (!b.date) return -1;
    return a.date.localeCompare(b.date)
      || (a.startTime || "24:00").localeCompare(b.startTime || "24:00")
      || a.session.localeCompare(b.session, "zh-Hans-CN", { numeric: true });
  });
}

async function loadLessonPlan() {
  let record;
  try {
    const data = await fetchSiteRecord(LESSON_PLAN_KEY);
    record = data.record;
  } catch (error) {
    // 记录不存在：按“还没排课”处理，页面继续显示兜底文案，不报错。
    if (isNotFoundError(error)) return defaultLessonPlan();
    throw error;
  }
  if (record?.kind !== "json") return defaultLessonPlan();

  let parsed;
  try {
    parsed = JSON.parse(record.content || "{}");
  } catch {
    // 内容损坏也走兜底：宁可显示“整理中”，也不要让整页只剩一条报错。
    return defaultLessonPlan();
  }

  const plan = normalizeLessonPlan(parsed);
  if (!lessonPlanHasContent(plan)) plan.title = String(record.title || "").trim() || plan.title;
  return plan;
}

async function renderLessonPlan() {
  const container = document.querySelector("[data-lesson-plan]");
  if (!container) return;
  // 与课表并行读取；先到先画，后到的一方会重绘资料按钮。
  syncLessonResources();

  let plan;
  try {
    plan = await loadLessonPlan();
  } catch (error) {
    container.innerHTML = `${lessonPageDepartment() ? "" : renderLessonDepartmentOverview()}<p class="empty-state">${escapeHtml(error.message)}</p>`;
    return;
  }

  paintLessonPlan(container, plan);
  await attachLessonPlanEditor(container, plan);
}

async function attachLessonPlanEditor(container, plan) {
  const slot = document.querySelector("[data-lesson-plan-admin]");
  if (!slot) return;

  let me;
  try {
    me = await currentUser();
  } catch {
    return;
  }
  if (!me.admin) {
    slot.hidden = true;
    return;
  }

  slot.hidden = false;
  const emptyHint = container.querySelector("[data-lesson-plan-empty-hint]");
  if (emptyHint) emptyHint.hidden = false;
  const department = lessonPageDepartment();
  slot.innerHTML = `<button type="button" class="btn secondary compact" data-edit-lesson-plan>编辑${escapeHtml(department)}授课计划</button>`;
  slot.querySelector("[data-edit-lesson-plan]")?.addEventListener("click", () => {
    openLessonPlanEditor(plan, (nextPlan) => {
      plan = nextPlan;
      paintLessonPlan(container, plan);
    });
  });
}

function renderLessonDepartmentOverview(term = null) {
  const codes = ["DEV", "SEC", "OPS", "COM", "OPEN"];
  return `<section class="lesson-department-overview" aria-label="部门课表目录">
    <div class="lesson-section-heading"><p class="eyebrow">Departments</p><h3>选择你的学习方向</h3></div>
    <div class="lesson-department-grid">${LESSON_DEPARTMENTS.map((department, index) => {
    const lessons = term?.lessons.filter((lesson) => lesson.department === department) || [];
    const description = department === "公开课"
      ? "面向所有同学的公开课程与分享。"
      : term?.departmentThemes?.[department] || "本学期授课主题待公布";
    const query = term ? `?term=${encodeURIComponent(term.id)}` : "";
    return `<a class="surface-card is-interactive lesson-department-card${index === 4 ? " is-public" : ""}" href="/lesson-plan-${LESSON_DEPARTMENT_PAGES[index]}.html${escapeHtml(query)}">
      <div class="lesson-department-card-top"><span class="lesson-department-index">${String(index + 1).padStart(2, "0")}</span><span class="lesson-department-code">${codes[index]}</span></div>
      <h3>${escapeHtml(department)}</h3>
      <p class="lesson-department-theme">${escapeHtml(description)}</p>
      <div class="lesson-department-card-foot"><span class="meta">${lessons.length ? `已安排 ${lessons.length} 次课` : "课次安排待更新"}</span><span class="lesson-department-go">查看课表<span class="arrow" aria-hidden="true"></span></span></div>
    </a>`;
  }).join("")}</div></section>`;
}

function renderLessonTermThemes(term, department) {
  if (department === "公开课") return "";
  const departments = department ? [department] : LESSON_THEME_DEPARTMENTS.filter((name) => term.departmentThemes?.[name]);
  return departments.map((name) => `<section class="surface-card lesson-term-theme" aria-label="${escapeHtml(name)}学期授课主题">
    <p class="eyebrow">${escapeHtml(name)} · 学期授课主题</p>
    <h3>${escapeHtml(term.departmentThemes?.[name] || "本学期授课主题待公布")}</h3>
  </section>`).join("");
}

function paintLessonPlan(container, fullPlan) {
  const department = lessonPageDepartment();
  const plan = lessonPlanForDepartment(fullPlan, department);
  paintLessonKpi(plan);
  if (!lessonPlanHasContent(plan)) {
    container.innerHTML = `${department ? "" : renderLessonDepartmentOverview()}${lessonPlanEmptyHtml(department)}`;
    // 空状态是 JS 插入的文案块（lesson-plan-empty），插入后补一次读取与编辑按钮绑定。
    window.blog.renderEditableBlocks?.();
    return;
  }

  const terms = sortedLessonTerms(plan);
  const requestedTerm = new URL(window.location.search || "", window.location.origin).searchParams.get("term");
  const activeTerm = terms.find((term) => term.id === requestedTerm) || terms[0];

  container.innerHTML = `
    <div class="lesson-plan-toolbar">
      <div class="lesson-toolbar-intro"><p class="eyebrow">Semester Index</p><h2>学期目录</h2></div>
      <div class="lesson-toolbar-group">
        <span class="lesson-toolbar-label" id="lesson-term-label">选择学期 / 届次</span>
        <div class="team-term-switcher" role="group" aria-labelledby="lesson-term-label">
          ${terms
            .map((term) => {
              const count = termLessonCount(term);
              const active = term.id === activeTerm.id;
              return `<button class="team-term-button${active ? " is-active" : ""}" type="button" data-lesson-term-button="${escapeHtml(encodeURIComponent(term.id))}" aria-pressed="${active ? "true" : "false"}">${escapeHtml(term.label)}<span>${count ? `${count.toLocaleString("zh-CN")} 次` : "暂无排课"}</span></button>`;
            })
            .join("")}
        </div>
      </div>
    </div>
    <div data-lesson-term-panels>
      ${terms
        .map((term) => {
          const active = term.id === activeTerm.id;
          const lessons = sortedTermLessons(term);
          const highlight = highlightLesson({ terms: [term] });
          const nextKey = highlight?.upcoming ? lessonKey(term.id, highlight.lesson) : "";
          return `
            <section class="lesson-term-panel" data-lesson-term-panel="${escapeHtml(term.id)}" aria-label="${escapeHtml(term.label)}" ${active ? "" : "hidden"}>
              <div class="lesson-term-head">
                <h2>${escapeHtml(term.label)}</h2>
                ${term.subtitle ? `<p class="lesson-term-note">${escapeHtml(term.subtitle)}</p>` : ""}
                ${lessons.length ? `<p class="lesson-term-stats">${lessonTermStats(lessons)}</p>` : ""}
              </div>
              ${department ? renderLessonTermThemes(term, department) : renderLessonDepartmentOverview(term)}
              ${renderLessonHighlight(highlight)}
              <div class="lesson-section-heading"><p class="eyebrow">Lesson Schedule</p><h3>${department ? "课次安排" : "本学期全部课程"}</h3></div>
              ${renderLessonSubscription(term, department)}
              ${
                lessons.length
                  ? `<ol class="lesson-list lesson-timeline">${lessons.map((lesson) => renderLessonCard(lesson, lessonKey(term.id, lesson) === nextKey)).join("")}</ol>`
                  : ""
              }
              <p class="empty-state lesson-term-empty" data-lesson-empty aria-live="polite" ${lessons.length ? "hidden" : ""}>${department ? `${escapeHtml(department)}本学期还没有安排课次。` : "本学期还没有安排课次。"}</p>
            </section>
          `;
        })
        .join("")}
    </div>
  `;

  bindLessonPlanFilters(container);
  syncLessonTermLinks(activeTerm.id);
  bindLessonSubscriptions(container);
  container.querySelectorAll(".reveal").forEach((node) => node.classList.add("visible"));
}

function renderLessonSubscription(term, department = "") {
  const url = new URL("/api/lesson-calendar.ics", window.location.origin);
  url.searchParams.set("term", term.id);
  if (department) url.searchParams.set("department", department);
  const calendarUrl = url.href;
  const webcalUrl = calendarUrl.replace(/^https?:/, "webcal:");
  const confirmedCount = term.lessons.filter((lesson) => lesson.status !== "cancelled"
    && lessonDateValue(lesson.date) && lessonTimeValue(lesson.startTime)
    && lessonTimeValue(lesson.endTime) && lesson.endTime > lesson.startTime).length;
  return `<details class="surface-card lesson-subscription">
    <summary class="lesson-subscription-toggle"><span>订阅本学期课表</span><span class="meta">${confirmedCount ? `${confirmedCount} 次课程可加入日历` : "课程时间待确认"}</span></summary>
    <div class="lesson-subscription-body">
    <p class="meta">${confirmedCount ? `本学期有 ${confirmedCount} 次课程可加入日历。` : "本学期暂没有起止时间已确认且未取消的课程。补全课程时间后会自动加入订阅。"}</p>
    <div class="lesson-subscription-actions">
      <a class="btn secondary compact" href="${escapeHtml(webcalUrl)}">在日历中订阅</a>
      <button type="button" class="btn ghost compact" data-copy-lesson-calendar="${escapeHtml(calendarUrl)}">复制订阅链接</button>
      <a class="btn ghost compact" href="${escapeHtml(calendarUrl)}" download="${escapeHtml(`lessons-${term.id}.ics`)}">下载日历文件</a>
    </div>
    <p class="meta">订阅包含本学期${department ? escapeHtml(department) : "所有部门"}的课程，仅加入日期和起止时间已确认的课次；待定课程确认时间后会自动加入。课程时间以北京时间为准，更新频率由日历应用决定。</p>
    <p class="meta">若无法直接订阅，请复制链接，在日历应用中选择「通过网址订阅」。也可下载日历文件后导入，但单次导入不会持续更新。</p>
    <label class="lesson-subscription-fallback" hidden>订阅地址（可手动复制）<input class="admin-input" type="url" readonly value="${escapeHtml(calendarUrl)}" /></label>
    <span class="meta" data-lesson-subscription-message role="status"></span>
    </div>
  </details>`;
}

function bindLessonSubscriptions(container) {
  container.querySelectorAll("[data-copy-lesson-calendar]").forEach((button) => {
    button.addEventListener("click", async () => {
      const subscription = button.closest(".lesson-subscription");
      const message = subscription.querySelector("[data-lesson-subscription-message]");
      try {
        await navigator.clipboard.writeText(button.dataset.copyLessonCalendar);
        message.textContent = "订阅链接已复制。";
      } catch {
        const fallback = subscription.querySelector(".lesson-subscription-fallback");
        fallback.hidden = false;
        const input = fallback.querySelector("input");
        input.focus();
        input.select();
        message.textContent = "请手动复制上方订阅地址。";
      }
    });
  });
}

function lessonKey(termId, lesson) {
  return `${termId}|${lesson.id}`;
}

function lessonTermStats(lessons) {
  const count = (status) => lessons.filter((lesson) => lesson.status === status).length;
  const parts = [`共 ${lessons.length} 次`];
  const completed = count("completed");
  const planned = count("planned");
  const cancelled = count("cancelled");
  if (completed) parts.push(`已完成 ${completed}`);
  if (planned) parts.push(`待授课 ${planned}`);
  if (cancelled) parts.push(`已取消 ${cancelled}`);
  return parts.map((part) => `<span>${escapeHtml(part)}</span>`).join("");
}

// 页头数据行：届次数 / 课次总数 / 已完成。数据为空时整行隐藏。
function paintLessonKpi(plan) {
  const slot = document.querySelector("[data-lesson-kpi]");
  if (!slot) return;
  const lessons = plan.terms.flatMap((term) => term.lessons);
  if (!lessons.length) {
    slot.hidden = true;
    slot.innerHTML = "";
    return;
  }
  const completed = lessons.filter((lesson) => lesson.status === "completed").length;
  const items = [
    [plan.terms.length, "个学期已收录"],
    [lessons.length, "次课程累计"],
    [completed, "次课程已完成"],
  ];
  slot.innerHTML = items
    .map(([value, label]) => `<div><strong><span data-count="${value}">${value}</span></strong><span>${escapeHtml(label)}</span></div>`)
    .join("");
  slot.hidden = false;
}

function lessonPlanEmptyHtml(department = "") {
  // 兜底文案：数据没入库时访客看到的是这段静态说明（可在页内编辑，块名 lesson-plan-empty），管理员额外看到操作指引。
  // 资料是否收录与本学期有没有排课无关：按钮状态只看知识库清单（见 lessonResourceActionHtml）。
  const page = department ? LESSON_DEPARTMENT_PAGES[LESSON_DEPARTMENTS.indexOf(department)] : "";
  const resourceAction = lessonResourceActionHtml(page, "去知识库看往期");
  return `
    <article class="lesson-plan-empty reveal visible" data-editable-block="lesson-plan-${department ? LESSON_DEPARTMENT_PAGES[LESSON_DEPARTMENTS.indexOf(department)] + "-" : ""}empty" data-editable-title="${escapeHtml(department)}授课计划：还没排课时的说明">
      <span class="lesson-plan-empty-mark" aria-hidden="true"></span>
      <h2 data-block-field="title">${department ? `${escapeHtml(department)}的学期计划正在整理。` : "还没排课。"}</h2>
      <p data-block-field="body">${department === "公开课" ? "公开课的课次安排会更新在这一页。" : department ? `${escapeHtml(department)}的学期授课主题和课次安排会更新在这一页。` : "新学期的课表定下来就会更新在这一页。"}往期授课资料收录在知识库。</p>
      <div class="hero-actions">
        ${resourceAction}
        <a class="btn secondary" href="/departments.html" data-block-field="secondaryAction" data-block-href data-block-label="次按钮">先看看各部门在做什么</a>
      </div>
      <p class="lesson-plan-empty-hint" data-lesson-plan-empty-hint hidden>这个页面还没有数据。点页头的「编辑授课计划」排第一次课。</p>
    </article>
  `;
}

function lessonStatusLabel(status) {
  return LESSON_STATUS_LABELS[status] || LESSON_STATUS_LABELS.planned;
}

// 当前学期提示：只把待授课课程标为下一次，回看时排除取消的课次。
function highlightLesson(plan) {
  const candidates = plan.terms.flatMap((term) =>
    term.lessons.map((lesson) => ({ ...lesson, termLabel: term.label })),
  );
  const today = lessonToday();
  const dated = candidates.filter((lesson) => lesson.date);
  const upcoming = dated
    .filter((lesson) => lesson.date >= today && lesson.status === "planned")
    .sort((a, b) => a.date.localeCompare(b.date) || (a.startTime || "99:99").localeCompare(b.startTime || "99:99"))[0];
  if (upcoming) return { lesson: upcoming, upcoming: true, today };
  const latest = dated.filter((lesson) => lesson.date <= today && lesson.status !== "cancelled")
    .sort((a, b) => b.date.localeCompare(a.date) || (b.startTime || "").localeCompare(a.startTime || ""))[0];
  return latest ? { lesson: latest, upcoming: false, today } : null;
}

// 两个 YYYY-MM-DD 之间相差的自然日数（按 UTC 零点算，不受本地时区影响）。
function lessonDayDiff(from, to) {
  const toUtc = (value) => {
    const [y, m, d] = value.split("-").map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((toUtc(to) - toUtc(from)) / 86400000);
}

function lessonDateParts(date) {
  if (!date) return null;
  const parsed = new Date(`${date}T00:00:00+08:00`);
  if (Number.isNaN(parsed.getTime())) return null;
  const [year, month, day] = date.split("-");
  const weekday = new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", weekday: "short" }).format(parsed);
  return { year, month, day, weekday };
}

function lessonCountdownText(highlight) {
  const diff = lessonDayDiff(highlight.today, highlight.lesson.date);
  if (diff === 0) return "就在今天";
  if (diff === 1) return "明天开讲";
  if (diff > 1) return `还有 ${diff} 天`;
  return `${-diff} 天前`;
}

function renderLessonHighlight(highlight) {
  if (!highlight) return "";
  const lesson = highlight.lesson;
  const parts = lessonDateParts(lesson.date);
  return `
    <article class="lesson-highlight surface-card${highlight.upcoming ? " is-upcoming" : ""} reveal visible" aria-label="${highlight.upcoming ? "下一次课" : "最近一次课"}">
      <div class="lesson-highlight-date">
        <span class="lesson-highlight-month">${parts ? `${escapeHtml(parts.year)} · ${Number(parts.month)} 月` : ""}</span>
        <span class="lesson-highlight-day">${parts ? escapeHtml(parts.day) : "--"}</span>
        <span class="lesson-highlight-weekday">${parts ? escapeHtml(parts.weekday) : ""}</span>
        <span class="lesson-highlight-countdown">${escapeHtml(lessonCountdownText(highlight))}</span>
      </div>
      <div class="lesson-highlight-body">
        <div class="lesson-highlight-head">
          <p class="eyebrow">${highlight.upcoming ? "下一次课 · Up Next" : "最近一次课 · Latest"}</p>
          <span class="lesson-status is-${escapeHtml(lesson.status)}">${escapeHtml(lessonStatusLabel(lesson.status))}</span>
        </div>
        <h3>${escapeHtml(lesson.topic)}</h3>
        <dl class="lesson-facts">
          ${lesson.date ? `<div class="lesson-fact"><dt>时间</dt><dd>${escapeHtml(lessonDateWithWeekday(lesson.date))} ${escapeHtml(lessonTimeLabel(lesson))}</dd></div>` : ""}
          ${lesson.session ? `<div class="lesson-fact"><dt>第几次</dt><dd>${escapeHtml(lesson.session)}</dd></div>` : ""}
          ${lesson.department ? `<div class="lesson-fact"><dt>部门</dt><dd>${escapeHtml(lesson.department)}</dd></div>` : ""}
          ${lesson.instructor ? `<div class="lesson-fact"><dt>授课人</dt><dd>${escapeHtml(lesson.instructor)}</dd></div>` : ""}
          ${lesson.location ? `<div class="lesson-fact"><dt>地点</dt><dd>${escapeHtml(lesson.location)}</dd></div>` : ""}
        </dl>
        ${renderLessonLinks(lesson.links)}
      </div>
    </article>
  `;
}

function renderLessonCard(lesson, isNext = false) {
  const topic = lesson.topic || "未命名课次";
  const parts = lessonDateParts(lesson.date);
  return `
    <li class="lesson-card is-${escapeHtml(lesson.status)}${isNext ? " is-next" : ""}" data-lesson-department="${escapeHtml(lesson.department || "")}">
      <div class="lesson-when">
        ${
          parts
            ? `<time class="lesson-date" datetime="${escapeHtml(lesson.date)}">${escapeHtml(parts.month)}.${escapeHtml(parts.day)}</time><span class="lesson-weekday">${escapeHtml(parts.weekday)} · ${escapeHtml(parts.year)}</span>`
            : `<span class="lesson-date is-tbd">待定</span><span class="lesson-weekday">时间未定</span>`
        }
      </div>
      <span class="lesson-node" aria-hidden="true"></span>
      <article class="surface-card lesson-card-body">
        <div class="lesson-card-top">
          <div class="lesson-card-tags">
            ${isNext ? '<span class="tag is-brand">下一次</span>' : ""}
            ${lesson.session ? `<span class="lesson-session">${escapeHtml(lesson.session)}</span>` : ""}
            ${lesson.department ? `<span class="tag">${escapeHtml(lesson.department)}</span>` : ""}
          </div>
          <span class="lesson-status is-${escapeHtml(lesson.status)}">${escapeHtml(lessonStatusLabel(lesson.status))}</span>
        </div>
        <h3>${lesson.status === "cancelled" ? `<s>${escapeHtml(topic)}</s>` : escapeHtml(topic)}</h3>
        <p class="lesson-card-time">${escapeHtml(lessonTimeLabel(lesson))}</p>
        ${
          lesson.instructor || lesson.location
            ? `<dl class="lesson-facts">
                ${lesson.instructor ? `<div class="lesson-fact"><dt>授课人</dt><dd>${escapeHtml(lesson.instructor)}</dd></div>` : ""}
                ${lesson.location ? `<div class="lesson-fact"><dt>地点</dt><dd>${escapeHtml(lesson.location)}</dd></div>` : ""}
              </dl>`
            : ""
        }
        ${renderLessonLinks(lesson.links)}
      </article>
    </li>
  `;
}

function renderLessonLinks(links) {
  const items = (Array.isArray(links) ? links : [])
    .map((link) => {
      const href = safeContactLinkUrl(link);
      if (!href) return "";
      const external = /^https?:/i.test(href);
      return `<a href="${escapeHtml(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ""}><span class="lesson-link-label">${escapeHtml(link.label || href)}</span><span class="arrow" aria-hidden="true"></span></a>`;
    })
    .filter(Boolean);
  return items.length ? `<div class="lesson-resources" role="group" aria-label="授课资料">
    <p class="lesson-resources-title" aria-hidden="true">授课资料</p>
    <div class="lesson-links">${items.join("")}</div>
  </div>` : "";
}

function syncLessonTermLinks(termId) {
  document.querySelectorAll(".lesson-department-nav a").forEach((link) => {
    const url = new URL(link.href, window.location.origin);
    url.searchParams.set("term", termId);
    link.href = `${url.pathname}${url.search}${url.hash}`;
  });
}

function bindLessonPlanFilters(container) {
  const buttons = Array.from(container.querySelectorAll("[data-lesson-term-button]"));
  const panels = Array.from(container.querySelectorAll("[data-lesson-term-panel]"));
  buttons.forEach((button) => button.addEventListener("click", () => {
    const termId = decodeURIComponent(button.dataset.lessonTermButton);
    buttons.forEach((item) => {
      const active = item === button;
      item.classList.toggle("is-active", active);
      item.setAttribute("aria-pressed", active ? "true" : "false");
    });
    panels.forEach((panel) => {
      panel.hidden = panel.dataset.lessonTermPanel !== termId;
    });
    syncLessonTermLinks(termId);
    const url = new URL(window.location.href || window.location.origin);
    url.searchParams.set("term", termId);
    window.history?.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }));
}

// ===== 授课计划：admin 内联编辑 =====
// 结构与“编辑文案”弹窗保持一致，只是字段改成课次行，整份 JSON 一次保存。
function ensureLessonPlanEditorModal() {
  let modal = document.querySelector("[data-lesson-plan-editor]");
  if (modal) return modal;

  modal = document.createElement("div");
  modal.className = "modal-overlay";
  modal.dataset.lessonPlanEditor = "";
  modal.hidden = true;
  modal.innerHTML = `
    <div class="modal" role="dialog" aria-modal="true" aria-label="授课计划编辑器">
      <div class="modal-head">
        <div>
          <h2 data-lesson-editor-heading>编辑授课计划</h2>
          <p class="meta">日期和起止时间全部确定后，课程才会加入日历订阅。所有时间均为北京时间。</p>
          <p class="meta" data-lesson-editor-scope></p>
        </div>
        <button type="button" class="icon-button is-close" data-lesson-plan-close aria-label="关闭编辑器">×</button>
      </div>
      <div class="modal-body">
        <section class="editor-shell admin-form lesson-plan-editor">
          <label>
            页面标题
            <input class="admin-input" data-lesson-plan-title placeholder="授课计划" />
          </label>
          <div data-lesson-plan-terms></div>
          <div class="lesson-term-adder">
            <label>
              新增届次
              <input class="admin-input" data-lesson-plan-new-term placeholder="例如：第十届 · 2026 春" />
            </label>
            <label>
              届次说明（选填）
              <input class="admin-input" data-lesson-plan-new-term-note placeholder="例如：每周六 19:00，线上腾讯会议" />
            </label>
            <button type="button" class="btn secondary compact" data-lesson-plan-add-term>添加届次</button>
          </div>
          <div class="editor-actions">
            <button type="button" class="btn primary" data-lesson-plan-save>保存授课计划</button>
          </div>
          <p class="meta" aria-live="polite" data-lesson-plan-message></p>
        </section>
      </div>
    </div>
  `;
  document.body.append(modal);
  return modal;
}

function lessonEditorTermHtml(term, department = "", existing = false) {
  const lessons = Array.isArray(term?.lessons) ? term.lessons : [];
  const departments = department ? LESSON_THEME_DEPARTMENTS.filter((name) => name === department) : LESSON_THEME_DEPARTMENTS;
  const readonly = department && existing ? " readonly" : "";
  return `
    <fieldset class="lesson-term-editor" data-lesson-term data-lesson-term-id="${escapeHtml(term?.id || crypto.randomUUID())}">
      <legend>${escapeHtml(term?.label || "新届次")}</legend>
      <div class="grid">
        <label>学期 / 届次名称<input class="admin-input" data-lesson-term-label value="${escapeHtml(term?.label || "")}" placeholder="第十届 · 2026 春"${readonly} /></label>
        <label>公共说明<input class="admin-input" data-lesson-term-note value="${escapeHtml(term?.subtitle || "")}" placeholder="选填，例如上课时间与平台"${readonly} /></label>
      </div>
      ${departments.length ? `<div class="lesson-editor-themes">
        ${departments.map((name) => `<label class="lesson-editor-theme">${escapeHtml(name)} · 学期授课主题<textarea class="admin-input" data-lesson-term-theme="${escapeHtml(name)}" rows="2" placeholder="填写本部门这一学期的授课主题">${escapeHtml(term?.departmentThemes?.[name] || "")}</textarea></label>`).join("")}
      </div>` : ""}
      <div class="lesson-editor-list" data-lesson-rows>
        ${
          lessons.length
            ? lessons.map((lesson) => lessonEditorRowHtml(lesson, department)).join("")
            : '<p class="meta lesson-editor-empty" data-lesson-empty>这一届还没有课次，点下方按钮添加。</p>'
        }
      </div>
      <div class="editor-actions">
        <button type="button" class="btn secondary compact" data-add-lesson>添加课次</button>
        <button type="button" class="btn danger compact" data-remove-term>${department && existing ? (department === "公开课" ? "清空本学期公开课安排" : "清空本部门本学期安排") : "删除该届次"}</button>
      </div>
    </fieldset>
  `;
}

function lessonEditorRowHtml(lesson = {}, department = "") {
  const status = LESSON_STATUS_LABELS[lesson.status] ? lesson.status : "planned";
  const links = normalizeLessonLinks(lesson.links)
    .map((link) => `${link.label || "资料"}：${link.url}`)
    .join("\n");
  return `
    <div class="lesson-editor-row" data-lesson-row data-lesson-id="${escapeHtml(lesson.id || crypto.randomUUID())}">
      <div class="lesson-editor-row-head">
        <span class="lesson-editor-row-index" aria-hidden="true"></span>
        <div class="lesson-editor-row-actions">
          <button type="button" class="btn ghost compact" data-lesson-move="up">上移</button>
          <button type="button" class="btn ghost compact" data-lesson-move="down">下移</button>
          <button type="button" class="btn danger compact" data-remove-lesson>删除课次</button>
        </div>
      </div>
      <label>主题<input class="admin-input" data-lesson-topic value="${escapeHtml(lesson.topic || "")}" placeholder="本次授课主题（必填）" /></label>
      <div class="grid">
        <label>授课日期（选填）<input class="admin-input" data-lesson-date type="date" value="${escapeHtml(lesson.date || "")}" /></label>
        <label>第几次课<input class="admin-input" data-lesson-session value="${escapeHtml(lesson.session || "")}" placeholder="第 3 次" /></label>
      </div>
      <div class="grid">
        <label>开始时间（北京时间，选填）<input class="admin-input" data-lesson-start-time type="time" value="${escapeHtml(lesson.startTime || "")}" /></label>
        <label>结束时间（北京时间，选填）<input class="admin-input" data-lesson-end-time type="time" value="${escapeHtml(lesson.endTime || "")}" /></label>
      </div>
      <p class="meta">时间未确认时请留空；填写时间时需同时填写日期、开始和结束时间，结束须晚于开始。</p>
      <div class="grid">
        <label>授课人<input class="admin-input" data-lesson-instructor value="${escapeHtml(lesson.instructor || "")}" placeholder="授课人" /></label>
        <label>地点<input class="admin-input" data-lesson-location value="${escapeHtml(lesson.location || "")}" placeholder="东区办公室 / 线上" /></label>
      </div>
      <div class="grid">
        <label>
          部门
          <select class="select-input" data-lesson-department${department ? " disabled" : ""}>
            ${!department && !LESSON_DEPARTMENTS.includes(lesson.department || "") ? `<option value="${escapeHtml(lesson.department || "")}" selected>${escapeHtml(lesson.department || "未分配部门")}</option>` : ""}
            ${LESSON_DEPARTMENTS.map((name) => `<option value="${escapeHtml(name)}"${(department || lesson.department) === name ? " selected" : ""}>${escapeHtml(name)}</option>`).join("")}
          </select>
        </label>
        <label>
          状态
          <select class="select-input" data-lesson-status>
            <option value="planned"${status === "planned" ? " selected" : ""}>待授课</option>
            <option value="completed"${status === "completed" ? " selected" : ""}>已完成</option>
            <option value="cancelled"${status === "cancelled" ? " selected" : ""}>已取消</option>
          </select>
        </label>
      </div>
      <label>资源链接（每行一个，格式：名称：链接）<textarea class="admin-input" data-lesson-links rows="3" placeholder="录播：https://www.bilibili.com/video/BV...">${escapeHtml(links)}</textarea></label>
    </div>
  `;
}

function openLessonPlanEditor(plan, onSaved) {
  const modal = ensureLessonPlanEditorModal();
  const department = lessonPageDepartment();
  const scopedPlan = lessonPlanForDepartment(plan, department);
  const titleInput = modal.querySelector("[data-lesson-plan-title]");
  const termsContainer = modal.querySelector("[data-lesson-plan-terms]");
  const newTermInput = modal.querySelector("[data-lesson-plan-new-term]");
  const newTermNoteInput = modal.querySelector("[data-lesson-plan-new-term-note]");
  const message = modal.querySelector("[data-lesson-plan-message]");
  const saveButton = modal.querySelector("[data-lesson-plan-save]");

  titleInput.value = plan.title || DEFAULT_LESSON_PLAN_TITLE;
  titleInput.closest("label").hidden = Boolean(department);
  modal.querySelector("[data-lesson-editor-heading]").textContent = `编辑${department}授课计划`;
  modal.querySelector("[data-lesson-editor-scope]").textContent = department === "公开课"
    ? "在这里维护公开课的课次安排。学期名称和公共说明可在课表总览中修改。"
    : department
    ? `在这里填写${department}的学期主题与课次。学期名称和公共说明可在课表总览中修改。`
    : "分别填写各部门的学期授课主题；公共说明会显示在所有部门页面。";
  // 倒序展示，和前台届次顺序一致，最新一届排在最前面。
  termsContainer.innerHTML = sortedLessonTerms(scopedPlan)
    .map((term) => lessonEditorTermHtml(term, department, true))
    .join("");
  newTermInput.value = "";
  newTermNoteInput.value = "";
  message.textContent = "";
  modal.hidden = false;
  document.body.classList.add("modal-open");

  let teardownDismiss = () => {};
  const close = () => {
    modal.hidden = true;
    document.body.classList.remove("modal-open");
    teardownDismiss();
  };
  teardownDismiss = setupModalDismiss(modal, close);

  const setMessage = (text, isError = false) => {
    message.textContent = text;
    message.classList.toggle("error", isError);
  };

  const clearEmptyHint = (fieldset) => {
    fieldset.querySelector("[data-lesson-empty]")?.remove();
  };

  const bindTermFieldset = (fieldset) => {
    fieldset.querySelector("[data-add-lesson]").onclick = () => {
      clearEmptyHint(fieldset);
      fieldset.querySelector("[data-lesson-rows]").insertAdjacentHTML("beforeend", lessonEditorRowHtml({}, department));
    };
    fieldset.querySelector("[data-remove-term]").onclick = () => {
      const rows = fieldset.querySelectorAll("[data-lesson-row]").length;
      const label = fieldset.querySelector("[data-lesson-term-label]").value.trim() || "该届次";
      if (rows && !confirm(`确认移除「${label}」${department === "公开课" ? "的公开课安排，共 " : department ? department + "的主题和" : "下的"}${rows} 个课次？`)) return;
      if (department && plan.terms.some((term) => term.id === fieldset.dataset.lessonTermId)) {
        fieldset.querySelector("[data-lesson-rows]").innerHTML = `<p class="meta lesson-editor-empty" data-lesson-empty>${department === "公开课" ? "本学期还没有公开课。" : "本部门本学期还没有课次。"}</p>`;
        fieldset.querySelectorAll("[data-lesson-term-theme]").forEach((input) => { input.value = ""; });
        setMessage(department === "公开课" ? "已清空本学期的公开课安排，记得点保存。" : "已清空本部门本学期的主题与课次，记得点保存。");
      } else {
        fieldset.remove();
        setMessage("已移除该届次，记得点保存。");
      }
    };
    fieldset.querySelector("[data-lesson-rows]").addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const row = target?.closest("[data-lesson-row]");
      if (!row) return;
      if (target.closest("[data-remove-lesson]")) {
        const list = row.parentElement;
        row.remove();
        // 删掉最后一个课次后补回空态提示，否则这一届看起来像“坏了”。
        if (list && !list.querySelector("[data-lesson-row]")) {
          list.insertAdjacentHTML("beforeend", '<p class="meta lesson-editor-empty" data-lesson-empty>这一届还没有课次，点下方按钮添加。</p>');
        }
        setMessage("已移除该课次，记得点保存。");
        return;
      }
      const move = target.closest("[data-lesson-move]")?.dataset.lessonMove;
      if (move === "up" && row.previousElementSibling) {
        row.parentElement.insertBefore(row, row.previousElementSibling);
      } else if (move === "down" && row.nextElementSibling) {
        row.parentElement.insertBefore(row.nextElementSibling, row);
      }
    });
  };

  termsContainer.querySelectorAll("[data-lesson-term]").forEach(bindTermFieldset);
  modal.querySelector("[data-lesson-plan-add-term]").onclick = () => {
    const label = newTermInput.value.trim();
    if (!label) {
      setMessage("请先填写届次名称。", true);
      return;
    }
    if (Array.from(termsContainer.querySelectorAll("[data-lesson-term-label]")).some((input) => input.value.trim() === label)) {
      setMessage(`届次「${label}」已存在，直接在里面添加课次即可。`, true);
      return;
    }
    const holder = document.createElement("div");
    holder.innerHTML = lessonEditorTermHtml({ label, subtitle: newTermNoteInput.value.trim(), lessons: [] }, department);
    const fieldset = holder.firstElementChild;
    termsContainer.prepend(fieldset);
    bindTermFieldset(fieldset);
    newTermInput.value = "";
    newTermNoteInput.value = "";
    setMessage("已添加届次，记得点保存。");
  };

  modal.querySelector("[data-lesson-plan-close]").onclick = close;
  saveButton.onclick = async () => {
    if (saveButton.disabled) return;
    const fieldsets = Array.from(termsContainer.querySelectorAll("[data-lesson-term]"));
    if (!fieldsets.length) {
      setMessage("至少保留一个届次。", true);
      return;
    }

    const terms = [];
    for (const fieldset of fieldsets) {
      const label = fieldset.querySelector("[data-lesson-term-label]").value.trim();
      if (!label) {
        setMessage("届次名称不能为空。", true);
        return;
      }
      if (terms.some((term) => term.label === label)) {
        setMessage(`学期 / 届次「${label}」重复，请使用不同的名称。`, true);
        return;
      }
      const lessons = [];
      for (const row of Array.from(fieldset.querySelectorAll("[data-lesson-row]"))) {
        const topic = row.querySelector("[data-lesson-topic]").value.trim();
        if (!topic) {
          setMessage("每个课次都要填主题；不用的课次行请先删除。", true);
          return;
        }
        const date = row.querySelector("[data-lesson-date]").value.trim();
        if (date && (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !lessonDateValue(date))) {
          setMessage(`课次「${topic}」的日期格式无效。`, true);
          return;
        }
        const links = [];
        const startTime = row.querySelector("[data-lesson-start-time]").value.trim();
        const endTime = row.querySelector("[data-lesson-end-time]").value.trim();
        if ((startTime || endTime) && (!date || !lessonTimeValue(startTime) || !lessonTimeValue(endTime) || endTime <= startTime)) {
          setMessage(`课次「${topic}」请填写日期和完整起止时间，结束时间须晚于开始时间。`, true);
          return;
        }
        for (const line of row.querySelector("[data-lesson-links]").value.split("\n").map((item) => item.trim()).filter(Boolean)) {
          const separator = line.search(/[：:]/);
          const linkLabel = (separator >= 0 ? line.slice(0, separator) : "").trim();
          const url = (separator >= 0 ? line.slice(separator + 1) : line).trim();
          if (!safeLinkUrl(url)) {
            setMessage(`课次「${topic}」的资源链接无效：${line}。只支持 http(s)、站内 / 路径或 mailto。`, true);
            return;
          }
          links.push({ label: linkLabel || "资料", url });
        }
        lessons.push({
          id: row.dataset.lessonId,
          date,
          startTime,
          endTime,
          timeZone: "Asia/Shanghai",
          session: row.querySelector("[data-lesson-session]").value.trim(),
          topic,
          department: row.querySelector("[data-lesson-department]").value,
          instructor: row.querySelector("[data-lesson-instructor]").value.trim(),
          location: row.querySelector("[data-lesson-location]").value.trim(),
          status: row.querySelector("[data-lesson-status]").value,
          links,
        });
      }
      const originalTerm = plan.terms.find((term) => term.id === fieldset.dataset.lessonTermId);
      const departmentThemes = { ...originalTerm?.departmentThemes };
      fieldset.querySelectorAll("[data-lesson-term-theme]").forEach((input) => {
        const name = input.dataset.lessonTermTheme;
        const theme = input.value.trim();
        if (theme) departmentThemes[name] = theme;
        else delete departmentThemes[name];
      });
      terms.push({
        id: fieldset.dataset.lessonTermId,
        label,
        subtitle: fieldset.querySelector("[data-lesson-term-note]").value.trim(),
        departmentThemes,
        lessons,
      });
    }

    // terms 的数组顺序就是页面顺序：编辑框里最上面那届排最前，存库后不会被标签字典序打乱。
    let nextPlan = normalizeLessonPlan({ title: titleInput.value.trim(), terms });
    setMessage("正在保存...");
    setButtonBusy(saveButton, true);
    let saved = false;
    try {
      if (department) {
        nextPlan = mergeDepartmentLessonPlan(await loadLessonPlan(), nextPlan, department);
      } else {
        nextPlan.terms.forEach((term, index) => {
          term.order = nextPlan.terms.length - index;
        });
      }
      await saveSiteJsonRecord(LESSON_PLAN_KEY, nextPlan.title, nextPlan);
      saved = true;
      onSaved?.(await loadLessonPlan());
      close();
    } catch (error) {
      setMessage(saved
        ? `已保存，但刷新课表失败：${error.message}。请刷新页面查看最新课表。`
        : `保存失败：${error.message}。页面显示的仍是旧数据，请重试。`, true);
    } finally {
      setButtonBusy(saveButton, false);
    }
  };
}

Object.assign(window.blog, {
  renderLessonPlan,
});
