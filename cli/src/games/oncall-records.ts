import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ONCALL_RULESET } from "./oncall-engine.js";
import type { OncallDifficulty, OncallResult, OncallScenarioId, OncallState } from "./oncall-types.js";

export type OncallRecords = Map<string, { best?: OncallResult; last?: OncallResult }>;
export type OncallSaveOutcome = { status: "saved" | "busy" | "invalid" | "unavailable"; message: string };

const MAX_RECORDS = 200;
const MAX_BYTES = 256 * 1024;
const corruptWarning = "本地值班成绩损坏或版本不兼容，已保留原文件；本局仍可游玩。";
const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const nonnegative = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const validSeed = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64
  && value.trim().length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const validScenario = (value: unknown): value is OncallScenarioId => value === "welcome" || value === "live" || value === "archive";
const validDifficulty = (value: unknown): value is OncallDifficulty => value === "normal" || value === "hard";

export function oncallRecordKey(seed: string, scenario: OncallScenarioId, difficulty: OncallDifficulty): string {
  return JSON.stringify([seed, scenario, difficulty]);
}

function validKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  try {
    const parts: unknown = JSON.parse(value);
    return Array.isArray(parts) && parts.length === 3 && validSeed(parts[0]) && validScenario(parts[1]) && validDifficulty(parts[2])
      && value === oncallRecordKey(parts[0], parts[1], parts[2]);
  } catch { return false; }
}

function validResult(value: unknown): value is OncallResult {
  if (!isObject(value) || typeof value.won !== "boolean") return false;
  if (![value.score, value.completedRounds, value.totalDemand, value.totalServed, value.health, value.budget].every(nonnegative)) return false;
  const result = value as unknown as OncallResult;
  return result.completedRounds >= 1 && result.completedRounds <= 10 && result.totalDemand > 0 && result.totalServed <= result.totalDemand
    && (result.won ? result.completedRounds === 10 && result.health > 0 && result.health <= 100 : result.health === 0);
}

const copyResult = ({ won, score, completedRounds, totalDemand, totalServed, health, budget }: OncallResult): OncallResult =>
  ({ won, score, completedRounds, totalDemand, totalServed, health, budget });

/** An unfinished shift produces an invalid result, so accidentally saving an exit remains harmless. */
export function oncallResult(game: OncallState): OncallResult {
  return { won: game.status === "won", score: game.score, completedRounds: game.history.length,
    totalDemand: game.totalDemand, totalServed: game.totalServed, health: game.health, budget: game.budget };
}

/** Successful shifts rank first, then score, health, remaining budget and completed rounds. */
export function isBetterOncallResult(candidate: OncallResult, previous?: OncallResult): boolean {
  if (!previous) return true;
  const next = [Number(candidate.won), candidate.score, candidate.health, candidate.budget, candidate.completedRounds];
  const prior = [Number(previous.won), previous.score, previous.health, previous.budget, previous.completedRounds];
  for (let index = 0; index < next.length; index++) {
    if (next[index] !== prior[index]) return next[index]! > prior[index]!;
  }
  return false;
}

function recordsPath(cacheDir?: string): string {
  const defaultRoot = process.platform === "win32"
    ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  const root = cacheDir ?? (process.env.YUNA_CACHE_DIR || path.join(defaultRoot, "yuna-team"));
  return path.resolve(root, "games", ONCALL_RULESET, "records.json");
}

/** Windows may report ENOENT when an intermediate component is a regular file. */
async function hasUsableParent(target: string): Promise<boolean> {
  let parent = path.dirname(target);
  for (;;) {
    try { return (await stat(parent)).isDirectory(); }
    catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
      const ancestor = path.dirname(parent);
      if (ancestor === parent) return false;
      parent = ancestor;
    }
  }
}

async function readRecords(target: string): Promise<{ records: OncallRecords; warning?: string }> {
  try {
    const entry = await lstat(target);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size > MAX_BYTES) return { records: new Map(), warning: corruptWarning };
    const data: unknown = JSON.parse(await readFile(target, "utf8"));
    if (!isObject(data) || data.version !== 1 || data.ruleset !== ONCALL_RULESET || !Array.isArray(data.entries) || data.entries.length > MAX_RECORDS) {
      return { records: new Map(), warning: corruptWarning };
    }
    const records: OncallRecords = new Map();
    for (const item of data.entries) {
      if (!Array.isArray(item) || item.length !== 2 || !validKey(item[0]) || records.has(item[0]) || !isObject(item[1])) {
        return { records: new Map(), warning: corruptWarning };
      }
      const [key, record] = item;
      if (!validResult(record.best) || (record.last !== undefined && !validResult(record.last))
        || (record.last !== undefined && isBetterOncallResult(record.last, record.best))) {
        return { records: new Map(), warning: corruptWarning };
      }
      records.set(key, { best: copyResult(record.best), ...(record.last !== undefined ? { last: copyResult(record.last) } : {}) });
    }
    return { records };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT" && await hasUsableParent(target)) return { records: new Map() };
    return { records: new Map(), warning: error instanceof SyntaxError ? corruptWarning : "本地值班成绩暂时无法读取，本局仍可游玩。" };
  }
}

/** Read-only, including when the user has never opened the game. */
export function loadOncallRecords(cacheDir?: string): Promise<{ records: OncallRecords; warning?: string }> {
  return readRecords(recordsPath(cacheDir));
}

/** Only remove a named, owned sidecar in the already resolved record directory. */
async function removeSidecar(file: string, directory: string, name: string): Promise<void> {
  if (!path.isAbsolute(file) || path.dirname(file) !== directory || path.basename(file) !== name || name === "records.json") return;
  await rm(file, { force: true }).catch(() => {});
}

async function acquireLock(directory: string): Promise<(() => Promise<void>) | undefined> {
  const lockPath = path.join(directory, "records.json.lock");
  const token = randomUUID();
  const deadline = Date.now() + 1500;
  while (Date.now() < deadline) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      try { await handle.writeFile(token, "utf8"); }
      catch (error) {
        await handle.close().catch(() => {});
        await removeSidecar(lockPath, directory, "records.json.lock");
        throw error;
      }
      return async () => {
        await handle.close().catch(() => {});
        // Never remove an existing lock we failed to acquire, or a replaced lock.
        if (await readFile(lockPath, "utf8").catch(() => undefined) === token) {
          await removeSidecar(lockPath, directory, "records.json.lock");
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
  }
  return undefined;
}

/** Merge after acquiring the lock, then replace atomically; unreadable records remain untouched. */
export async function saveOncallResultOutcome(seed: string, scenario: OncallScenarioId, difficulty: OncallDifficulty,
  result: OncallResult, cacheDir?: string): Promise<OncallSaveOutcome> {
  if (!validSeed(seed) || !validScenario(scenario) || !validDifficulty(difficulty) || !validResult(result)) {
    return { status: "invalid", message: "值班尚未结束或成绩格式不正确，未写入本地文件。" };
  }
  const completed = copyResult(result);
  let directory = "";
  let temporary = "";
  let ownsTemporary = false;
  let release: (() => Promise<void>) | undefined;
  try {
    const requested = recordsPath(cacheDir);
    await mkdir(path.dirname(requested), { recursive: true, mode: 0o700 });
    directory = await realpath(path.dirname(requested));
    const target = path.join(directory, "records.json");
    release = await acquireLock(directory);
    if (!release) return { status: "busy", message: `值班成绩文件被占用。若确认没有游戏运行仍无法保存，可手动移除锁文件：${target}.lock（保留 records.json）。` };
    const { records, warning } = await readRecords(target);
    if (warning) return { status: "unavailable", message: warning };
    const key = oncallRecordKey(seed, scenario, difficulty);
    const previous = records.get(key);
    const best = isBetterOncallResult(completed, previous?.best) ? completed : previous!.best!;
    records.delete(key);
    records.set(key, { best: copyResult(best), last: completed });
    while (records.size > MAX_RECORDS) records.delete(records.keys().next().value!);
    temporary = `${target}.${randomUUID()}.tmp`;
    const handle = await open(temporary, "wx", 0o600);
    ownsTemporary = true;
    try { await handle.writeFile(JSON.stringify({ version: 1, ruleset: ONCALL_RULESET, entries: [...records] }), "utf8"); }
    finally { await handle.close(); }
    await rename(temporary, target);
    return { status: "saved", message: "值班成绩已保存" };
  } catch {
    return { status: "unavailable", message: "无法保存值班成绩，请检查缓存目录是否可写；本局成绩仍保留在当前会话中。" };
  } finally {
    if (ownsTemporary) await removeSidecar(temporary, directory, path.basename(temporary));
    await release?.();
  }
}
