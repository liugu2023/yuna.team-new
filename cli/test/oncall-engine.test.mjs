import assert from "node:assert/strict";
import test from "node:test";
import { ONCALL_RULESET, ONCALL_ACTIONS, ONCALL_SCENARIOS, createOncallGame, applyOncallAction,
  advanceOncallRound, forecastOncallRound, oncallActionUnavailable, getOncallReport, getOncallScoreBreakdown,
} from "../dist/games/oncall-engine.js";

const sum = values => Object.values(values).reduce((total, value) => total + value, 0);
function freeze(value) {
  for (const child of Object.values(value)) if (child && typeof child === "object") freeze(child);
  return Object.freeze(value);
}
function fixture(overrides = {}, event = {}) {
  const state = createOncallGame("fixture");
  return { ...state, ...overrides, event: { ...state.event, kind: "traffic", demand: 75,
    heat: 0, disk: 0, capacityPenalty: 0, threat: 0, coolingFactor: 1, ...event } };
}

// An explainable policy: handle the named incident first, then the forecast's risks.
// Buy a third/fourth server only when needed; a three-server policy uses more limiting.
function adaptiveAction(state, target = 4) {
  const forecast = forecastOncallRound(state);
  const available = id => !oncallActionUnavailable(state, id);
  if (state.event.kind === "fault" && !state.incidentHandled && available("repair")) return "repair";
  if (state.event.kind === "corruption" && !state.backup && available("backup")) return "backup";
  if (forecast.disk > 90 && available("clean")) return "clean";
  if (forecast.heat > 75 && available("cool")) return "cool";
  if (state.servers < target && forecast.capacity < state.event.demand && state.budget >= 6 && available("scale")) return "scale";
  if (state.health <= 75 && available("repair")) return "repair";
  if (forecast.damages.overload > 0 && available("limit")) return "limit";
  if (forecast.heat > 55 && available("cool")) return "cool";
  if (forecast.disk > 50 && available("clean")) return "clean";
  return undefined;
}
function rushAction(state) {
  if (state.servers < 5 && !state.turnActions.includes("scale")) return "scale";
  return state.actionsLeft === 2 ? "cool" : "clean";
}
function play(seed, options = {}, policy = adaptiveAction) {
  let state = createOncallGame(seed, options);
  while (state.status === "playing") {
    for (let action = 0; action < 2; action++) {
      const id = policy(state);
      if (!id) break;
      state = applyOncallAction(state, id);
      assert.equal(state.score, getOncallScoreBreakdown(state).total);
    }
    state = advanceOncallRound(state);
  }
  return state;
}

test("scenario, seed and difficulty reproduce an event story with calm windows and varied kinds", () => {
  assert.equal(ONCALL_RULESET, "oncall-v2");
  assert.deepEqual(ONCALL_SCENARIOS.map(item => item.id), ["welcome", "live", "archive"]);
  const stories = new Set();
  const kinds = new Set();
  for (const scenario of ONCALL_SCENARIOS) {
    for (let seed = 0; seed < 30; seed++) {
      const options = { scenario: scenario.id, difficulty: "normal" };
      const initial = createOncallGame(`story-${seed}`, options);
      assert.deepEqual(initial, createOncallGame(`story-${seed}`, options));
      assert.equal(initial.events.length, 10);
      assert.equal(initial.events[0].kind, "traffic");
      assert.ok(initial.events.slice(3, 8).some(event => event.kind === "quiet"));
      assert.ok(initial.events[9].demand > initial.events[0].demand);
      assert.equal(new Set(initial.events.map(event => event.id)).size, 10);
      stories.add(initial.events.map(event => event.kind).join(","));
      initial.events.forEach(event => kinds.add(event.kind));
      const hard = createOncallGame(`story-${seed}`, { ...options, difficulty: "hard" });
      assert.deepEqual(hard.events.map(event => event.kind), initial.events.map(event => event.kind));
      assert.ok(hard.events.every((event, index) => event.demand >= initial.events[index].demand));
      assert.ok(hard.events.some((event, index) => event.threat > initial.events[index].threat));
    }
  }
  assert.ok(stories.size > 10, "seeds must change event types/order, not only their numbers");
  assert.deepEqual([...kinds].sort(), ["corruption", "disk", "fault", "heat", "quiet", "traffic"]);
  assert.throws(() => createOncallGame("x", { scenario: "missing" }), /场景/);
  assert.throws(() => createOncallGame("x", { difficulty: "missing" }), /难度/);
});

test("all transitions, forecasts and reports accept frozen state without rewriting snapshots", () => {
  const initial = freeze(createOncallGame("immutable"));
  const saved = JSON.stringify(initial);
  const expanded = freeze(applyOncallAction(initial, "scale"));
  const forecast = forecastOncallRound(expanded);
  const settled = freeze(advanceOncallRound(expanded));
  getOncallReport(settled);
  getOncallScoreBreakdown(settled);
  assert.equal(JSON.stringify(initial), saved);
  assert.equal(initial.history.length, 0);
  assert.equal(initial.turnActions.length, 0);
  assert.equal(expanded.history.length, 0);
  assert.equal(settled.history[0].served, forecast.served);
  assert.notEqual(settled.history, initial.history);
  assert.deepEqual(settled.history[0].actions, ["scale"]);
});

test("actions spend their costs, allow one expansion per round, and require explicit settlement", () => {
  assert.deepEqual(ONCALL_ACTIONS.map(({ key, cost }) => [key, cost]), [["1", 4], ["2", 0], ["3", 1], ["4", 2], ["5", 2], ["6", 0]]);
  const initial = createOncallGame("yuna");
  let state = applyOncallAction(initial, "scale");
  assert.equal(state.budget, initial.budget - 4);
  assert.equal(state.servers, 3);
  assert.equal(state.actionsLeft, 1);
  assert.match(oncallActionUnavailable(state, "scale"), /每轮/);
  const twice = applyOncallAction(state, "scale");
  assert.deepEqual({ ...twice, message: state.message }, state);
  state = applyOncallAction(state, "cool");
  assert.equal(state.actionsLeft, 0);
  assert.equal(state.round, 1);
  assert.equal(state.history.length, 0);
  assert.deepEqual(state.turnActions, ["scale", "cool"]);
  assert.equal(state.turnSpent, 5);
  assert.equal(state.score, 0);
  const forecast = forecastOncallRound(state);
  state = advanceOncallRound(state);
  assert.equal(state.round, 2);
  assert.equal(state.actionsLeft, 2);
  assert.deepEqual(state.turnActions, []);
  assert.equal(state.turnSpent, 0);
  assert.equal(state.budget, forecast.budgetAfter);
  assert.equal(state.history[0].cost, 5);
});

test("ineffective and repeated actions never consume AP, money or award points", () => {
  for (const [state, id] of [
    [fixture(), "repair"], [fixture({ budget: 0 }), "scale"], [fixture({ servers: 5 }), "scale"],
    [fixture({ heat: 0 }), "cool"], [fixture({ disk: 0 }), "clean"],
    [fixture({ backup: true }), "backup"], [fixture({ limited: true }), "limit"],
  ]) {
    assert.equal(typeof oncallActionUnavailable(state, id), "string");
    let next = state;
    for (let repeat = 0; repeat < 20; repeat++) next = applyOncallAction(next, id);
    assert.deepEqual({ ...next, message: state.message }, state);
  }
  const cleared = applyOncallAction(fixture(), "clean");
  assert.equal(cleared.disk, 0);
  assert.equal(applyOncallAction(cleared, "clean").actionsLeft, cleared.actionsLeft);
  assert.equal(applyOncallAction(fixture({ health: 90 }), "repair").health, 100);
});

test("full-health repairs restore fault capacity and only last for the current event", () => {
  const fault = fixture({}, { kind: "fault", capacityPenalty: 45 });
  assert.ok(forecastOncallRound(fault).capacity < 100);
  assert.equal(oncallActionUnavailable(fault, "repair"), undefined);
  const fixed = applyOncallAction(fault, "repair");
  assert.equal(fixed.health, 100);
  assert.equal(fixed.incidentHandled, true);
  assert.equal(forecastOncallRound(fixed).capacity, 100);
  assert.equal(forecastOncallRound(fixed).incidentResolved, true);
  assert.equal(typeof oncallActionUnavailable(fixed, "repair"), "string");
  const settled = advanceOncallRound(fixed);
  assert.equal(settled.incidentHandled, false);
  assert.equal(settled.history[0].incidentResolved, true);
  assert.equal(forecastOncallRound(applyOncallAction(fault, "backup")).capacity, forecastOncallRound(fault).capacity);
});

test("backup counters corruption and disk-full damage once, while cleaning cannot cure corruption", () => {
  const incident = fixture({ disk: 99 }, { kind: "corruption", threat: 26 });
  assert.ok(forecastOncallRound(applyOncallAction(incident, "clean")).damages.incident > 0);
  assert.equal(forecastOncallRound(applyOncallAction(incident, "repair")).incidentResolved, false);
  const backed = applyOncallAction(incident, "backup");
  const predicted = forecastOncallRound(backed);
  assert.equal(predicted.backupUsed, true);
  assert.equal(predicted.incidentResolved, true);
  assert.equal(predicted.damages.disk, 0);
  assert.equal(predicted.damages.incident, 0);
  const consumed = advanceOncallRound(backed);
  assert.equal(consumed.backup, false);
  assert.equal(consumed.disk, 100);
  const safe = applyOncallAction(fixture(), "backup");
  assert.equal(forecastOncallRound(safe).backupUsed, false);
  assert.equal(advanceOncallRound(safe).backup, true);
  const overheated = { ...backed, heat: 100 };
  assert.ok(forecastOncallRound(overheated).damages.heat > 0, "a backup does not cool servers");
});

test("heat events reduce cooling effectiveness and server maintenance creates real debt pressure", () => {
  const normal = applyOncallAction(fixture({ heat: 80 }), "cool");
  const hot = applyOncallAction(fixture({ heat: 80 }, { kind: "heat", coolingFactor: 0.5 }), "cool");
  assert.ok(hot.heat > normal.heat);
  const small = forecastOncallRound(fixture({ servers: 3, budget: 0, heat: 0, disk: 0 }));
  const largeState = fixture({ servers: 5, budget: 0, heat: 0, disk: 0 });
  const large = forecastOncallRound(largeState);
  assert.ok(large.upkeep > large.income);
  assert.ok(small.upkeep < small.income);
  assert.equal(large.budgetAfter, 0);
  assert.equal(large.damages.incident, (large.upkeep - large.income) * 8);
  assert.equal(large.healthAfter, largeState.health - large.damage);
  assert.match(advanceOncallRound(largeState).history[0].summary, /欠费/);
  assert.equal(forecastOncallRound({ ...largeState, backup: true }).damages.incident, large.damages.incident);
});

test("limiting reduces service score and current overload, then resets at the next round", () => {
  const initial = fixture();
  const limited = applyOncallAction(initial, "limit");
  assert.equal(limited.budget, initial.budget);
  assert.equal(forecastOncallRound(limited).served, Math.floor(initial.event.demand * 0.65));
  const normal = advanceOncallRound(initial), settled = advanceOncallRound(limited);
  assert.equal(settled.limited, false);
  assert.equal(settled.totalDemand, normal.totalDemand);
  assert.ok(settled.totalServed < normal.totalServed);
  assert.ok(getOncallScoreBreakdown(settled).service < getOncallScoreBreakdown(normal).service);
  const overload = fixture({}, { demand: 150 });
  assert.ok(forecastOncallRound(overload).damages.overload > 0);
  assert.equal(forecastOncallRound(applyOncallAction(overload, "limit")).damages.overload, 0);
});

test("forecasts exactly match every settlement field, action history and capped actual damage", () => {
  for (const scenario of ONCALL_SCENARIOS) for (const difficulty of ["normal", "hard"]) {
    let state = createOncallGame("forecast", { scenario: scenario.id, difficulty });
    while (state.status === "playing") {
      if (state.round % 2 === 0) state = applyOncallAction(state, "limit");
      if (state.round % 3 === 0) state = applyOncallAction(state, "backup");
      const prediction = forecastOncallRound(state);
      const after = advanceOncallRound(state), record = after.history.at(-1);
      for (const key of Object.keys(prediction)) assert.deepEqual(record[key], prediction[key], `${scenario.id}/${state.round}/${key}`);
      assert.equal(sum(prediction.damages), prediction.damage);
      assert.equal(prediction.damage, state.health - after.health);
      assert.equal(after.budget, prediction.budgetAfter);
      assert.ok(after.budget >= 0);
      assert.equal(record.healthBefore, state.health);
      assert.equal(record.health, after.health);
      assert.equal(record.budget, after.budget);
      assert.deepEqual(record.actions, state.turnActions);
      assert.equal(record.cost, state.turnSpent);
      assert.equal(after.totalDemand, state.totalDemand + prediction.demand);
      assert.equal(after.totalServed, state.totalServed + prediction.served);
      state = after;
    }
    const report = getOncallReport(state);
    assert.equal(sum(report.damages), state.history.reduce((total, round) => total + round.healthBefore - round.health, 0));
  }
  const fatal = forecastOncallRound(fixture({ health: 1, heat: 100, disk: 100 }, { threat: 50, kind: "corruption", demand: 500 }));
  assert.equal(fatal.damage, 1);
  assert.equal(sum(fatal.damages), 1);
  assert.equal(fatal.healthAfter, 0);
});

test("reports and points reward completed service and survival, not fresh-game health or free key presses", () => {
  const fresh = createOncallGame("yuna");
  assert.equal(getOncallScoreBreakdown(fresh).total, 0);
  const first = advanceOncallRound(fresh);
  assert.ok(getOncallScoreBreakdown(first).service <= 100);
  assert.equal(getOncallScoreBreakdown(first).survival, 0);
  const won = play("yuna");
  const report = getOncallReport(won), points = getOncallScoreBreakdown(won);
  assert.equal(won.score, points.total);
  assert.equal(points.total, points.service + points.health + points.economy + points.incidents + points.survival);
  assert.equal(points.survival, 1500);
  assert.ok(won.score > first.score);
  assert.equal(report.completion, Math.round(won.totalServed / won.totalDemand * 100));
  assert.deepEqual(report.scoreBreakdown, points);
  assert.ok(report.badges.includes("守住十轮"));
  assert.ok(report.badges.includes("备份救场"));
  assert.match(report.summary, /实际|维护欠费/);
  let partial = fresh;
  while (partial.status === "playing") {
    assert.ok(partial.score < points.survival, "an unfinished run must not outrank the victory bonus alone");
    for (let action = 0; action < 2; action++) {
      const id = adaptiveAction(partial);
      if (id) partial = applyOncallAction(partial, id);
      assert.equal(partial.score, getOncallScoreBreakdown(partial).total);
    }
    partial = advanceOncallRound(partial);
  }
});

test("a flawless shift earns its badge, and every scenario names its own wrap-up", () => {
  const won = play("yuna");
  const flawless = { ...won, history: won.history.map(round => ({ ...round, damage: 0, damages: { overload: 0, heat: 0, disk: 0, incident: 0 } })) };
  assert.ok(getOncallReport(flawless).badges.includes("无损交班"));
  const scratched = { ...flawless, history: flawless.history.map((round, index) => index === 0 ? { ...round, damage: 1, damages: { ...round.damages, heat: 1 } } : round) };
  assert.ok(!getOncallReport(scratched).badges.includes("无损交班"));
  for (const [scenario, pattern] of [["welcome", /交班|守住/u], ["live", /直播/u], ["archive", /资料/u]]) {
    assert.match(getOncallReport({ ...won, scenario }).title, pattern);
  }
});

test("no-op play loses early, while both final outcomes freeze all operations", () => {
  for (const scenario of ONCALL_SCENARIOS) {
    const lost = play("yuna", { scenario: scenario.id }, () => undefined);
    assert.equal(lost.status, "lost");
    assert.equal(lost.health, 0);
    assert.ok(lost.round < 10);
    for (const ended of [lost, play("yuna", { scenario: scenario.id })]) {
      for (const action of ONCALL_ACTIONS) assert.equal(applyOncallAction(ended, action.id), ended);
      assert.equal(advanceOncallRound(ended), ended);
    }
  }
});

test("three strategies across scenarios and seeds show affordable adaptive paths and punish expansion spam", () => {
  const aggregates = { normal: { adaptive: 0, lean: 0, rush: 0 }, hard: { adaptive: 0, lean: 0, rush: 0 } };
  let rushedLosses = 0, hardDamage = 0, normalDamage = 0;
  for (const scenario of ONCALL_SCENARIOS) for (const difficulty of ["normal", "hard"]) for (let index = 0; index < 60; index++) {
    const options = { scenario: scenario.id, difficulty }, seed = `balance-${index}`;
    const adaptive = play(seed, options), lean = play(seed, options, state => adaptiveAction(state, 3));
    const rush = play(seed, options, rushAction);
    assert.equal(adaptive.status, "won", `${scenario.id}/${difficulty}/${seed}: adaptive`);
    assert.equal(lean.status, "won", `${scenario.id}/${difficulty}/${seed}: lean`);
    assert.equal(adaptive.history.length, 10);
    assert.equal(adaptive.round, 10);
    assert.equal(adaptive.actionsLeft, 0);
    assert.ok(adaptive.health > 0 && adaptive.budget >= 0);
    assert.ok(Number.isInteger(adaptive.score));
    assert.ok(adaptive.score > rush.score, "buying five servers immediately must not be the universal high-score solution");
    rushedLosses += rush.status === "lost";
    aggregates[difficulty].adaptive += adaptive.score;
    aggregates[difficulty].lean += lean.score;
    aggregates[difficulty].rush += rush.score;
    const damage = sum(getOncallReport(adaptive).damages);
    if (difficulty === "hard") hardDamage += damage; else normalDamage += damage;
  }
  assert.ok(rushedLosses > 0);
  assert.ok(aggregates.normal.adaptive > aggregates.normal.lean, "lean play trades completion for economy");
  assert.ok(aggregates.hard.adaptive < aggregates.normal.adaptive, "hard should put more pressure on the same policy");
  assert.ok(hardDamage > normalDamage);
});
