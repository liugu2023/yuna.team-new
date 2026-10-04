import { COLOR, displayWidth, padEndWidth, truncateWidth, wrapText } from "../ui.js";
import { ONCALL_ACTIONS, ONCALL_SCENARIOS, applyOncallAction, forecastOncallRound, getOncallReport, getOncallScoreBreakdown, oncallActionUnavailable } from "./oncall-engine.js";
import type { OncallEvent, OncallResult, OncallState, OncallView } from "./oncall-types.js";

export const ONCALL_MIN_COLUMNS = 64;
export const ONCALL_MIN_ROWS = 24;

const eventLabels: Record<OncallEvent["kind"], string> = {
  quiet: "平稳", traffic: "流量", heat: "高温", disk: "磁盘", fault: "故障", corruption: "损坏",
};
const signed = (value: number): string => `${value >= 0 ? "+" : ""}${value}`;
const completion = (served: number, demand: number): string => demand ? `${(served / demand * 100).toFixed(1)}%` : "待结算";
const firstClause = (text: string): string => text.split(/[，。]/u)[0]!;
const SPARK_LEVELS = "▁▂▃▄▅▆▇█";
/** One block per value, 0–100 mapped to eight levels; reads as a trend at a glance. */
const sparkline = (values: number[]): string =>
  values.map(value => SPARK_LEVELS[Math.max(0, Math.min(7, Math.ceil(value / 100 * 8) - 1))]!).join("");

/** Each event's mechanical warning is kept short enough to read at 64 columns. */
function eventWarning(event: OncallEvent, handled = false, backup = false): string {
  if (event.kind === "fault") return handled ? "故障已处理，本轮容量已恢复；可以准备下一轮。" : `容量减少 ${event.capacityPenalty}；修复可恢复容量，满血也能修。`;
  if (event.kind === "corruption") return backup ? `数据损坏威胁 ${event.threat}；已有备份，结算时抵挡并消耗。` : `数据损坏威胁 ${event.threat}；仅备份能抵挡，清盘对此无效。`;
  if (event.kind === "heat") return `额外升温 +${event.heat}；散热效率 ×${event.coolingFactor}，注意降温效果。`;
  if (event.kind === "disk") return `磁盘额外增长 +${event.disk}；磁盘满会发生事故。`;
  if (event.kind === "traffic") return `本轮 ${event.demand} 请求；扩容或限流应对，限流牺牲完成率。`;
  return `本轮 ${event.demand} 请求；平稳窗口适合清盘、散热和准备备份。`;
}

/** Paint every safe cell; the final terminal row and column remain untouched. */
export function renderOncallFrame(game: OncallState, columns = 80, rows = 24, view: OncallView = {}): string {
  const width = Math.max(1, Math.floor(columns) - 1);
  const height = Math.max(1, Math.floor(rows) - 1);
  const color = view.color ?? COLOR;
  const paint = (code: string, text: string): string => color ? `\x1b[${code}m${text}\x1b[0m` : text;
  // Each scenario keeps its own accent so a shift has an identity at a glance.
  const accentCode = game.scenario === "live" ? "1;35" : game.scenario === "archive" ? "1;34" : "1;36";
  const accent = (text: string): string => paint(accentCode, text);
  const good = (text: string): string => paint("1;32", text);
  const warn = (text: string): string => paint("1;33", text);
  const bad = (text: string): string => paint("1;31", text);
  const dim = (text: string): string => paint("2", text);
  const bold = (text: string): string => paint("1", text);
  const fit = (text: string, size = width): string => padEndWidth(truncateWidth(text, size), size);
  const finish = (lines: string[]): string => {
    while (lines.length < height) lines.push("");
    return lines.slice(0, height).map(text => fit(text)).join("\n");
  };
  if (columns < ONCALL_MIN_COLUMNS || rows < ONCALL_MIN_ROWS) {
    const lines = ["今晚别宕机 · 已暂停", `至少 ${ONCALL_MIN_COLUMNS} 列 × ${ONCALL_MIN_ROWS} 行`, `当前 ${columns} × ${rows}；资源不变`].slice(0, Math.max(0, height - 1));
    lines.push(width < 6 ? "Q" : "Q 退出");
    return finish(lines);
  }

  const playing = game.status === "playing";
  const scenario = ONCALL_SCENARIOS.find(item => item.id === game.scenario)?.name ?? game.scenario;
  const difficulty = game.difficulty === "hard" ? "挑战" : "标准";
  const forecast = playing ? forecastOncallRound(game) : game.history.at(-1) ?? forecastOncallRound(game);
  const unpaid = playing ? forecast.unpaid : 0;
  const selected = ONCALL_ACTIONS.find(action => action.id === view.selectedAction) ?? ONCALL_ACTIONS[0]!;
  const unavailable = oncallActionUnavailable(game, selected.id);
  const previewGame = !unavailable ? applyOncallAction(game, selected.id) : game;
  const preview = !unavailable ? forecastOncallRound(previewGame) : forecast;
  const previewUnpaid = !unavailable ? preview.unpaid : unpaid;
  const rate = completion(game.totalServed, game.totalDemand);
  const stateText = view.help ? "规则" : view.review ? "逐轮复盘" : game.status === "won" ? "交班成功" : game.status === "lost" ? "服务宕机" : "值班中";
  const stateColor = view.help || view.review ? accent : game.status === "won" ? good : game.status === "lost" ? bad : accent;
  const bar = (value: number, maximum: number, length: number, tint = accent): string => {
    const filled = Math.round(Math.max(0, Math.min(1, value / Math.max(1, maximum))) * length);
    return "[" + tint("█".repeat(filled)) + dim("·".repeat(length - filled)) + "]";
  };
  const healthColor = game.health <= 30 ? bad : game.health <= 60 ? warn : good;
  const hotColor = game.heat > 75 ? bad : accent;
  const diskColor = game.disk > 90 ? bad : accent;
  const shiftProgress = playing ? game.round - 1 : game.history.length;
  const header = [
    `${accent("今晚别宕机")}  ${stateColor(`[${stateText}]`)}  ${scenario} / ${difficulty}`,
    `值班 ${bar(shiftProgress, game.totalRounds, 10)} ${game.round}/${game.totalRounds}`
      + `${playing ? `  得分 ${game.score}` : ""}${playing && view.best ? `  最佳 ${view.best.score}` : ""}  ${dim(`种子 ${game.seed}`)}`,
  ];
  const wide = columns >= 100;
  const leftWidth = wide ? Math.max(63, Math.floor((width - 3) * 0.62)) : width;
  const rightWidth = wide ? width - leftWidth - 3 : 0;
  const bodyHeight = height - header.length - 2;
  const rule = (title: string, size = leftWidth): string => dim("─ ") + accent(title) + dim(" " + "─".repeat(Math.max(0, size - displayWidth(title) - 3)));
  const wrapped = (text: string): string[] => wrapText(text, leftWidth);
  const damageLine = (prefix: string, damage = forecast.damages): string => `${prefix} 过载${damage.overload} 热${damage.heat} 盘${damage.disk} 事故${damage.incident}`;
  const previewTitle = `[${selected.key}]${selected.label}预览`;
  const previewLines = unavailable ? [warn(`${previewTitle}：${firstClause(unavailable)}`), dim("不会花费预算或行动；可选其他操作，或 Enter 结算。")]
    : [
      `${accent(previewTitle)} 完成 ${forecast.served}→${preview.served} 健康 ${forecast.healthAfter}→${preview.healthAfter}`,
      `结算后：热 ${forecast.heat}→${preview.heat} 盘 ${forecast.disk}→${preview.disk} 预算 ${forecast.budgetAfter}→${preview.budgetAfter}${previewUnpaid ? ` 欠费${previewUnpaid}` : ""}`,
    ];
  const nextEvent = playing ? game.events[game.round] : undefined;
  const actionName = (id: string): string => ONCALL_ACTIONS.find(action => action.id === id)?.label ?? id;
  const actions = ONCALL_ACTIONS.map(action => {
    const reason = oncallActionUnavailable(game, action.id);
    const brief = action.description.split(/[，。；]/u)[0]!;
    const detail = reason ? `不可用：${reason.split(/[，。]/u)[0]}` : brief;
    const line = `${action.id === selected.id ? ">" : " "} [${action.key}] ${action.label} $${action.cost}  ${detail}`;
    return action.id === selected.id ? bold(line) : reason ? dim(line) : line;
  });
  const resourceLines = [
    `健康 ${bar(game.health, 100, 6, healthColor)} ${healthColor(String(game.health))}  预算 $${game.budget}  行动 ${game.actionsLeft}/2`,
    `并发 ${forecast.demand} / 容量 ${forecast.capacity}  服务器 ${game.servers}/5 台`,
    `热 ${bar(game.heat, 100, 5, hotColor)} ${game.heat} (>75伤害)  盘 ${bar(game.disk, 100, 5, diskColor)} ${game.disk} (>90伤害)`,
  ];
  let body: string[];
  let footer: string[];

  if (view.help) {
    const page = Math.max(0, Math.min(3, view.helpPage ?? 0));
    const pages: string[][] = [
      [
        rule("值班手册 1/4 · 怎么操作"),
        ...wrapped("纯回合制：停着不扣资源。每轮 2 次行动，Enter 才结算。"),
        ...wrapped("可以不花完行动就按 Enter；结算后进入下一轮，健康归零立即失败。"),
        "↑↓ 选择操作；Space 执行选中项；1–6 直接执行。",
        ...wrapped("数字键立即花费 1 行动和标出的预算。不可用操作不会扣款。"),
        ...wrapped("Z 撤销本回合最近一次有效操作，可连续撤销；不能撤销已结算轮次。"),
        "V 打开逐轮复盘；←→ / ↑↓ 浏览，V / Esc 返回。",
        ...wrapped("H / ? 打开规则。看规则和复盘时，游戏不会推进。"),
        ...wrapped("R 重玩同种子，N 换种子，保留场景和难度。有进度时再按同键确认。"),
        "Esc 先关规则、复盘或确认；Q 随时退出。",
        ...wrapped("预览中的箭头表示：现在直接结算 → 执行选中操作后再结算。"),
        "同一场景、难度、种子可以复现并比较成绩。",
        "这是一场离线模拟，不会操作真实服务器。",
      ],
      [
        rule("值班手册 2/4 · 六种操作"),
        ...ONCALL_ACTIONS.flatMap(action => wrapped(`[${action.key}] ${action.label} $${action.cost} · ${action.description}`)),
        "操作后的结算预览包含事件、维护费和保护效果。",
        "先比较结后健康、完成量与预算，再按 Space。",
      ],
      [
        rule("值班手册 3/4 · 风险与取舍"),
        "回合顺序：按事件更新负载、热量、磁盘，再扣血和结账。",
        "热量 >75、磁盘 >90 损血；盘满 100 另有 18 点事故。",
        "过载：容量以外的请求无法完成，并造成伤害。",
        "扩容：提高容量，也增加发热和维护费；最多 5 台。",
        "限流：少接 35% 请求，保命但会降低完成率。",
        "备份保护 1 次损坏/满盘事故，不挡过载或过热。",
        "故障：修复可解除容量惩罚；满血时也可以修复。",
        "数据损坏：只有备份能处理，清盘对此无效。",
        "高温：散热下降由效率决定，看预览里的实际结果。",
        "每轮收入 $3，2/3/4/5 台机器维护费为 $0/1/2/4。",
        "收支不足每差 $1 扣 8 健康；预算不会显示为负。",
        "结算预测会合计这些损害，并考虑健康下限。",
        "V 逐轮查看实际动作、损害原因和预算收支。",
      ],
      [
        rule("值班手册 4/4 · 场景与成绩"),
        ...ONCALL_SCENARIOS.flatMap(item => wrapped(`${item.name}：${item.description}`)),
        ...wrapped("标准适合熟悉排班，挑战需要更谨慎地安排预算和两个行动。"),
        ...wrapped("撑过 10 轮为胜利。得分由请求服务、存活轮次、健康、经济与事故处理组成。"),
        ...wrapped("结束后查看评价和分数组成；V 可以逐轮核对操作、伤害原因和收支。"),
        ...wrapped("本地最佳与上次成绩按场景、难度、种子分别记录；退出未结束的局不记成绩。"),
        ...wrapped("重玩同种子检验不同策略；换种子后，事件安排与压力也会变化。"),
        ...wrapped("下一轮预告只显示事件信息，最终结果仍取决于本轮与下轮的操作。"),
      ],
    ];
    body = pages[page]!;
    footer = [`←→ / ↑↓ 翻页 ${page + 1}/4 · 游戏暂停，资源不变`, `H / ? / Esc 返回${view.review ? "复盘" : playing ? "游戏" : "结果"}   Q 退出`];
  } else if (view.review) {
    const index = Math.max(0, Math.min(game.history.length - 1, view.reviewIndex ?? game.history.length - 1));
    const round = game.history[index];
    const event = round ? game.events[round.round - 1] : undefined;
    body = round ? [
      rule(`逐轮复盘 ${index + 1}/${game.history.length}`),
      bold(`#${round.round} [${event ? eventLabels[event.kind] : "事件"}] ${round.title}`),
      ...(event ? wrapped(event.description) : []),
      rule("本轮决策"),
      `操作 ${round.actions.length ? round.actions.map(actionName).join(" → ") : "未操作，直接结算"}`,
      `行动花费 $${round.cost} · 完成 ${round.served}/${round.demand} 请求`,
      `容量 ${round.capacity} · 本轮完成率 ${completion(round.served, round.demand)}`,
      `健康 ${round.healthBefore} → ${round.health} · 伤害 ${round.damage}`,
      damageLine("伤害来源", round.damages),
      `结算后热量 ${round.heat} / 磁盘 ${round.disk}`,
      `收入 +$${round.income} - 维护 $${round.upkeep} = 净 $${signed(round.income - round.upkeep)}`,
      `结后预算 $${round.budgetAfter} · 备份${round.backupUsed ? "已使用" : "未使用"} · 事故${round.incidentResolved ? "已处理" : "未处理/无事故"}`,
      rule("结算记录"),
      ...wrapped(round.summary),
      dim("仅浏览记录；返回后继续原来的值班状态。"),
    ] : [rule("逐轮复盘"), "还没有已完成的轮次，Enter 结算后可复盘。"];
    footer = [`←→ / ↑↓ 浏览全部 ${game.history.length} 轮 · 不会推进游戏`, "V / Esc 返回   H/? 规则   Q 退出"];
  } else if (!playing) {
    const report = getOncallReport(game);
    const score = getOncallScoreBreakdown(game);
    const record = (name: string, value: OncallResult | undefined): string => value
      ? `${name} ${value.score}分 · 完成${completion(value.totalServed, value.totalDemand)} · ${value.won ? "胜利" : "未通关"}` : `${name} 暂无记录`;
    const gradePaint = report.grade === "S" ? warn : report.grade === "A" ? good : report.grade === "B" ? accent : report.grade === "D" ? bad : bold;
    body = [
      rule("交班报告"),
      `${gradePaint(report.grade)} · ${bold(report.title)}  得分 ${score.total}`,
      `请求完成率 ${rate} · 完成 ${game.totalServed}/${game.totalDemand}`,
      `完成 ${game.history.length}/${game.totalRounds} 轮 · 健康 ${game.health} · 预算 $${game.budget}`,
      `健康曲线 ${accent(sparkline(game.history.map(round => round.health)))} ${dim("每格一轮")}`,
      rule("分数组成"),
      `请求服务 ${score.service} + 存活 ${score.survival} + 健康 ${score.health}`,
      `经济 ${score.economy} + 事故处理 ${score.incidents} = ${score.total}`,
      ...wrapped(report.summary),
      ...wrapped(report.badges.length ? `徽章 ${report.badges.join(" · ")}` : "没有获得徽章；重玩试试不同策略。"),
      rule("同场景 / 难度 / 种子的本地成绩"),
      record("此前最佳", view.best),
      record("上次", view.last),
      view.last ? `本局较上次 ${signed(game.score - view.last.score)} 分` : "这是本组条件下首次完成值班。",
      ...(view.newBest ? [good("本局超过了此前最佳，写入新纪录！")] : []),
      view.recordStatus ? (/失败|未保存|仅/.test(view.recordStatus) ? warn : good)(view.recordStatus) : dim("本局已结束，可查看逐轮复盘。"),
      damageLine("累计伤害", report.damages),
      "V 查看每轮操作、损害原因和实际收支。",
    ];
    footer = ["V 逐轮复盘   H/? 规则", "R 原种子重玩   N 新种子   Q / Esc 退出"];
  } else {
    body = [
      ...resourceLines,
      `备份 ${game.backup ? forecast.backupUsed ? warn("将消耗") : good("就绪") : "未就绪"}  限流 ${game.limited ? warn("开启") : "关闭"}  完成率 ${rate}`,
      rule(`[${eventLabels[game.event.kind]}] ${game.event.title}`),
      eventWarning(game.event, game.incidentHandled, game.backup),
      `现在结算：完成 ${forecast.served}/${forecast.demand} · 健康 ${game.health}→${forecast.healthAfter} · 伤害 ${forecast.damage}`,
      `${damageLine("原因")} · 收支 ${signed(forecast.income - forecast.upkeep)}${unpaid ? ` 欠费${unpaid}` : ""}`,
      ...previewLines,
      ...actions,
      view.notice ? bold(`> ${displayWidth(view.notice) > leftWidth - 2 && game.turnActions.length ? `本轮操作 ${game.turnActions.map(actionName).join(" → ")} · 已花 $${game.turnSpent} · 剩 ${game.actionsLeft} 行动` : view.notice}`) : game.turnActions.length ? `本轮操作 ${game.turnActions.map(actionName).join(" → ")} · 已花 $${game.turnSpent}` : dim("先看预览，再按 Space；1–6 立即操作，停着不扣资源。"),
      nextEvent ? `下轮预告 [${eventLabels[nextEvent.kind]}] ${nextEvent.title} · ${nextEvent.demand}请求` : "下轮预告：本轮是最后一轮，撑住就能交班。",
      dim(game.history.length ? `近轮日志 #${game.history.at(-1)!.round} 完成 ${game.history.at(-1)!.served}/${game.history.at(-1)!.demand} · 健康 -${game.history.at(-1)!.damage} · V 看详情` : "近轮日志 尚无结算；Enter 可提前结束本轮。"),
    ];
    footer = ["↑↓ 选择  Space 执行  Z 撤销  Enter 结算", "H/? 规则  V 复盘  R 重玩  N 新局  Q/Esc 退出"];
  }

  // Only start the log when at least two entries fit; a lone header reads as a glitch.
  if (!view.help && !view.review && game.history.length && bodyHeight - body.length >= 3) {
    body.push(rule("值班流水"));
    for (const round of game.history.slice().reverse()) {
      if (body.length >= bodyHeight) break;
      body.push(`#${round.round} ${round.title} · ${round.served}/${round.demand} 请求 · 健康 ${round.health}`);
    }
  }
  body = body.slice(0, bodyHeight);
  while (body.length < bodyHeight) body.push("");

  if (wide) {
    const previewShort = unavailable ? [warn(firstClause(unavailable))] : [
      `完成 ${forecast.served}→${preview.served}`,
      `健康 ${forecast.healthAfter}→${preview.healthAfter} / 预算 ${forecast.budgetAfter}→${preview.budgetAfter}`,
      `热 ${forecast.heat}→${preview.heat} / 盘 ${forecast.disk}→${preview.disk}`,
    ];
    const side = [
      rule("排班", rightWidth),
      `${scenario} / ${difficulty}`,
      rule(playing ? "下一轮预告" : "值班结束", rightWidth),
      nextEvent ? `[${eventLabels[nextEvent.kind]}] ${nextEvent.title}` : playing ? "最后一轮，准备交班。" : `${game.history.length} 轮已完成`,
      nextEvent ? `请求${nextEvent.demand} 热+${nextEvent.heat} 盘+${nextEvent.disk}` : `总完成率 ${rate}`,
      rule(playing ? "预计健康损害" : "最后一轮损害", rightWidth),
      `过载 ${forecast.damages.overload} / 过热 ${forecast.damages.heat}`,
      `磁盘 ${forecast.damages.disk} / 事故 ${forecast.damages.incident}`,
      rule("预算结算", rightWidth),
      `收入 +${forecast.income} - 维护 ${forecast.upkeep}`,
      `净 ${signed(forecast.income - forecast.upkeep)} / 结后 ${forecast.budgetAfter}${unpaid ? ` / 欠费${unpaid}` : ""}`,
      rule(playing ? `焦点 ${selected.label}` : "最后一轮实况", rightWidth),
      ...(playing ? previewShort : [`完成 ${forecast.served}/${forecast.demand}`, `健康 ${forecast.healthAfter} / 热 ${forecast.heat}`, `备份${forecast.backupUsed ? "已使用" : "未使用"} / 盘 ${forecast.disk}`]),
      rule("机房 / RACK", rightWidth),
      `运行 ${accent("█".repeat(game.servers))}${dim("·".repeat(5 - game.servers))} ${game.servers}/5`,
      `备份${game.backup ? "就绪" : "未就绪"} / 限流${game.limited ? "开启" : "关闭"}`,
    ];
    if (playing && game.history.length >= 2 && side.length < bodyHeight) {
      side.push(`健康趋势 ${accent(sparkline([...game.history.map(round => round.health), game.health]))}`);
    }
    if (nextEvent && side.length < bodyHeight) side.push(...wrapText(eventWarning(nextEvent), rightWidth));
    if (side.length < bodyHeight) side.push(...wrapText(`种子 ${game.seed}`, rightWidth));
    body = body.map((text, index) => fit(text, leftWidth) + dim(" │ ") + fit(side[index] ?? "", rightWidth));
  }

  if (view.pendingRestart && !view.help && !view.review) {
    const key = view.pendingRestart === "same" ? "R" : "N";
    const first = Math.max(0, body.length - 3);
    body[first] = warn("当前值班已有进度，重新开始会清空本局。");
    body[first + 1] = bold(`再按 ${key} 确认${key === "R" ? "原种子重玩" : "换新种子"}；Esc 取消，Q 退出。`);
    body[first + 2] = dim("等待确认期间，其他操作不会执行。");
    footer = [`${key} 确认重新开始   Esc 取消`, "Q 退出"];
  }
  return finish([...header, ...body, ...footer]);
}
