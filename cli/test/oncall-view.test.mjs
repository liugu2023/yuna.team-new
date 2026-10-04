import assert from "node:assert/strict";
import test from "node:test";
import { createOncallController } from "../dist/games/oncall-controller.js";
import { createOncallGame, advanceOncallRound, applyOncallAction, forecastOncallRound, getOncallScoreBreakdown, oncallActionUnavailable, ONCALL_ACTIONS, ONCALL_SCENARIOS } from "../dist/games/oncall-engine.js";
import { ONCALL_MIN_COLUMNS, ONCALL_MIN_ROWS, renderOncallFrame } from "../dist/games/oncall-renderer.js";
import { displayWidth, stripAnsi } from "../dist/ui.js";

const press = (controller, name, extra = {}, fits = true) => controller.onKey({ name, ...extra }, fits);
const finishShift = controller => {
  for (let turn = 0; turn < 10 && controller.getState().game.status === "playing"; turn++) press(controller, "return");
  assert.notEqual(controller.getState().game.status, "playing");
};

test("selection is free, actions spend immediately, and only Enter settles", () => {
  const controller = createOncallController({ seed: "yuna" });
  const initial = structuredClone(controller.getState().game);
  press(controller, "down");
  assert.equal(controller.getState().selectedAction, "clean");
  assert.deepEqual(controller.getState().game, initial);
  press(controller, "space");
  assert.deepEqual(controller.getState().game, applyOncallAction(initial, "clean"));
  controller.onKey({ sequence: "3" });
  const exhausted = structuredClone(controller.getState().game);
  assert.equal(exhausted.actionsLeft, 0);
  assert.equal(exhausted.round, 1);
  assert.equal(exhausted.history.length, 0);
  press(controller, "1");
  assert.equal(controller.getState().game.budget, exhausted.budget);
  assert.equal(controller.getState().game.servers, exhausted.servers);
  const expected = advanceOncallRound(controller.getState().game);
  press(controller, "return");
  assert.deepEqual(controller.getState().game, expected);
  const unused = controller.getState().game;
  assert.equal(unused.actionsLeft, 2);
  press(controller, "enter");
  assert.deepEqual(controller.getState().game, advanceOncallRound(unused));
});

test("undo restores only effective actions from the current round", () => {
  const results = [];
  const controller = createOncallController({ seed: "yuna", onResult: game => results.push(game) });
  const initial = structuredClone(controller.getState().game);
  press(controller, "2");
  const once = structuredClone(controller.getState().game);
  press(controller, "3");
  press(controller, "1"); // unavailable; must not create an undo entry
  press(controller, "z");
  assert.deepEqual(controller.getState().game, once);
  press(controller, "z");
  assert.deepEqual(controller.getState().game, initial);
  press(controller, "z");
  assert.deepEqual(controller.getState().game, initial);
  assert.match(controller.getState().notice, /没有可撤销/);
  press(controller, "2");
  press(controller, "return");
  const settled = structuredClone(controller.getState().game);
  press(controller, "z");
  assert.deepEqual(controller.getState().game, settled);
  assert.equal(results.length, 0);
});

test("overlays, tiny terminals and modified keys cannot spend or settle", () => {
  const controller = createOncallController({ seed: "yuna", nextSeed: () => "next" });
  const initial = structuredClone(controller.getState().game);
  for (const name of ["1", "return", "space", "z", "r", "n", "q", "h", "v"]) {
    assert.equal(press(controller, name, { ctrl: true }), undefined);
    assert.equal(press(controller, name, { meta: true }), undefined);
  }
  for (const name of ["w", "7", "f1"]) press(controller, name);
  for (const name of ["1", "2", "3", "return", "space", "z", "r", "n"]) press(controller, name, {}, false);
  assert.deepEqual(controller.getState().game, initial);
  controller.onKey({ sequence: "?" });
  assert.equal(controller.getState().help, true);
  for (const name of ["1", "6", "return", "space", "z", "r", "n"]) press(controller, name);
  for (let page = 1; page <= 4; page++) {
    press(controller, "right");
    assert.equal(controller.getState().helpPage, page % 4);
  }
  assert.deepEqual(controller.getState().game, initial);
  press(controller, "escape");
  assert.equal(controller.getState().help, false);
  assert.equal(press(controller, "q", {}, false), "exit");
  assert.equal(press(controller, "escape"), "exit");
});

test("review browses every completed round without changing play and returns through help", () => {
  const controller = createOncallController({ seed: "yuna" });
  press(controller, "v");
  assert.equal(controller.getState().review, false);
  assert.match(controller.getState().notice, /还没有/);
  for (let turn = 0; turn < 3; turn++) press(controller, "return");
  const before = structuredClone(controller.getState().game);
  assert.equal(before.history.length, 3);
  press(controller, "v");
  assert.equal(controller.getState().reviewIndex, 2);
  for (const name of ["1", "6", "space", "return", "z", "r", "n"]) press(controller, name);
  press(controller, "left");
  assert.equal(controller.getState().reviewIndex, 1);
  press(controller, "up");
  press(controller, "up");
  assert.equal(controller.getState().reviewIndex, 0);
  press(controller, "h");
  press(controller, "right");
  press(controller, "escape");
  assert.equal(controller.getState().review, true);
  assert.equal(controller.getState().reviewIndex, 0);
  press(controller, "down");
  press(controller, "right");
  press(controller, "right");
  assert.equal(controller.getState().reviewIndex, 2);
  press(controller, "v");
  assert.equal(controller.getState().review, false);
  assert.deepEqual(controller.getState().game, before);
});

test("R and N require the same confirmation key with progress and preserve scenario/difficulty", () => {
  let seeds = 0;
  const controller = createOncallController({ seed: "yuna", scenario: "archive", difficulty: "hard", nextSeed: () => { seeds++; return "night-two"; } });
  const initial = structuredClone(controller.getState().game);
  press(controller, "2");
  const progressed = structuredClone(controller.getState().game);
  press(controller, "r");
  assert.equal(controller.getState().pendingRestart, "same");
  for (const name of ["1", "return", "space", "z"]) press(controller, name);
  assert.deepEqual(controller.getState().game, progressed);
  press(controller, "n");
  assert.equal(controller.getState().pendingRestart, "new");
  assert.equal(seeds, 0);
  press(controller, "n", {}, false);
  assert.equal(seeds, 0);
  press(controller, "escape");
  assert.equal(controller.getState().pendingRestart, undefined);
  press(controller, "r");
  press(controller, "r");
  assert.deepEqual(controller.getState().game, initial);
  assert.equal(controller.getState().notice, undefined);
  assert.equal(controller.getState().selectedAction, "scale");
  press(controller, "n"); // A fresh shift can restart without confirmation.
  assert.equal(seeds, 1);
  assert.deepEqual(controller.getState().game, createOncallGame("night-two", { scenario: "archive", difficulty: "hard" }));
});

test("only a finished shift emits one result, never undo/review/quit/replay confirmation", () => {
  const results = [];
  const controller = createOncallController({ seed: "yuna", onResult: game => results.push(game) });
  finishShift(controller);
  const ended = structuredClone(controller.getState().game);
  assert.equal(results.length, 1);
  assert.deepEqual(results[0], ended);
  results[0].health = 999; // The callback receives an isolated result snapshot.
  for (const name of ["1", "2", "3", "4", "5", "6", "return", "z"]) press(controller, name);
  press(controller, "v");
  press(controller, "left");
  press(controller, "escape");
  assert.deepEqual(controller.getState().game, ended);
  press(controller, "r");
  assert.equal(results.length, 1);
  press(controller, "r");
  finishShift(controller);
  assert.equal(results.length, 2);
  assert.equal(press(controller, "q"), "exit");
  const unfinished = createOncallController({ seed: "yuna", onResult: game => results.push(game) });
  press(unfinished, "2");
  press(unfinished, "q");
  assert.equal(results.length, 2);
  const throwing = createOncallController({ seed: "yuna", onResult: () => { throw new Error("disk full"); } });
  assert.doesNotThrow(() => finishShift(throwing));
});

test("the coffee break never spends resources, clears confirmation or outlives the shift", () => {
  const controller = createOncallController({ seed: "yuna" });
  const initial = structuredClone(controller.getState().game);
  press(controller, "c");
  const first = controller.getState().notice;
  assert.ok(first && /咖啡|泡面|机柜|监控/u.test(first));
  assert.deepEqual(controller.getState().game, initial);
  press(controller, "c");
  assert.notEqual(controller.getState().notice, first);
  press(controller, "2");
  const progressed = structuredClone(controller.getState().game);
  press(controller, "r");
  assert.equal(controller.getState().pendingRestart, "same");
  press(controller, "c");
  assert.equal(controller.getState().pendingRestart, "same");
  assert.deepEqual(controller.getState().game, progressed);
  press(controller, "escape");
  assert.equal(press(controller, "c", { ctrl: true }), undefined);
  finishShift(controller);
  const ended = structuredClone(controller.getState().game);
  press(controller, "c");
  assert.deepEqual(controller.getState().game, ended);
});

const sizes = [[64, 24], [80, 24], [100, 24], [120, 40], [180, 60]];
const frameAt = (game, columns, rows, view = {}) => renderOncallFrame(game, columns, rows, { ...view, color: false });
const checkFit = (game, columns, rows, view = {}) => {
  const before = structuredClone(game);
  const plain = frameAt(game, columns, rows, view);
  const colored = renderOncallFrame(game, columns, rows, { ...view, color: true });
  assert.equal(stripAnsi(colored), plain);
  assert.ok(!plain.includes("\x1b["));
  const lines = plain.split("\n");
  assert.equal(lines.length, rows - 1);
  for (const line of lines) assert.equal(displayWidth(line), columns - 1, `${columns}x${rows}: ${line}`);
  assert.match(lines.at(-1), /Q.*退出/);
  assert.deepEqual(game, before);
  return plain;
};

test("all scenes keep resources, thresholds, six costs and accurate preview visible", () => {
  assert.equal(ONCALL_MIN_COLUMNS, 64);
  assert.equal(ONCALL_MIN_ROWS, 24);
  for (const scenario of ONCALL_SCENARIOS) {
    for (const difficulty of ["normal", "hard"]) {
      const initial = createOncallGame("yuna", { scenario: scenario.id, difficulty });
      const states = [initial, advanceOncallRound(initial), { ...initial, health: 14, heat: 99, disk: 99, budget: 0 }, { ...initial, actionsLeft: 0 }];
      const best = { won: true, score: 4321, completedRounds: 10, totalDemand: 1000, totalServed: 960, health: 90, budget: 6 };
      for (const game of states) for (const [columns, rows] of sizes) {
        const plain = checkFit(game, columns, rows, { best });
        for (const text of ["健康", "预算", "行动", "得分", "并发", "容量", "服务器", ">75", ">90", "备份", "限流", "完成率", "现在结算", "Enter", "Space", "Z 撤销", "近轮日志", "下轮预告"]) assert.ok(plain.includes(text), text);
        assert.ok(plain.includes("最佳 4321"), "best chip");
        assert.ok(plain.includes(game.event.title));
        for (const action of ONCALL_ACTIONS) assert.ok(plain.includes(`[${action.key}] ${action.label} $${action.cost}`));
        const forecast = forecastOncallRound(game);
        assert.ok(plain.includes(`完成 ${forecast.served}/${forecast.demand}`));
        assert.ok(plain.includes(`健康 ${game.health}→${forecast.healthAfter}`));
        if (columns >= 100) for (const text of ["机房 / RACK", "运行", "预计健康损害", "预算结算", "焦点", scenario.name]) assert.ok(plain.includes(text), text);
        for (const line of plain.split("\n").slice(2)) assert.ok(!line.includes("…"), `decision truncated at ${columns}x${rows}: ${line}`);
      }
    }
  }
});

test("wide shifts show a live health trend, and each scenario keeps its own accent", () => {
  let game = createOncallGame("yuna");
  game = advanceOncallRound(advanceOncallRound(game));
  const wide = frameAt(game, 120, 40);
  assert.match(wide, /健康趋势 [▁▂▃▄▅▆▇█]{3}/u);
  const welcome = renderOncallFrame(createOncallGame("yuna"), 80, 24, { color: true });
  const live = renderOncallFrame(createOncallGame("yuna", { scenario: "live" }), 80, 24, { color: true });
  const archive = renderOncallFrame(createOncallGame("yuna", { scenario: "archive" }), 80, 24, { color: true });
  assert.ok(welcome.includes("\x1b[1;36m") && live.includes("\x1b[1;35m") && archive.includes("\x1b[1;34m"));
  assert.ok(!welcome.includes("\x1b[1;35m") && !live.includes("\x1b[1;36m"));
});

test("each selected action previews engine outcomes, including incident protection", () => {
  const initial = createOncallGame("yuna");
  for (const event of initial.events) {
    const game = { ...initial, event, heat: 70, disk: 89, health: 61, budget: 20 };
    for (const selectedAction of ONCALL_ACTIONS.map(action => action.id)) {
      const frame = checkFit(game, 64, 24, { selectedAction });
      if (oncallActionUnavailable(game, selectedAction)) continue;
      const before = forecastOncallRound(game);
      const after = forecastOncallRound(applyOncallAction(game, selectedAction));
      assert.ok(frame.includes(`完成 ${before.served}→${after.served}`));
      assert.ok(frame.includes(`健康 ${before.healthAfter}→${after.healthAfter}`));
      assert.ok(frame.includes(`预算 ${before.budgetAfter}→${after.budgetAfter}`));
      assert.ok(frame.includes(`热 ${before.heat}→${after.heat}`));
      assert.ok(frame.includes(`盘 ${before.disk}→${after.disk}`));
      for (const line of frame.split("\n").slice(2)) assert.ok(!line.includes("…"), line);
    }
  }
});

test("four help pages preserve every rule and complete action description at minimum size", () => {
  const game = createOncallGame("yuna");
  for (const [columns, rows] of sizes) {
    const pages = [0, 1, 2, 3].map(helpPage => checkFit(game, columns, rows, { help: true, helpPage }));
    const all = pages.join("\n");
    for (const text of ["纯回合制", "停着不扣资源", "每轮 2 次行动", "Enter", "Z 撤销", "10 轮", "限流", "扩容", "备份保护 1 次", "只有备份能处理", "每差 $1 扣 8", "H / ? / Esc", "同一场景"]) assert.ok(all.includes(text), text);
    for (const action of ONCALL_ACTIONS) assert.ok(pages[1].includes(`[${action.key}] ${action.label} $${action.cost}`));
    if (columns < 100) for (const action of ONCALL_ACTIONS) assert.ok(pages[1].replace(/\s/g, "").includes(action.description.replace(/\s/g, "")), action.description);
    for (const page of pages) for (const line of page.split("\n").slice(2)) assert.ok(!line.includes("…"), line);
    assert.ok(pages[1].includes("先比较结后健康"));
    assert.ok(pages[2].includes("V 逐轮查看"));
    assert.ok(pages[3].includes("下一轮预告只显示事件信息"));
  }
});

test("results and all review pages retain report, score, history and save feedback", () => {
  const controller = createOncallController({ seed: "yuna" });
  finishShift(controller);
  const ended = controller.getState().game;
  const previous = { won: true, score: ended.score + 10, completedRounds: 10, totalDemand: 1000, totalServed: 970, health: 45, budget: 3 };
  for (const [columns, rows] of sizes) {
    const frame = checkFit(ended, columns, rows, { best: previous, last: previous, recordStatus: "保存失败，本局成绩仅在本次保留" });
    for (const text of ["交班报告", "请求完成率", "分数组成", "请求服务", "存活", "经济", "事故处理", "此前最佳", "上次", "本局较上次 -10 分", "保存失败", "健康曲线", "V 逐轮复盘"]) assert.ok(frame.includes(text), text);
    assert.match(frame, /健康曲线 [▁▂▃▄▅▆▇█]+/u);
    assert.ok(frame.includes(`得分 ${getOncallScoreBreakdown(ended).total}`));
    const recordFrame = checkFit(ended, columns, rows, { best: previous, last: previous, newBest: true, recordStatus: "成绩已保存" });
    assert.ok(recordFrame.includes("写入新纪录"));
    assert.doesNotMatch(frame, /现在结算|预计健康损害/);
    for (let reviewIndex = 0; reviewIndex < ended.history.length; reviewIndex++) {
      const review = checkFit(ended, columns, rows, { review: true, reviewIndex });
      const round = ended.history[reviewIndex];
      assert.ok(review.includes(`逐轮复盘 ${reviewIndex + 1}/${ended.history.length}`));
      assert.ok(review.includes(round.title));
      for (const text of ["操作", "伤害来源", "过载", "事故", "收入", "维护", "结后预算", "V / Esc 返回"]) assert.ok(review.includes(text), text);
      assert.ok(review.includes(`完成 ${round.served}/${round.demand} 请求`));
      for (const line of review.split("\n").slice(2)) assert.ok(!line.includes("…"), line);
    }
    const confirm = checkFit(ended, columns, rows, { pendingRestart: "same" });
    assert.match(confirm, /再按 R 确认/);
    assert.match(confirm, /Esc 取消/);
  }
});

test("undersized screens pause and always retain an exit instruction", () => {
  for (const [columns, rows] of [[63, 24], [64, 23], [30, 8], [8, 3], [2, 2]]) {
    const frame = frameAt(createOncallGame("yuna"), columns, rows);
    assert.equal(frame.split("\n").length, rows - 1);
    assert.ok(frame.split("\n").every(line => displayWidth(line) === columns - 1));
    assert.match(frame, /Q/);
    assert.doesNotMatch(frame, /Enter|RACK/);
  }
});

test("current incident and upkeep warnings describe the state after actions", () => {
  const initial = createOncallGame("yuna");
  const fault = initial.events.find(event => event.kind === "fault");
  const corruption = initial.events.find(event => event.kind === "corruption");
  assert.ok(fault);
  assert.ok(corruption);
  const repaired = applyOncallAction({ ...initial, event: fault }, "repair");
  const protectedGame = applyOncallAction({ ...initial, event: corruption }, "backup");
  const unpaid = { ...initial, servers: 5, budget: 0 };
  for (const [columns, rows] of sizes) {
    const repairedFrame = checkFit(repaired, columns, rows, { notice: repaired.message });
    assert.match(repairedFrame, /故障已处理，本轮容量已恢复/);
    assert.doesNotMatch(repairedFrame.split("\n").slice(0, 10).join("\n"), /容量减少/);
    assert.match(checkFit(protectedGame, columns, rows), /已有备份，结算时抵挡并消耗/);
    assert.match(checkFit(unpaid, columns, rows), /欠费1/);
    const settled = advanceOncallRound(unpaid);
    const review = checkFit(settled, columns, rows, { review: true, reviewIndex: 0 });
    assert.match(review, /欠费 1 点/);
    assert.match(review, /造成健康/);
  }
});
