/** Fictional offline operations; pure rules shared by the terminal and JSON entry. */
import type { OncallAction, OncallActionId, OncallDamage, OncallEvent, OncallForecast, OncallGameOptions, OncallReport, OncallScenario, OncallScenarioId, OncallScoreBreakdown, OncallState } from "./oncall-types.js";

export const ONCALL_RULESET = "oncall-v2";
const SURVIVAL_BONUS = 1500;
export const ONCALL_SCENARIOS: readonly OncallScenario[] = [
  { id: "welcome", name: "招新报名夜", description: "报名、抽奖与截止冲刺交替出现，适合第一次值班。" },
  { id: "live", name: "公开课直播", description: "集中观看带来更多请求和发热，注意临时故障。" },
  { id: "archive", name: "资料站上新", description: "下载流量稍缓，附件、日志与数据损坏更值得留心。" },
];
export const ONCALL_ACTIONS: readonly OncallAction[] = [
  { id: "scale", key: "1", label: "扩容", cost: 4, description: "容量 +45；每轮限一次，最多 5 台，增加发热和维护费。" },
  { id: "clean", key: "2", label: "清盘", cost: 0, description: "磁盘 -32；不能修复数据损坏事件。" },
  { id: "cool", key: "3", label: "散热", cost: 1, description: "通常温度 -30；高温事件降低散热效率。" },
  { id: "repair", key: "4", label: "修复", cost: 2, description: "健康 +22，同时解除本轮节点故障；满血也可排障。" },
  { id: "backup", key: "5", label: "备份", cost: 2, description: "抵消一次盘满或数据损坏，用后消耗，可跨轮保留。" },
  { id: "limit", key: "6", label: "限流", cost: 0, description: "本轮少接 35% 请求，减负但损失请求完成率。" },
];

type EventKind = OncallEvent["kind"];
const EVENT_TEXT: Record<OncallScenarioId, Record<EventKind, readonly [string, string]>> = {
  welcome: {
    quiet: ["摊位午休", "报名稍缓，抓紧维护、修复或为下一波做准备。"],
    traffic: ["报名链接刷屏", "活动二维码传进新群，同学们集中打开报名页。"],
    heat: ["抽奖倒计时发烫", "抽奖动画与现场热气让散热效果打折。"],
    disk: ["合照原图到了", "摄影组上传原图，报名附件和日志挤占磁盘。"],
    fault: ["签到节点掉队", "模拟节点临时故障，修复可恢复本轮容量。"],
    corruption: ["报名副本损坏", "报名副本校验失败，有效备份能挡住这次模拟事故。"],
  },
  live: {
    quiet: ["课间十分钟", "讲师休息，观众暂时离开，这是整理机器的机会。"],
    traffic: ["精彩演示被转发", "公开课链接传开，更多同学同时进入直播间。"],
    heat: ["转码间闷热", "高温降低散热效率，盯住结算预报再决定是否限流。"],
    disk: ["回放切片堆积", "视频切片和观众日志涌入，磁盘增长加快。"],
    fault: ["转码节点卡住", "临时节点故障压低直播容量，修复可以现场排障。"],
    corruption: ["回放索引损坏", "回放索引出现模拟校验事故，备份可以完整恢复。"],
  },
  archive: {
    quiet: ["下载低峰窗口", "同学们去上课了，资料站迎来短暂安静。"],
    traffic: ["复习清单上新", "新的复习清单发布，下载请求一波接一波。"],
    heat: ["压缩任务过热", "资料压缩令机房升温，散热效果暂时打折。"],
    disk: ["实验镜像入库", "一批模拟实验镜像到站，最紧张的是磁盘空间。"],
    fault: ["下载节点离队", "镜像节点出现临时故障，修复后本轮容量恢复。"],
    corruption: ["资料索引损坏", "模拟文件索引校验失败，请用备份应对，清盘无效。"],
  },
};

function randomFor(seed: string): () => number {
  let value = 2166136261;
  for (let index = 0; index < seed.length; index++) value = Math.imul(value ^ seed.charCodeAt(index), 16777619);
  return () => {
    value = (value + 0x6d2b79f5) | 0;
    let mixed = Math.imul(value ^ (value >>> 15), value | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

function createEvents(seed: string, scenario: OncallScenarioId, hard: boolean): OncallEvent[] {
  // Difficulty strengthens a reproducible story; seeds also change its event kinds and order.
  const random = randomFor(`${seed}:${scenario}`);
  const choose = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)]!;
  const firstIncident = choose<EventKind>(["fault", "corruption"]);
  const kinds: EventKind[] = ["traffic", choose(["disk", "heat", "quiet"]), firstIncident,
    choose(["traffic", "disk"]), "quiet", firstIncident === "fault" ? "corruption" : "fault",
    choose(["heat", "disk"]), "quiet", choose(["fault", "corruption", "heat", "disk"]), "traffic"];
  const curve = [70, 95, 120, 145, 105, 155, 170, 140, 185, 205];
  return kinds.map((kind, index) => {
    const [title, description] = EVENT_TEXT[scenario][kind];
    const traffic = scenario === "live" ? 14 : scenario === "archive" ? -12 : 0;
    const demand = Math.max(40, Math.round((curve[index]! + traffic + Math.floor(random() * 15) - 7) * (hard ? 1.13 : 1) * (kind === "quiet" ? 0.8 : 1)));
    return {
      id: `${scenario}-${index + 1}-${kind}`, kind, title, description, demand,
      heat: Math.max(0, (kind === "heat" ? 12 : kind === "quiet" ? -7 : 1) + (scenario === "live" ? 2 : 0) + (hard ? 2 : 0)),
      disk: Math.max(0, (kind === "disk" ? 20 : kind === "quiet" ? -4 : 3) + (scenario === "archive" ? 5 : 0) + (hard ? 2 : 0)),
      capacityPenalty: kind === "fault" ? (hard ? 60 : 45) : 0,
      threat: kind === "corruption" ? (hard ? 34 : 26) : 0,
      coolingFactor: kind === "heat" ? (hard ? 0.5 : 0.6) : 1,
    };
  });
}

export function createOncallGame(seed: string, options: OncallGameOptions = {}): OncallState {
  const normalizedSeed = String(seed).trim() || "yuna";
  const scenario = options.scenario ?? "welcome";
  const difficulty = options.difficulty ?? "normal";
  if (!ONCALL_SCENARIOS.some(item => item.id === scenario)) throw new Error("不支持的值班场景。");
  if (difficulty !== "normal" && difficulty !== "hard") throw new Error("不支持的值班难度。");
  const events = createEvents(normalizedSeed, scenario, difficulty === "hard");
  return {
    seed: normalizedSeed, scenario, difficulty, round: 1, totalRounds: events.length, status: "playing",
    health: 100, budget: 12, servers: 2, heat: 30, disk: 30, backup: false, limited: false,
    actionsLeft: 2, event: events[0]!, events, history: [], totalDemand: 0, totalServed: 0, score: 0,
    incidentHandled: false, turnActions: [], turnSpent: 0,
    message: "先看本轮事件和结算预报，再选两次行动；Enter 结算。所有事件都是离线模拟。",
  };
}

export function oncallActionUnavailable(state: OncallState, id: OncallActionId): string | undefined {
  if (state.status !== "playing") return "本局已经结束。";
  const action = ONCALL_ACTIONS.find(candidate => candidate.id === id);
  if (!action) return "没有这个行动。";
  if (state.actionsLeft <= 0) return "本轮行动已用完，按 Enter 结算。";
  if (state.budget < action.cost) return `预算不足，需要 ${action.cost} 点。`;
  if (id === "scale" && state.turnActions.includes("scale")) return "每轮最多扩容一台。";
  if (id === "scale" && state.servers >= 5) return "已经有 5 台服务器，不能继续扩容。";
  if (id === "clean" && state.disk <= 0) return "磁盘已空，无需清盘。";
  if (id === "cool" && state.heat <= 0) return "温度已降至 0。";
  if (id === "repair" && state.health >= 100 && !(state.event.kind === "fault" && !state.incidentHandled)) return "健康已满，也没有临时故障。";
  if (id === "backup" && state.backup) return "已有可用备份。";
  if (id === "limit" && state.limited) return "本轮已经限流。";
  return undefined;
}

export function applyOncallAction(state: OncallState, id: OncallActionId): OncallState {
  if (state.status !== "playing") return state;
  const unavailable = oncallActionUnavailable(state, id);
  if (unavailable) return { ...state, message: unavailable };
  const action = ONCALL_ACTIONS.find(candidate => candidate.id === id)!;
  const next = { ...state, budget: state.budget - action.cost, actionsLeft: state.actionsLeft - 1,
    turnActions: [...state.turnActions, id], turnSpent: state.turnSpent + action.cost };
  if (id === "scale") next.servers++;
  if (id === "clean") next.disk = Math.max(0, state.disk - 32);
  if (id === "cool") next.heat = Math.max(0, state.heat - Math.floor(30 * state.event.coolingFactor));
  if (id === "repair") {
    next.health = Math.min(100, state.health + 22);
    if (state.event.kind === "fault") next.incidentHandled = true;
  }
  if (id === "backup") next.backup = true;
  if (id === "limit") next.limited = true;
  next.message = `${action.label}完成${action.cost ? `，花费 ${action.cost} 点` : ""}。${next.actionsLeft ? `还可行动 ${next.actionsLeft} 次。` : "按 Enter 结算。"}`;
  if (id === "repair" && state.event.kind === "fault") next.message = `本轮故障已排除，容量恢复。${next.message}`;
  next.score = getOncallScoreBreakdown(next).total;
  return next;
}

/** Damage categories count actual health lost, in overload/heat/disk/incident order at a fatal hit. */
function actualDamage(health: number, requested: OncallDamage): OncallDamage {
  let remaining = health;
  const damages = { overload: 0, heat: 0, disk: 0, incident: 0 };
  for (const key of ["overload", "heat", "disk", "incident"] as const) {
    damages[key] = Math.min(remaining, requested[key]);
    remaining -= damages[key];
  }
  return damages;
}

export function forecastOncallRound(state: OncallState): OncallForecast {
  const demand = state.event.demand;
  const capacity = Math.max(0, 100 + (state.servers - 2) * 45 - (state.incidentHandled ? 0 : state.event.capacityPenalty));
  const admitted = state.limited ? Math.floor(demand * 0.65) : demand;
  const served = Math.min(capacity, admitted);
  const heat = Math.min(100, state.heat + 5 + state.servers * 3 + Math.floor(served / 70) + state.event.heat);
  const disk = Math.min(100, state.disk + 6 + Math.floor(served / 40) + state.event.disk);
  const corruption = state.event.kind === "corruption" && !state.incidentHandled ? state.event.threat : 0;
  const backupUsed = state.backup && (disk === 100 || corruption > 0);
  const income = 3;
  const upkeep = [0, 0, 0, 1, 2, 4][state.servers] ?? 4;
  const unpaid = Math.max(0, upkeep - state.budget - income);
  const budgetAfter = Math.max(0, state.budget + income - upkeep);
  const damages = actualDamage(state.health, {
    overload: Math.ceil(Math.max(0, admitted - capacity) / 5),
    heat: Math.ceil(Math.max(0, heat - 75) / 3),
    disk: backupUsed && disk === 100 ? 0 : Math.ceil(Math.max(0, disk - 90) / 2) + (disk === 100 ? 18 : 0),
    incident: (backupUsed ? 0 : corruption) + unpaid * 8,
  });
  const damage = Object.values(damages).reduce((sum, value) => sum + value, 0);
  const incidentResolved = (state.event.kind === "fault" && state.incidentHandled) || (state.event.kind === "corruption" && backupUsed);
  return { demand, capacity, served, heat, disk, damage, backupUsed, damages, income, upkeep, budgetAfter, unpaid,
    healthAfter: state.health - damage, incidentResolved };
}

export function getOncallScoreBreakdown(state: OncallState): OncallScoreBreakdown {
  const progress = state.history.length / state.totalRounds;
  const completion = state.totalDemand ? state.totalServed / state.totalDemand : 0;
  const service = Math.round(completion * progress * 1000);
  const survival = state.status === "won" ? SURVIVAL_BONUS : 0;
  const health = Math.round(state.health * 3 * progress);
  const economy = Math.round(Math.min(30, state.budget) * 2 * progress);
  const incidents = state.history.filter(round => round.incidentResolved).length * 35;
  return { service, survival, health, economy, incidents, total: service + survival + health + economy + incidents };
}

export function getOncallReport(state: OncallState): OncallReport {
  const scoreBreakdown = getOncallScoreBreakdown(state);
  const completion = state.totalDemand ? Math.round(state.totalServed / state.totalDemand * 100) : 0;
  const damages = { overload: 0, heat: 0, disk: 0, incident: 0 };
  for (const round of state.history) for (const key of Object.keys(damages) as Array<keyof OncallDamage>) damages[key] += round.damages[key];
  const totalDamage = Object.values(damages).reduce((sum, value) => sum + value, 0);
  const badges: string[] = [];
  if (state.status === "won") badges.push("守住十轮");
  if (state.status === "won" && completion >= 95) badges.push("服务优先");
  if (state.status === "won" && state.health >= 80) badges.push("平稳交班");
  if (state.status === "won" && totalDamage === 0) badges.push("无损交班");
  if (state.history.some(round => round.backupUsed)) badges.push("备份救场");
  if (state.history.filter(round => round.incidentResolved).length >= 2) badges.push("事故克星");
  if (state.status === "won" && state.servers <= 3) badges.push("精打细算");
  if (state.status === "won" && state.difficulty === "hard") badges.push("硬仗交班");
  const grade = state.status === "playing" ? "进行中" : state.status === "lost" ? "D"
    : scoreBreakdown.total >= 2750 ? "S" : scoreBreakdown.total >= 2550 ? "A" : scoreBreakdown.total >= 2300 ? "B" : "C";
  const wrapUps: Record<OncallScenarioId, readonly [string, string]> = {
    welcome: ["稳稳交班", "今晚守住了"],
    live: ["直播零事故", "直播平安散场"],
    archive: ["资料零丢失", "资料安然入库"],
  };
  const title = state.status === "playing" ? "值班记录" : state.status === "lost" ? "复盘后再来"
    : wrapUps[state.scenario][grade === "S" ? 0 : 1];
  const summary = `完成 ${state.history.length}/${state.totalRounds} 轮，请求完成率 ${completion}%，实际损失 ${totalDamage} 点健康。事故项含数据损坏与维护欠费；致命伤害只计实际扣血。${state.status === "lost" ? "观察主要伤害来源，调整下一班行动。" : `分数按已完成轮数折算，通关另加 ${SURVIVAL_BONUS} 分。`}`;
  return { grade, title, badges, completion, damages, scoreBreakdown, summary };
}

export function advanceOncallRound(state: OncallState): OncallState {
  if (state.status !== "playing") return state;
  const forecast = forecastOncallRound(state);
  const health = forecast.healthAfter;
  const status = health === 0 ? "lost" : state.round === state.totalRounds ? "won" : "playing";
  const unpaid = forecast.unpaid;
  const summary = `完成 ${forecast.served}/${forecast.demand} 请求，${forecast.damage ? `健康 -${forecast.damage}` : "无损交接"}${forecast.backupUsed ? "；备份已救场并消耗" : ""}${forecast.incidentResolved ? "；事件已处理" : ""}；收入 +${forecast.income}，维护 -${forecast.upkeep}${unpaid ? `，欠费 ${unpaid} 点造成健康损失` : ""}。`;
  const history = [...state.history, { ...forecast, round: state.round, title: state.event.title, health, summary,
    actions: [...state.turnActions], cost: state.turnSpent, budget: forecast.budgetAfter, healthBefore: state.health }];
  const nextRound = status === "playing" ? state.round + 1 : state.round;
  const next: OncallState = {
    ...state, round: nextRound, status, health, budget: forecast.budgetAfter, heat: forecast.heat, disk: forecast.disk,
    backup: state.backup && !forecast.backupUsed, limited: false, incidentHandled: false,
    actionsLeft: status === "playing" ? 2 : 0, turnActions: [], turnSpent: 0,
    event: state.events[nextRound - 1]!, history, totalDemand: state.totalDemand + forecast.demand, totalServed: state.totalServed + forecast.served,
    message: status === "won" ? "十轮守住了，交班成功！打开复盘看看你的值班风格。"
      : status === "lost" ? `服务在第 ${state.round} 轮倒下了。打开复盘，看看最先失守的是哪一项。`
      : `第 ${state.round} 轮：${summary}`,
  };
  next.score = getOncallScoreBreakdown(next).total;
  return next;
}
