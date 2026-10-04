// Calendar snapshots are owned by the server, so editing or deleting a lesson
// keeps its UID and supplies a cancellation to existing subscribers.
type Data = Record<string, any>;
interface CalendarEvent {
  termId: string;
  lessonId: string;
  termLabel: string;
  summary: string;
  start: string;
  end: string;
  location: string;
  description: string;
  department: string;
  previousDepartments: string[];
  status: "CONFIRMED" | "CANCELLED";
  sequence: number;
  updatedAt: string;
}

const BASELINE = "2026-01-01T00:00:00.000Z";
const ID = /^[a-zA-Z0-9_-]{1,100}$/;
export const isCalendarId = (value: unknown): value is string => typeof value === "string" && ID.test(value);
const string = (value: unknown) => typeof value === "string" ? value.trim() : "";
const DEPARTMENTS = ["开发部", "网络安全部", "运维部", "组宣部", "公开课"];
const DEPARTMENT_PAGES: Record<string, string> = { "开发部": "dev", "网络安全部": "security", "运维部": "ops", "组宣部": "publicity", "公开课": "public" };
export const isLessonDepartment = (value: unknown): value is string => typeof value === "string" && DEPARTMENTS.includes(value);

function validDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function parsePlan(content: string, validate: boolean): Data {
  const plan = JSON.parse(content);
  // Older empty records used {} before any courses were entered.
  if (!validate && plan && typeof plan === "object" && !Array.isArray(plan) && plan.terms === undefined) plan.terms = [];
  if (!plan || typeof plan !== "object" || Array.isArray(plan) || !Array.isArray(plan.terms)) {
    throw new Error("授课计划格式无效");
  }
  const termIds = new Set<string>();
  plan.terms.forEach((term: Data, termIndex: number) => {
    if (!term || typeof term !== "object" || Array.isArray(term) || !Array.isArray(term.lessons) || !string(term.label)) {
      throw new Error("届次格式无效");
    }
    term.id = term.id === undefined ? `legacy-term-${termIndex}` : term.id;
    if (typeof term.id !== "string" || !ID.test(term.id) || termIds.has(term.id)) throw new Error("届次标识无效或重复");
    termIds.add(term.id);
    if (validate && term.departmentThemes !== undefined && (!term.departmentThemes || typeof term.departmentThemes !== "object" || Array.isArray(term.departmentThemes) ||
      !Object.entries(term.departmentThemes).every(([department, theme]) => string(department) && typeof theme === "string"))) {
      throw new Error("部门学期授课主题格式无效");
    }
    const lessonIds = new Set<string>();
    term.lessons.forEach((lesson: Data, lessonIndex: number) => {
      if (!lesson || typeof lesson !== "object" || Array.isArray(lesson) || !string(lesson.topic)) throw new Error("课次格式无效");
      lesson.id = lesson.id === undefined ? `legacy-lesson-${lessonIndex}` : lesson.id;
      if (typeof lesson.id !== "string" || !ID.test(lesson.id) || lessonIds.has(lesson.id)) throw new Error("课次标识无效或重复");
      lessonIds.add(lesson.id);
      if (validate) {
        if (["date", "startTime", "endTime"].some(key => lesson[key] !== undefined && typeof lesson[key] !== "string")) throw new Error("日期和时间格式无效");
        const date = string(lesson.date), start = string(lesson.startTime), end = string(lesson.endTime);
        if (date && !validDate(date)) throw new Error("授课日期无效");
        if ((start || end) && (!date || !validDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || end <= start)) {
          throw new Error("请填写有效的日期、开始及结束时间，结束时间须晚于开始时间");
        }
        if (lesson.timeZone && lesson.timeZone !== "Asia/Shanghai") throw new Error("课表时区须为 Asia/Shanghai");
      }
    });
  });
  return plan;
}

function eventsFromPlan(plan: Data, baseUrl = "https://www.yuna.team"): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const term of plan.terms) for (const lesson of term.lessons) {
    const date = string(lesson.date), start = string(lesson.startTime), end = string(lesson.endTime);
    if (!validDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(start) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(end) || end <= start || (lesson.timeZone && lesson.timeZone !== "Asia/Shanghai")) continue;
    const description = [string(lesson.department), lesson.instructor ? `讲师：${string(lesson.instructor)}` : "", string(lesson.session)];
    for (const link of Array.isArray(lesson.links) ? lesson.links : []) {
      if (!link || !string(link.url)) continue;
      try {
        const url = new URL(string(link.url), baseUrl);
        if (["http:", "https:"].includes(url.protocol)) description.push(`${string(link.label)} ${url.href}`.trim());
      } catch { /* Invalid resource links do not make a confirmed class disappear. */ }
    }
    events.push({ termId: term.id, lessonId: lesson.id, termLabel: string(term.label), summary: `${string(term.label)} · ${string(lesson.topic)}`,
      start: new Date(`${date}T${start}:00+08:00`).toISOString(), end: new Date(`${date}T${end}:00+08:00`).toISOString(),
      location: string(lesson.location), description: description.filter(Boolean).join("\n"), department: string(lesson.department), previousDepartments: [],
      status: lesson.status === "cancelled" ? "CANCELLED" : "CONFIRMED", sequence: 0, updatedAt: BASELINE });
  }
  return events;
}

const eventKey = (event: CalendarEvent) => `${event.termId}/${event.lessonId}`;
function readEvents(plan: Data, baseUrl: string): CalendarEvent[] {
  if (plan.calendarEvents === undefined) return eventsFromPlan(plan, baseUrl);
  if (!Array.isArray(plan.calendarEvents)) throw new Error("课表订阅数据无效");
  const seen = new Set<string>();
  for (const event of plan.calendarEvents) {
    if (!event || !isCalendarId(event.termId) || !isCalendarId(event.lessonId) || !["termLabel", "summary", "location", "description"].every(key => typeof event[key] === "string") ||
      ![event.start, event.end, event.updatedAt].every(value => typeof value === "string" && Number.isFinite(Date.parse(value))) || Date.parse(event.end) <= Date.parse(event.start) ||
      (event.department !== undefined && typeof event.department !== "string") ||
      (event.previousDepartments !== undefined && (!Array.isArray(event.previousDepartments) || !event.previousDepartments.every((value: unknown) => typeof value === "string" && value.trim()))) ||
      !Number.isSafeInteger(event.sequence) || event.sequence < 0 || !["CONFIRMED", "CANCELLED"].includes(event.status) || seen.has(eventKey(event))) throw new Error("课表订阅数据无效");
    seen.add(eventKey(event));
  }
  return plan.calendarEvents.map((event: CalendarEvent) => {
    // Snapshots written before department subscriptions put the department first
    // in DESCRIPTION, including snapshots of lessons that have since been deleted.
    const legacyDepartment = event.description.split("\n")[0];
    return { ...event, department: event.department ?? (isLessonDepartment(legacyDepartment) ? legacyDepartment : ""), previousDepartments: event.previousDepartments || [] };
  });
}

export function prepareLessonPlanCalendar(content: string, previousContent: string | null, now: string, baseUrl = "https://www.yuna.team"): string {
  const plan = parsePlan(content, true);
  const previous = previousContent ? readEvents(parsePlan(previousContent, false), baseUrl) : [];
  const remaining = new Map(previous.map(event => [eventKey(event), event]));
  const events = eventsFromPlan(plan, baseUrl).map(event => {
    const old = remaining.get(eventKey(event));
    remaining.delete(eventKey(event));
    const unchanged = old && ["termLabel", "summary", "start", "end", "location", "description", "department", "status"].every(key => old[key as keyof CalendarEvent] === event[key as keyof CalendarEvent]);
    const previousDepartments = [...new Set([...(old?.previousDepartments || []), ...(old?.department && old.department !== event.department ? [old.department] : [])])];
    return { ...event, previousDepartments, sequence: old ? old.sequence + (unchanged ? 0 : 1) : 0, updatedAt: unchanged ? old.updatedAt : now };
  });
  for (const old of remaining.values()) events.push(old.status === "CANCELLED" ? old : { ...old, status: "CANCELLED", sequence: old.sequence + 1, updatedAt: now });
  plan.calendarEvents = events;
  return JSON.stringify(plan);
}

const escapeText = (value: string) => value.replace(/\\/g, "\\\\").replace(/\r\n|\r|\n/g, "\\n").replace(/;/g, "\\;").replace(/,/g, "\\,");
const stamp = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
function fold(line: string): string {
  const encoder = new TextEncoder();
  let result = "", width = 0;
  for (const char of line) {
    const size = encoder.encode(char).length;
    if (width + size > 75) { result += "\r\n "; width = 1; }
    result += char; width += size;
  }
  return result;
}

export function renderLessonCalendar(content: string, termId: string, baseUrl = "https://www.yuna.team", department?: string): string | null {
  if (department !== undefined && !isLessonDepartment(department)) throw new Error("请提供有效的部门名称");
  const plan = parsePlan(content, false);
  const termEvents = readEvents(plan, baseUrl).filter(event => event.termId === termId);
  const term = plan.terms.find((item: Data) => item.id === termId);
  if (!term && !termEvents.length) return null;
  // Keep a cancellation visible to earlier department subscribers after a move.
  // A single server-owned snapshot retains the same UID and revision everywhere.
  const events = department === undefined ? termEvents : termEvents
    .filter(event => event.department === department || event.previousDepartments.includes(department))
    .map(event => event.department === department ? event : { ...event, status: "CANCELLED" as const });
  const name = term?.label || termEvents[0].termLabel;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//YUNA//Lesson Calendar//ZH", "CALSCALE:GREGORIAN", `X-WR-CALNAME:${escapeText([name, department, "课表"].filter(Boolean).join(" · "))}`, "X-WR-TIMEZONE:Asia/Shanghai"];
  for (const event of events.sort((a, b) => eventKey(a).localeCompare(eventKey(b)))) {
    const pageUrl = new URL(department ? `/lesson-plan-${DEPARTMENT_PAGES[department]}` : "/lesson-plan", baseUrl);
    lines.push("BEGIN:VEVENT", `UID:${event.termId}.${event.lessonId}@lessons.yuna.team`, `DTSTAMP:${stamp(event.updatedAt)}`, `LAST-MODIFIED:${stamp(event.updatedAt)}`, `SEQUENCE:${event.sequence}`, `DTSTART:${stamp(event.start)}`, `DTEND:${stamp(event.end)}`, `SUMMARY:${escapeText(event.summary)}`, `LOCATION:${escapeText(event.location)}`, `DESCRIPTION:${escapeText(event.description)}`, `STATUS:${event.status}`, `TRANSP:${event.status === "CANCELLED" ? "TRANSPARENT" : "OPAQUE"}`);
    if (["http:", "https:"].includes(pageUrl.protocol)) lines.push(`URL:${pageUrl.href}`);
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
