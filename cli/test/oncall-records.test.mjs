import assert from "node:assert/strict";
import test from "node:test";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createOncallGame, ONCALL_RULESET } from "../dist/games/oncall-engine.js";
import { isBetterOncallResult, loadOncallRecords, oncallRecordKey, oncallResult, saveOncallResultOutcome } from "../dist/games/oncall-records.js";

const exec = promisify(execFile);
const result = (overrides = {}) => ({ won: true, score: 1300, completedRounds: 10, totalDemand: 1500, totalServed: 1400, health: 80, budget: 8, ...overrides });
const lost = (overrides = {}) => result({ won: false, completedRounds: 6, totalDemand: 700, totalServed: 500, health: 0, score: 500, ...overrides });
const recordsUrl = new URL("../dist/games/oncall-records.js", import.meta.url).href;
const target = cache => path.join(cache, "games", ONCALL_RULESET, "records.json");
const key = (seed = "yuna", scenario = "welcome", difficulty = "normal") => oncallRecordKey(seed, scenario, difficulty);
const document = entries => JSON.stringify({ version: 1, ruleset: ONCALL_RULESET, entries });
const save = (cache, value = result(), seed = "yuna", scenario = "welcome", difficulty = "normal") =>
  saveOncallResultOutcome(seed, scenario, difficulty, value, cache);

async function cacheDirectory(t) {
  const parent = await realpath(os.tmpdir());
  const directory = await mkdtemp(path.join(parent, "yuna-oncall-records-"));
  t.after(async () => {
    const resolved = await realpath(directory);
    assert.equal(path.dirname(resolved), parent);
    assert.ok(path.basename(resolved).startsWith("yuna-oncall-records-"));
    await rm(resolved, { recursive: true, force: true });
  });
  return directory;
}

test("oncall records load without creating a cache and persist across processes", async t => {
  const cache = path.join(await cacheDirectory(t), "cache");
  const empty = await loadOncallRecords(cache);
  assert.equal(empty.records.size, 0);
  assert.equal(empty.warning, undefined);
  await assert.rejects(access(cache), { code: "ENOENT" });
  assert.equal((await save(cache)).status, "saved");
  const source = `import { loadOncallRecords } from ${JSON.stringify(recordsUrl)}; process.stdout.write(JSON.stringify([...(await loadOncallRecords()).records]));`;
  const child = await exec(process.execPath, ["--input-type=module", "--eval", source], {
    env: { ...process.env, YUNA_CACHE_DIR: cache }, windowsHide: true, timeout: 10000,
  });
  assert.deepEqual(JSON.parse(child.stdout), [[key(), { best: result(), last: result() }]]);
  assert.deepEqual(await readdir(path.dirname(target(cache))), ["records.json"]);
});

test("oncall best ranks wins before score and keeps the last completed failure", async t => {
  const cache = await cacheDirectory(t);
  const values = [lost({ score: 9999 }), result(), result({ health: 81 }), result({ health: 81, budget: 9 }), lost()];
  for (const value of values) assert.equal((await save(cache, value)).status, "saved");
  assert.deepEqual((await loadOncallRecords(cache)).records.get(key()), { best: values[3], last: values[4] });
  assert.equal(isBetterOncallResult(result(), lost({ score: 9999 })), true);
  assert.equal(isBetterOncallResult(result({ score: 1301, health: 1 }), result()), true);
  assert.equal(isBetterOncallResult(result(), result()), false);
  assert.equal(isBetterOncallResult(lost({ completedRounds: 7 }), lost()), true);
});

test("scenario, difficulty and seed are isolated using canonical tuple keys", async t => {
  const cache = await cacheDirectory(t);
  const combinations = [
    ["yuna", "welcome", "normal"], ["yuna", "welcome", "hard"], ["yuna", "live", "normal"],
    ["yuna", "archive", "normal"], ['a","live","hard', "welcome", "normal"],
    ["__proto__", "live", "hard"], ["constructor", "archive", "hard"], ["中文班次", "welcome", "normal"],
  ];
  for (const [index, args] of combinations.entries()) {
    assert.equal((await saveOncallResultOutcome(...args, result({ score: 1300 + index }), cache)).status, "saved");
    assert.deepEqual(JSON.parse(oncallRecordKey(...args)), args);
  }
  const loaded = await loadOncallRecords(cache);
  assert.equal(loaded.records.size, combinations.length);
  for (const [index, args] of combinations.entries()) assert.equal(loaded.records.get(oncallRecordKey(...args)).best.score, 1300 + index);
});

test("parallel processes preserve independent shifts and the shared best result", async t => {
  const cache = await cacheDirectory(t);
  await Promise.all(Array.from({ length: 6 }, (_, index) => {
    const source = `
      import { saveOncallResultOutcome } from ${JSON.stringify(recordsUrl)};
      const cache = ${JSON.stringify(cache)};
      const value = ${JSON.stringify(result({ score: 1300 + index * 10 }))};
      for (const seed of [${JSON.stringify(`shift-${index}`)}, "shared"]) {
        const outcome = await saveOncallResultOutcome(seed, "welcome", "normal", value, cache);
        if (outcome.status !== "saved") throw new Error(outcome.message);
      }
    `;
    return exec(process.execPath, ["--input-type=module", "--eval", source], { windowsHide: true, timeout: 10000 });
  }));
  const loaded = await loadOncallRecords(cache);
  assert.equal(loaded.warning, undefined);
  assert.equal(loaded.records.size, 7);
  assert.equal(loaded.records.get(key("shared")).best.score, 1350);
  for (let index = 0; index < 6; index++) assert.equal(loaded.records.get(key(`shift-${index}`)).best.score, 1300 + index * 10);
  assert.deepEqual(await readdir(path.dirname(target(cache))), ["records.json"]);
});

test("corrupt, incompatible and inconsistent data remains unchanged on save", async t => {
  const cache = await cacheDirectory(t);
  const file = target(cache);
  await mkdir(path.dirname(file), { recursive: true });
  for (const content of [
    "not JSON", JSON.stringify({ version: 2, ruleset: ONCALL_RULESET, entries: [] }),
    JSON.stringify({ version: 1, ruleset: "oncall-demo-v1", entries: [] }),
    document([[key(), { best: result({ health: 0 }) }]]),
    document([[key(), { best: lost({ health: 50 }) }]]),
    document([[key(), { last: result() }]]),
    document([[key(), { best: lost(), last: result() }]]),
    document([[key(), { best: result(), last: result({ score: 9999 }) }]]),
    document([[key(), {}]]), document([[key(), { best: result() }], [key(), { best: result() }]]),
    document([["yuna|welcome|normal", { best: result() }]]),
    document([[JSON.stringify(["yuna", "unknown", "normal"]), { best: result() }]]),
    "x".repeat(256 * 1024 + 1),
  ]) {
    await writeFile(file, content);
    const loaded = await loadOncallRecords(cache);
    assert.equal(loaded.records.size, 0);
    assert.ok(loaded.warning);
    assert.equal((await save(cache)).status, "unavailable");
    assert.equal(await readFile(file, "utf8"), content);
    assert.deepEqual(await readdir(path.dirname(file)), ["records.json"]);
  }
});

test("unavailable paths and another process's lock preserve existing files", async t => {
  const directory = await cacheDirectory(t);
  const blocked = path.join(directory, "file");
  await writeFile(blocked, "keep");
  assert.ok((await loadOncallRecords(blocked)).warning);
  assert.equal((await save(blocked)).status, "unavailable");
  assert.equal(await readFile(blocked, "utf8"), "keep");
  const cache = path.join(directory, "cache");
  assert.equal((await save(cache)).status, "saved");
  const before = await readFile(target(cache), "utf8");
  await writeFile(`${target(cache)}.lock`, "another process owns this");
  assert.equal((await save(cache, result({ score: 1600 }))).status, "busy");
  assert.equal(await readFile(target(cache), "utf8"), before);
  assert.equal(await readFile(`${target(cache)}.lock`, "utf8"), "another process owns this");
  assert.deepEqual((await readdir(path.dirname(target(cache)))).sort(), ["records.json", "records.json.lock"]);
});

test("storage retains the most recent 200 shifts without touching earlier rulesets", async t => {
  const cache = await cacheDirectory(t);
  const old = path.join(cache, "games", "oncall-demo-v1", "records.json");
  assert.notEqual(old, target(cache));
  await mkdir(path.dirname(old), { recursive: true });
  await writeFile(old, "old records stay untouched");
  assert.equal((await loadOncallRecords(cache)).records.size, 0);
  await mkdir(path.dirname(target(cache)), { recursive: true });
  await writeFile(target(cache), document(Array.from({ length: 200 }, (_, index) => [key(`shift-${index}`), { best: result(), last: result() }])));
  assert.equal((await save(cache, result(), "shift-0")).status, "saved");
  assert.equal((await save(cache, result(), "shift-200")).status, "saved");
  const { records } = await loadOncallRecords(cache);
  assert.equal(records.size, 200);
  assert.ok(records.has(key("shift-0")) && records.has(key("shift-200")));
  assert.equal(records.has(key("shift-1")), false);
  assert.equal(await readFile(old, "utf8"), "old records stay untouched");
});

test("unfinished games and invalid results or identities never create a cache", async t => {
  const cache = path.join(await cacheDirectory(t), "cache");
  const initial = createOncallGame("yuna");
  assert.equal((await save(cache, oncallResult(initial))).status, "invalid");
  for (const value of [
    result({ won: "yes" }), result({ score: NaN }), result({ score: -1 }), result({ budget: -1 }),
    result({ completedRounds: 0 }), result({ completedRounds: 9 }), result({ completedRounds: 11 }),
    result({ health: 101 }), result({ health: 0 }), lost({ health: 20 }),
    result({ totalDemand: 0, totalServed: 0 }), result({ totalServed: 1501 }), result({ totalServed: 0.5 }),
  ]) assert.equal((await save(cache, value)).status, "invalid");
  for (const [seed, scenario, difficulty] of [["", "welcome", "normal"], ["bad\nseed", "welcome", "normal"],
    ["x".repeat(65), "welcome", "normal"], ["yuna", "unknown", "normal"], ["yuna", "welcome", "unknown"]]) {
    assert.equal((await saveOncallResultOutcome(seed, scenario, difficulty, result(), cache)).status, "invalid");
  }
  await assert.rejects(access(cache), { code: "ENOENT" });
});
