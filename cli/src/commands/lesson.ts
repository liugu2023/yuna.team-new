// yuna lesson —— 授课计划。数据是 site_records 里 key=lesson-plan 的 JSON 记录。
import type { LessonEntry, LessonPlan, LessonTerm } from "../api.js";
import { positiveInt, UsageError } from "../args.js";
import type { CommandContext } from "../context.js";
import { joinParts } from "../context.js";
import { resolveSafeLink } from "../links.js";
import { style, wrapText } from "../ui.js";

const LESSON_KEY = "lesson-plan";
const DEFAULT_TITLE = "授课计划";
const TIME_ZONE = "Asia/Shanghai";

const STATUS_LABELS: Record<LessonEntry["status"], string> = {
  planned: "待授课",
  completed: "已完成",
  cancelled: "已取消",
};

function normalizeLinks(value: unknown, base: string): Array<{ label: string; url: string }> {
  if (!Array.isArray(value)) return [];
  return value
    .map((item) => {
      const raw = (item ?? {}) as Record<string, unknown>;
      const url = resolveSafeLink(raw.url, base, "/lesson-plan");
      return { label: String(raw.label ?? "").trim() || url, url };
    })
    .filter((link) => link.url);
}

function normalizeDate(value: unknown): string {
  const parts = /^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/.exec(String(value ?? "").trim());
  if (!parts) return "";
  const date = `${parts[1]}-${parts[2].padStart(2, "0")}-${parts[3].padStart(2, "0")}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

function normalizeTime(value: unknown): string {
  const time = String(value ?? "").trim();
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : "";
}

function timeLabel(lesson: LessonEntry): string {
  if (!lesson.date) return "日期待定";
  const zone = lesson.timeZone === TIME_ZONE ? "北京时间" : lesson.timeZone;
  if (!lesson.startTime) return `具体时间待定（${zone}）`;
  return lesson.endTime && lesson.endTime > lesson.startTime
    ? `${lesson.startTime}–${lesson.endTime}（${zone}）`
    : `${lesson.startTime} 开始，结束时间待定（${zone}）`;
}

/** 与 public/js/lesson-plan.js 的归一化保持一致：没有主题的课次丢弃，非法状态退回 planned。 */
function normalizePlan(value: unknown, base: string): LessonPlan {
  const source = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const terms: LessonTerm[] = [];
  for (const [termIndex, item] of (Array.isArray(source.terms) ? source.terms : []).entries()) {
    const rawTerm = (item ?? {}) as Record<string, unknown>;
    const label = String(rawTerm.label ?? "").trim();
    if (!label) continue;
    const lessons: LessonEntry[] = [];
    for (const [lessonIndex, lesson] of (Array.isArray(rawTerm.lessons) ? rawTerm.lessons : []).entries()) {
      const rawLesson = (lesson ?? {}) as Record<string, unknown>;
      const topic = String(rawLesson.topic ?? "").trim();
      if (!topic) continue;
      const status = String(rawLesson.status ?? "").trim();
      lessons.push({
        id: String(rawLesson.id ?? "").trim() || `legacy-lesson-${lessonIndex}`,
        date: normalizeDate(rawLesson.date),
        startTime: normalizeTime(rawLesson.startTime),
        endTime: normalizeTime(rawLesson.endTime),
        timeZone: String(rawLesson.timeZone ?? "").trim() || TIME_ZONE,
        session: String(rawLesson.session ?? rawLesson.week ?? "").trim(),
        topic,
        department: String(rawLesson.department ?? "").trim(),
        instructor: String(rawLesson.instructor ?? "").trim(),
        location: String(rawLesson.location ?? "").trim(),
        status: Object.hasOwn(STATUS_LABELS, status) ? (status as LessonEntry["status"]) : "planned",
        links: normalizeLinks(rawLesson.links, base),
      });
    }
    lessons.sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999")
      || (a.startTime || "24:00").localeCompare(b.startTime || "24:00")
      || a.session.localeCompare(b.session, "zh-CN", { numeric: true }));
    terms.push({
      id: String(rawTerm.id ?? "").trim() || `legacy-term-${termIndex}`,
      label,
      subtitle: String(rawTerm.subtitle ?? "").trim(),
      order: Number.isFinite(Number(rawTerm.order)) ? Number(rawTerm.order) : 0,
      lessons,
    });
  }
  terms.sort((a, b) => (b.order || 0) - (a.order || 0) || b.label.localeCompare(a.label, "zh-CN", { numeric: true }));
  return { title: String(source.title ?? "").trim() || DEFAULT_TITLE, terms };
}

function statusLabel(status: LessonEntry["status"]): string {
  const label = STATUS_LABELS[status];
  if (status === "completed") return style.green(label);
  if (status === "cancelled") return style.dim(label);
  return style.yellow(label);
}

export async function runLesson(ctx: CommandContext, now = Date.now()): Promise<void> {
  const status = (ctx.flags.status ?? "").trim();
  if (status && !Object.hasOwn(STATUS_LABELS, status)) {
    throw new UsageError(`--status 只支持 ${Object.keys(STATUS_LABELS).join(" | ")}。`);
  }
  const department = (ctx.flags.department ?? "").trim();
  if (ctx.flags.department !== undefined && !department) {
    throw new UsageError("-d / --department 需要填写部门名称，例如 --department 运维部。");
  }
  const departmentKeyword = department.toLocaleLowerCase();

  const record = await ctx.api.getJsonRecord<unknown>(LESSON_KEY);
  const plan = normalizePlan(record ?? {}, ctx.api.base);
  const keyword = (ctx.flags.term ?? "").trim().toLocaleLowerCase();
  const limit = positiveInt(ctx.flags.limit, 0, "-n / --limit");

  let terms = plan.terms;
  if (keyword) {
    terms = terms.filter((term) => `${term.label} ${term.subtitle}`.toLocaleLowerCase().includes(keyword));
    if (!terms.length) {
      const available = plan.terms.map((term) => term.label).join("、") || "（还没有届次）";
      throw new UsageError(`没有找到匹配「${ctx.flags.term}」的届次。现有：${available}`);
    }
  } else if (!ctx.flags.all && !ctx.flags.next) {
    terms = terms.slice(0, 1);
  }

  const matchesDepartment = (lesson: LessonEntry): boolean =>
    !departmentKeyword || lesson.department.toLocaleLowerCase().includes(departmentKeyword);

  let filtered = terms.map((term) => {
    const lessons = term.lessons.filter((lesson) => (!status || lesson.status === status) && matchesDepartment(lesson));
    return { ...term, lessons: limit > 0 ? lessons.slice(0, limit) : lessons, total: lessons.length };
  });

  if (ctx.flags.next) {
    // Convert the current instant to a Beijing calendar date without depending on the host timezone.
    const today = new Date(now + 8 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const candidates = terms.flatMap(term => term.lessons.map(lesson => ({ term, lesson })))
      .filter(({ lesson }) => lesson.status === "planned" && matchesDepartment(lesson)
        && lesson.date >= today && lesson.timeZone === TIME_ZONE
        && (!lesson.startTime || Date.parse(`${lesson.date}T${lesson.startTime}:00+08:00`) > now))
      // A date without a start time remains a candidate that day, after its confirmed future times.
      .sort((a, b) => a.lesson.date.localeCompare(b.lesson.date)
        || (a.lesson.startTime || "24:00").localeCompare(b.lesson.startTime || "24:00")
        || a.term.label.localeCompare(b.term.label, "zh-CN", { numeric: true })
        || a.lesson.session.localeCompare(b.lesson.session, "zh-CN", { numeric: true }));
    const next = candidates[0];
    filtered = next ? [{ ...next.term, lessons: [next.lesson], total: 1 }] : [];
  }

  if (ctx.flags.json) {
    ctx.out(JSON.stringify({ title: plan.title, terms: filtered }, null, 2));
    return;
  }

  const out = ctx.out;
  const totalLessons = plan.terms.reduce((sum, term) => sum + term.lessons.length, 0);
  out();
  out(`  ${style.bold(style.brand(plan.title))}${department ? style.dim(` · 部门含「${department}」`) : ""}${style.dim(`  共 ${plan.terms.length} 个届次 / ${totalLessons} 次课`)}`);

  if (ctx.flags.next) {
    out(style.dim("  下一次课按北京时间、已确定日期和待授课状态选择。"));
    if (!filtered.length) {
      out();
      out(style.dim(department ? `  暂无「${department}」已确定日期的下一次课；可用 yuna lesson --all --department ${department} 查看待定安排。` : "  暂无已确定日期的下一次课；可用 yuna lesson --all 查看待定安排。"));
      return;
    }
  }

  if (!plan.terms.length) {
    out();
    out(style.dim("课表还在整理中，之后再来看看。"));
    out(style.dim(`  ${ctx.api.base}/lesson-plan`));
    return;
  }

  for (const term of filtered) {
    out();
    out(`  ${style.bold(term.label)}${term.subtitle ? style.dim(`  ${term.subtitle}`) : ""}${style.dim(`  共 ${term.total} 次课`)}`);
    if (!term.lessons.length) {
      out(style.dim(status || department ? "  没有符合筛选条件的课次。" : "  这一届还没有排课。"));
      continue;
    }
    for (const lesson of term.lessons) {
      out();
      const heading = joinParts([lesson.session, lesson.date, timeLabel(lesson)]);
      out(`    ${style.bold(heading)}  ${statusLabel(lesson.status)}`);
      for (const line of wrapText(lesson.topic, ctx.width, "      ")) out(line);
      const details = joinParts([lesson.department, lesson.instructor ? `授课人 ${lesson.instructor}` : null, lesson.location]);
      if (details) out(`      ${style.dim(details)}`);
      for (const link of lesson.links) out(`      ${style.dim(link.label)}  ${style.underline(link.url)}`);
    }
    if (limit > 0 && term.total > term.lessons.length) {
      out();
      out(style.dim(`    只显示前 ${term.lessons.length} 次课；去掉 -n 可以看完整 ${term.total} 次。`));
    }
  }

  if (!keyword && !ctx.flags.all && !ctx.flags.next && plan.terms.length > 1) {
    out();
    out(style.dim(`只显示了最新一届。用 yuna lesson --all 看全部 ${plan.terms.length} 个届次，或 --term <关键词> 指定。`));
  }
}
