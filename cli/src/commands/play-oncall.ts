import { UsageError } from "../args.js";
import type { CommandContext } from "../context.js";
import { createOncallController } from "../games/oncall-controller.js";
import { createOncallGame, forecastOncallRound, getOncallReport, ONCALL_ACTIONS, ONCALL_RULESET, ONCALL_SCENARIOS } from "../games/oncall-engine.js";
import { ONCALL_MIN_COLUMNS, ONCALL_MIN_ROWS, renderOncallFrame } from "../games/oncall-renderer.js";
import { isBetterOncallResult, loadOncallRecords, oncallRecordKey, oncallResult, saveOncallResultOutcome } from "../games/oncall-records.js";
import type { OncallDifficulty, OncallResult, OncallScenarioId, OncallState } from "../games/oncall-types.js";
import { runTerminalSession } from "../games/terminal-session.js";

/** Beijing-time daily shift: one shared seed per calendar day, e.g. daily-2026-10-04. */
export function dailyShiftSeed(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const part = (type: string): string => parts.find(item => item.type === type)?.value ?? "";
  return `daily-${part("year")}-${part("month")}-${part("day")}`;
}

export async function runOncall(ctx: CommandContext, seed: string): Promise<void> {
  const scenario = ctx.flags.scenario ?? "welcome";
  const difficulty = ctx.flags.difficulty ?? "normal";
  if (!ONCALL_SCENARIOS.some(item => item.id === scenario)) {
    throw new UsageError("--scenario 请选择 welcome（招新）、live（直播）或 archive（资料归档）。");
  }
  if (difficulty !== "normal" && difficulty !== "hard") {
    throw new UsageError("--difficulty 请选择 normal（标准）或 hard（挑战）。");
  }
  const options = { scenario: scenario as OncallScenarioId, difficulty: difficulty as OncallDifficulty };
  if (ctx.flags.json) {
    const game = createOncallGame(seed, options);
    const { events: _futureEvents, ...initial } = game;
    ctx.out(JSON.stringify({ game: "oncall", ruleset: ONCALL_RULESET, demo: true, ...initial,
      forecast: forecastOncallRound(game), actions: ONCALL_ACTIONS, scenarios: ONCALL_SCENARIOS }, null, 2));
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY || !process.stdin.setRawMode) {
    throw new UsageError("今晚别宕机需要真实交互终端。请在 PowerShell / Windows Terminal / WSL 中运行 yuna play oncall；也可加 --json 查看初始值班状态。");
  }

  const loaded = await loadOncallRecords();
  let recordWarning = loaded.warning;
  let refresh = (): void => {};
  let pendingSaves = Promise.resolve();
  const previous = new WeakMap<OncallState, { best?: OncallResult; last?: OncallResult; newBest?: boolean }>();
  const saveMessages = new WeakMap<OncallState, string>();
  const controller = createOncallController({ seed, ...options, onResult: game => {
    // The controller supplies an isolated result snapshot. UI status belongs
    // to the stable game object displayed for this completed attempt.
    const displayedGame = controller.getState().game;
    const key = oncallRecordKey(game.seed, game.scenario, game.difficulty);
    const prior = loaded.records.get(key);
    const result = oncallResult(game);
    previous.set(displayedGame, { best: prior?.best, last: prior?.last, newBest: Boolean(prior?.best && isBetterOncallResult(result, prior.best)) });
    loaded.records.set(key, { best: isBetterOncallResult(result, prior?.best) ? result : prior!.best, last: result });
    saveMessages.set(displayedGame, "正在保存成绩…");
    pendingSaves = pendingSaves.then(async () => {
      try {
        const outcome = await saveOncallResultOutcome(game.seed, game.scenario, game.difficulty, result);
        saveMessages.set(displayedGame, outcome.status === "saved" ? "成绩已保存" : "未保存：本次成绩仅在当前会话中保留");
        if (outcome.status !== "saved") recordWarning = outcome.message;
      } catch {
        recordWarning = "本地成绩未能保存，本局仍可正常结束。";
        saveMessages.set(displayedGame, "未保存：请检查本地缓存目录");
      }
      refresh();
    });
  } });
  let columns = process.stdout.columns || 80;
  let rows = process.stdout.rows || 24;
  try {
    await runTerminalSession({
      render: (nextColumns, nextRows) => {
        columns = nextColumns;
        rows = nextRows;
        const { game, ...view } = controller.getState();
        const finished = previous.get(game);
        const records = finished ?? loaded.records.get(oncallRecordKey(game.seed, game.scenario, game.difficulty));
        return renderOncallFrame(game, columns, rows, { ...view, best: records?.best, last: records?.last,
          newBest: finished?.newBest, recordStatus: saveMessages.get(game) ?? loaded.warning });
      },
      onKey: key => controller.onKey(key, columns >= ONCALL_MIN_COLUMNS && rows >= ONCALL_MIN_ROWS),
      onReady: redraw => { refresh = redraw; },
    });
  } finally {
    await pendingSaves;
    if (recordWarning) process.stderr.write(`提示：${recordWarning}\n`);
  }
  const { game } = controller.getState();
  const outcome = game.status === "won" ? "值班完成" : game.status === "lost" ? "服务下线" : "已退出";
  const completion = game.totalDemand ? Math.round(game.totalServed / game.totalDemand * 100) : 0;
  const scenarioName = ONCALL_SCENARIOS.find(item => item.id === game.scenario)!.name;
  const grade = game.status === "playing" ? "" : ` · 评价 ${getOncallReport(game).grade}`;
  ctx.out(`今晚别宕机 · ${scenarioName}/${game.difficulty === "hard" ? "挑战" : "标准"} · ${outcome}${grade} · 已完成 ${game.history.length}/${game.totalRounds} 回合 · 请求完成率 ${completion}% · ${game.score} 分 · 局名: ${game.seed}`);
}
