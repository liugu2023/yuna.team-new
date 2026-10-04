import { randomBytes } from "node:crypto";
import { ONCALL_ACTIONS, advanceOncallRound, applyOncallAction, createOncallGame } from "./oncall-engine.js";
import type { OncallActionId, OncallGameOptions, OncallState, OncallView } from "./oncall-types.js";
import type { TerminalKey } from "./terminal-session.js";

export interface OncallControllerOptions extends OncallGameOptions {
  seed: string;
  nextSeed?: () => string;
  onResult?: (game: OncallState) => void;
}

export interface OncallControllerState extends OncallView {
  game: OncallState;
  help: boolean;
  helpPage: number;
  selectedAction: OncallActionId;
  review: boolean;
  reviewIndex: number;
}

/** Purely decorative; a coffee break never spends resources, score or actions. */
const COFFEE_BREAKS = [
  "你接了杯咖啡。机房没有任何变化，但它很感激。",
  "泡面计时器还没响，服务继续撑着。",
  "你沿着机柜走了一圈，指示灯还在闪。",
  "看了一眼监控大屏，一切都在离线模拟里。",
];

/** Input and undo are session concerns; the engine remains a pure turn reducer. */
export function createOncallController(options: OncallControllerOptions) {
  let game = createOncallGame(options.seed, options);
  let help = false;
  let helpPage = 0;
  let selectedAction: OncallActionId = ONCALL_ACTIONS[0]!.id;
  let review = false;
  let reviewIndex = 0;
  let pendingRestart: "same" | "new" | undefined;
  let notice: string | undefined;
  let emittedResult = false;
  let coffeeIndex = 0;
  const undo: OncallState[] = [];
  const nextSeed = options.nextSeed ?? (() => randomBytes(3).toString("hex"));

  const restart = (kind: "same" | "new"): void => {
    game = createOncallGame(kind === "same" ? game.seed : nextSeed(), { scenario: game.scenario, difficulty: game.difficulty });
    help = false;
    helpPage = 0;
    review = false;
    reviewIndex = 0;
    selectedAction = ONCALL_ACTIONS[0]!.id;
    pendingRestart = undefined;
    notice = undefined;
    emittedResult = false;
    undo.length = 0;
  };
  const act = (id: OncallActionId): void => {
    selectedAction = id;
    const next = applyOncallAction(game, id);
    if (next.actionsLeft < game.actionsLeft) undo.push(game);
    game = next;
    notice = next.message;
  };
  const settle = (): void => {
    game = advanceOncallRound(game);
    undo.length = 0;
    notice = undefined;
    if (game.status !== "playing" && !emittedResult) {
      emittedResult = true;
      try {
        void Promise.resolve(options.onResult?.(structuredClone(game))).catch(() => {});
      } catch { /* A failed result writer must not interrupt the completed shift. */ }
    }
  };

  return {
    getState(): OncallControllerState {
      return { game, help, helpPage, selectedAction, review, reviewIndex, pendingRestart, notice };
    },
    onKey(key: TerminalKey, fits = true): "exit" | void {
      if (key.ctrl || key.meta) return;
      const name = key.name?.toLowerCase() ?? key.sequence?.toLowerCase();
      if (name === "q") return "exit";
      if (name === "escape") {
        if (help) help = false;
        else if (review) review = false;
        else if (pendingRestart) { pendingRestart = undefined; notice = "已取消重新开始。"; }
        else return "exit";
        return;
      }
      if (name === "h" || name === "?" || key.sequence === "?") {
        if (!help) helpPage = 0;
        help = !help;
        pendingRestart = undefined;
        return;
      }
      if (help) {
        if (name === "right" || name === "down") helpPage = (helpPage + 1) % 4;
        if (name === "left" || name === "up") helpPage = (helpPage + 3) % 4;
        return;
      }
      if (review) {
        if (name === "v") review = false;
        if (name === "right" || name === "down") reviewIndex = Math.min(game.history.length - 1, reviewIndex + 1);
        if (name === "left" || name === "up") reviewIndex = Math.max(0, reviewIndex - 1);
        return;
      }
      if (name === "v") {
        pendingRestart = undefined;
        if (game.history.length) { review = true; reviewIndex = game.history.length - 1; }
        else notice = "还没有已完成的轮次，Enter 结算后可复盘。";
        return;
      }
      // A resize never consumes actions, clears a shift or confirms a restart.
      if (!fits) return;
      const restartKey = name === "r" ? "same" : name === "n" ? "new" : undefined;
      if (pendingRestart) {
        if (restartKey === pendingRestart) restart(pendingRestart);
        else if (restartKey) pendingRestart = restartKey;
        return;
      }
      if (restartKey) {
        if (game.history.length || game.turnActions.length) pendingRestart = restartKey;
        else restart(restartKey);
        return;
      }
      if (game.status !== "playing") return;
      if (name === "c") {
        notice = COFFEE_BREAKS[coffeeIndex++ % COFFEE_BREAKS.length]!;
        return;
      }
      if (name === "up" || name === "down") {
        const selected = ONCALL_ACTIONS.findIndex(action => action.id === selectedAction);
        selectedAction = ONCALL_ACTIONS[(selected + (name === "up" ? 5 : 1)) % ONCALL_ACTIONS.length]!.id;
        notice = undefined;
        return;
      }
      if (name === "z") {
        const previous = undo.pop();
        if (previous) { game = previous; notice = "已撤销最近一次操作，预算与行动已恢复。"; }
        else notice = "本回合没有可撤销的操作；已结算轮次不能撤销。";
        return;
      }
      if (name === "return" || name === "enter" || name === "\r" || name === "\n") {
        settle();
        return;
      }
      if (name === "space" || name === " ") { act(selectedAction); return; }
      const action = ONCALL_ACTIONS.find(item => item.key === name);
      if (action) act(action.id);
    },
  };
}
