// yuna join —— 招新与加入信息。
// 数据来自 join 页面的可编辑块（site_records 里 key = 块名的 JSON：{ fields, hrefs }），
// 与前端一致：记录里缺哪个字段就退回页面内置文案，所以没在后台填过也能正常输出。
import type { CommandContext } from "../context.js";
import { resolveSafeLink } from "../links.js";
import { keyValueRows, sectionTitle, style, wrapText } from "../ui.js";

interface BlockContent {
  fields?: Record<string, string>;
  hrefs?: Record<string, string>;
}

const STATUS_KEY = "recruitment-status";
const STAT_BLOCKS = ["recap-stat-signup", "recap-stat-majors", "recap-stat-interviews", "recap-stat-admitted"];

const BLOCK_KEYS = [
  "join-hero-copy",
  "join-kpi-time",
  "join-kpi-target",
  "join-kpi-contact",
  "join-process-heading",
  "join-process-register",
  "join-process-briefing",
  "join-process-result",
  "join-contact-card",
  "join-closed-notice",
  "recap-hero-copy",
  "recap-contact",
  ...STAT_BLOCKS,
];

/** 与 public/join.html 的内置文案保持一致，仅在 D1 里没有对应记录/字段时使用。 */
const FALLBACK: Record<string, BlockContent> = {
  "join-hero-copy": {
    fields: {
      eyebrow: "Join YUNA",
      title: "加入燕山大学大学生网络信息协会。",
      lead: "无论你是刚接触技术，还是想找同伴一起做项目，都欢迎来认识我们。这里整理了招新流程、四个部门方向与联系入口。",
      primaryAction: "报名与联系",
      secondaryAction: "先看看部门",
    },
    hrefs: { primaryAction: "#contact", secondaryAction: "/departments.html" },
  },
  "join-kpi-time": { fields: { title: "时间", body: "按学期公告" } },
  "join-kpi-target": { fields: { title: "对象", body: "面向在校同学" } },
  "join-kpi-contact": { fields: { title: "答疑", body: "群聊与办公室" } },
  "join-process-heading": {
    fields: {
      eyebrow: "Process",
      title: "招新流程。",
      note: "三步走完：报名、来聊一聊、选定方向。每一步的具体时间以这里和协会公告为准。",
    },
  },
  "join-process-register": {
    fields: { title: "报名入口", body: "填写招新报名表或加入招新答疑群，提交基本信息与感兴趣的方向，具体入口以当期招新通知为准。" },
  },
  "join-process-briefing": {
    fields: { title: "宣讲与答疑", body: "参加协会宣讲会或在答疑群里和学长学姐交流，了解各部门平时在做什么，再选择适合自己的方向。" },
  },
  "join-process-result": {
    fields: { title: "方向确认", body: "双向了解后确认加入方向，我们会通过短信或协会群发送后续通知与首次见面安排。" },
  },
  "join-contact-card": {
    fields: {
      title: "联系与报名方式",
      body: "当期报名表链接、招新答疑群与截止时间会随招新开启同步更新；平时也欢迎直接来东西区办公室找我们聊聊。",
      primaryAction: "先认识协会",
      secondaryAction: "看办公室位置",
    },
    hrefs: { primaryAction: "/team.html", secondaryAction: "/team.html#office" },
  },
  "join-closed-notice": {
    fields: {
      title: "本届招新已经结束。",
      lead: "录取结果已陆续发出，请留意短信与协会群消息。没赶上的同学可以看看这一届的收官情况——公开课和知识库也随时欢迎你。",
      primaryAction: "查看招新收官",
      secondaryAction: "先来听公开课",
    },
    hrefs: { primaryAction: "/recap.html", secondaryAction: "/lesson-plan.html" },
  },
  "recap-hero-copy": {
    fields: { eyebrow: "Recruitment Closed", secondaryAction: "新成员指南" },
    hrefs: { secondaryAction: "/page.html?p=guide/new-member" },
  },
  "recap-contact": {
    fields: {
      title: "还有问题？直接找我们。",
      lead: "办公室在工作日开放，欢迎来坐坐；也可以在协会群里问一句，通常会有人在。关于招新的任何疑问，都可以从这里找到我们。",
      primaryAction: "办公室位置",
      secondaryAction: "认识协会",
    },
    hrefs: { primaryAction: "/team.html#office", secondaryAction: "/team.html" },
  },
  "recap-stat-signup": { fields: { title: "报名", body: "统计中" } },
  "recap-stat-majors": { fields: { title: "覆盖院系", body: "统计中" } },
  "recap-stat-interviews": { fields: { title: "面试场次", body: "统计中" } },
  "recap-stat-admitted": { fields: { title: "录取", body: "统计中" } },
};

const STEP_BLOCKS: Array<[string, string]> = [
  ["join-process-register", "01"],
  ["join-process-briefing", "02"],
  ["join-process-result", "03"],
];

const KPI_BLOCKS = ["join-kpi-time", "join-kpi-target", "join-kpi-contact"];

export async function runJoin(ctx: CommandContext): Promise<void> {
  const records = await ctx.api.getRecords([STATUS_KEY, ...BLOCK_KEYS]);
  let closed = false;
  const statusRecord = records[STATUS_KEY];
  if (statusRecord?.kind === "json") {
    try {
      closed = JSON.parse(statusRecord.content || "null")?.closed === true;
    } catch {
      // 状态缺失或损坏时与网站一样按进行中展示；请求失败仍由 API 报错。
    }
  }
  const stored = new Map<string, BlockContent>();
  for (const key of BLOCK_KEYS) {
    const record = records[key];
    if (!record || record.kind !== "json") continue;
    try {
      const parsed = JSON.parse(record.content || "{}") as BlockContent;
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) stored.set(key, parsed);
    } catch {
      // 内容坏了就退回内置文案，不影响命令可用
    }
  }

  const field = (key: string, name: string): string =>
    String(stored.get(key)?.fields?.[name] ?? FALLBACK[key]?.fields?.[name] ?? "").trim();
  const href = (key: string, name: string): string =>
    String(stored.get(key)?.hrefs?.[name] ?? FALLBACK[key]?.hrefs?.[name] ?? "").trim();

  const actions: Array<{ label: string; url: string }> = [];
  const actionFields: Array<[string, string]> = closed
    ? [
        ["join-closed-notice", "primaryAction"],
        ["join-closed-notice", "secondaryAction"],
        ["recap-hero-copy", "secondaryAction"],
        ["recap-contact", "primaryAction"],
        ["recap-contact", "secondaryAction"],
      ]
    : [
        ["join-hero-copy", "primaryAction"],
        ["join-hero-copy", "secondaryAction"],
        ["join-contact-card", "primaryAction"],
        ["join-contact-card", "secondaryAction"],
      ];
  for (const [key, name] of actionFields) {
    const label = field(key, name);
    const url = resolveSafeLink(href(key, name), ctx.api.base, key.startsWith("recap-") ? "/recap" : "/join");
    if (!label || !url) continue;
    if (actions.some((action) => action.url === url && action.label === label)) continue;
    actions.push({ label, url });
  }

  const heroKey = closed ? "join-closed-notice" : "join-hero-copy";
  const title = field(heroKey, "title");
  const lead = field(heroKey, "lead");
  const kpi = closed ? [] : KPI_BLOCKS.map((key) => ({ label: field(key, "title"), value: field(key, "body") }));
  const stats = closed ? STAT_BLOCKS.map((key) => ({ label: field(key, "title"), value: field(key, "body") })) : [];
  const steps = closed ? [] : STEP_BLOCKS.map(([key, number]) => ({ number, title: field(key, "title"), body: field(key, "body") }));
  const contact = closed
    ? { title: field("recap-contact", "title"), body: field("recap-contact", "lead") }
    : { title: field("join-contact-card", "title"), body: field("join-contact-card", "body") };

  if (ctx.flags.json) {
    ctx.out(
      JSON.stringify(
        {
          closed,
          recruitmentStatus: closed ? "closed" : "open",
          title,
          lead,
          kpi,
          stats,
          steps,
          contact,
          actions,
          url: `${ctx.api.base}/join`,
          recapUrl: closed ? `${ctx.api.base}/recap` : null,
        },
        null,
        2,
      ),
    );
    return;
  }

  const out = ctx.out;
  const eyebrow = field(closed ? "recap-hero-copy" : "join-hero-copy", "eyebrow");
  out();
  out(`${style.bold(style.brand("YUNA"))} ${style.dim("· 燕山大学大学生网络信息协会")}${eyebrow ? style.dim(` · ${eyebrow}`) : ""}`);
  out();
  out(`  ${style.bold(title)}`);
  for (const line of wrapText(lead, ctx.width, "  ")) out(line);

  const kpiRows = (closed ? stats : kpi).map((item) => [item.label, item.value] as [string, string]);
  const renderedKpi = keyValueRows(kpiRows, "  ");
  if (renderedKpi.length) {
    out();
    for (const line of renderedKpi) out(line);
  }

  const processTitle = field("join-process-heading", "title") || "招新流程";
  if (steps.length) {
    out();
    out(`  ${sectionTitle(processTitle)}`);
    const note = field("join-process-heading", "note");
    if (note) for (const line of wrapText(note, ctx.width, "  ")) out(style.dim(line));
    out();
    for (const step of steps.filter((step) => step.title || step.body)) {
      out(`    ${style.brand(step.number)}  ${style.bold(step.title)}`);
      if (step.body) for (const line of wrapText(step.body, ctx.width, "        ")) out(style.dim(line));
    }
  }

  const contactBody = contact.body;
  if (contactBody) {
    out();
    out(`  ${sectionTitle(contact.title || (closed ? "咨询方式" : "联系与报名方式"))}`);
    for (const line of wrapText(contactBody, ctx.width, "  ")) out(line);
  }

  if (actions.length) {
    out();
    for (const action of actions) out(`  ${style.dim("→")} ${action.label}  ${style.underline(action.url)}`);
  }

  out();
  out(style.dim("$ yuna join --with curiosity"));
  if (ctx.flags.with.includes("curiosity")) {
    out(style.dim("  好奇已到位 —— 官网上那行只是装饰，这条命令是真的。"));
  }
}
