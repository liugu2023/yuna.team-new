import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { acquireFileLock, hasUsableParent, readBoundedRegularFile, resolveCacheDir, writeAtomicFile } from "../cache.js";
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
  return path.join(resolveCacheDir(cacheDir), "games", ONCALL_RULESET, "records.json");
}

async function readRecords(target: string): Promise<{ records: OncallRecords; warning?: string }> {
  try {
    const data: unknown = JSON.parse(await readBoundedRegularFile(target, MAX_BYTES));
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
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" && await hasUsableParent(target)) return { records: new Map() };
    return {
      records: new Map(),
      warning: error instanceof SyntaxError || code === "YUNA_INVALID_FILE" ? corruptWarning : "本地值班成绩暂时无法读取，本局仍可游玩。",
    };
  }
}

/** Read-only, including when the user has never opened the game. */
export function loadOncallRecords(cacheDir?: string): Promise<{ records: OncallRecords; warning?: string }> {
  return readRecords(recordsPath(cacheDir));
}

/** Merge after acquiring the lock, then replace atomically; unreadable records remain untouched. */
export async function saveOncallResultOutcome(seed: string, scenario: OncallScenarioId, difficulty: OncallDifficulty,
  result: OncallResult, cacheDir?: string): Promise<OncallSaveOutcome> {
  if (!validSeed(seed) || !validScenario(scenario) || !validDifficulty(difficulty) || !validResult(result)) {
    return { status: "invalid", message: "值班尚未结束或成绩格式不正确，未写入本地文件。" };
  }
  const completed = copyResult(result);
  let release: (() => Promise<void>) | undefined;
  try {
    const requested = recordsPath(cacheDir);
    await mkdir(path.dirname(requested), { recursive: true, mode: 0o700 });
    const directory = await realpath(path.dirname(requested));
    const target = path.join(directory, "records.json");
    release = await acquireFileLock(directory, "records.json.lock");
    if (!release) return { status: "busy", message: `值班成绩文件被占用。若确认没有游戏运行仍无法保存，可手动移除锁文件：${target}.lock（保留 records.json）。` };
    const { records, warning } = await readRecords(target);
    if (warning) return { status: "unavailable", message: warning };
    const key = oncallRecordKey(seed, scenario, difficulty);
    const previous = records.get(key);
    const best = isBetterOncallResult(completed, previous?.best) ? completed : previous!.best!;
    records.delete(key);
    records.set(key, { best: copyResult(best), last: completed });
    while (records.size > MAX_RECORDS) records.delete(records.keys().next().value!);
    await writeAtomicFile(target, JSON.stringify({ version: 1, ruleset: ONCALL_RULESET, entries: [...records] }));
    return { status: "saved", message: "值班成绩已保存" };
  } catch {
    return { status: "unavailable", message: "无法保存值班成绩，请检查缓存目录是否可写；本局成绩仍保留在当前会话中。" };
  } finally {
    await release?.();
  }
}
