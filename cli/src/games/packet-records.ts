import { mkdir, realpath } from "node:fs/promises";
import path from "node:path";
import { acquireFileLock, hasUsableParent, readBoundedRegularFile, resolveCacheDir, writeAtomicFile } from "../cache.js";
import { PACKET_RULESET } from "./packet-engine.js";

export interface PacketResult { score: number; moves: number; hints: number }
export interface PacketSeedRecords { best?: PacketResult; last?: PacketResult }
export type PacketRecords = Map<string, PacketSeedRecords>;

const MAX_SEEDS = 200;
const MAX_BYTES = 256 * 1024;
const corruptWarning = "本地成绩文件损坏或版本不兼容，已保留原文件；本局仍可游玩。";

function recordsPath(cacheDir?: string): string {
  return path.join(resolveCacheDir(cacheDir), "games", PACKET_RULESET, "records.json");
}

const isObject = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));
const validSeed = (value: unknown): value is string => typeof value === "string" && value.length > 0 && value.length <= 64 && value.trim().length > 0 && !/[\u0000-\u001f\u007f-\u009f]/.test(value);
const validResult = (value: unknown): value is PacketResult => isObject(value) && [value.score, value.moves, value.hints].every(number => Number.isSafeInteger(number) && (number as number) >= 0);
const copyResult = ({ score, moves, hints }: PacketResult): PacketResult => ({ score, moves, hints });

/** Score first; equal scores favor fewer hops, then fewer hints. */
export function isBetterPacketResult(candidate: PacketResult, previous?: PacketResult): boolean {
  return !previous || candidate.score > previous.score
    || (candidate.score === previous.score && (candidate.moves < previous.moves
      || (candidate.moves === previous.moves && candidate.hints < previous.hints)));
}

async function readRecords(target: string): Promise<{ records: PacketRecords; warning?: string }> {
  try {
    const data: unknown = JSON.parse(await readBoundedRegularFile(target, MAX_BYTES));
    if (!isObject(data) || data.version !== 1 || data.ruleset !== PACKET_RULESET || !Array.isArray(data.entries) || data.entries.length > MAX_SEEDS) {
      return { records: new Map(), warning: corruptWarning };
    }
    const records: PacketRecords = new Map();
    for (const entry of data.entries) {
      if (!Array.isArray(entry) || entry.length !== 2 || !validSeed(entry[0]) || !isObject(entry[1]) || records.has(entry[0])) {
        return { records: new Map(), warning: corruptWarning };
      }
      const [seed, record] = entry;
      if ((!record.best && !record.last) || (record.best !== undefined && !validResult(record.best)) || (record.last !== undefined && !validResult(record.last))) {
        return { records: new Map(), warning: corruptWarning };
      }
      if (record.last && (!record.best || isBetterPacketResult(record.last, record.best))) {
        return { records: new Map(), warning: corruptWarning };
      }
      records.set(seed, {
        ...(record.best ? { best: copyResult(record.best) } : {}),
        ...(record.last ? { last: copyResult(record.last) } : {}),
      });
    }
    return { records };
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" && await hasUsableParent(target)) return { records: new Map() };
    return {
      records: new Map(),
      warning: error instanceof SyntaxError || code === "YUNA_INVALID_FILE" ? corruptWarning : "本地成绩暂时无法读取，本局仍可游玩。",
    };
  }
}

/** Loading is read-only: JSON snapshots never need to create a cache directory. */
export function loadPacketRecords(cacheDir?: string): Promise<{ records: PacketRecords; warning?: string }> {
  return readRecords(recordsPath(cacheDir));
}

export type PacketSaveOutcome = { status: "saved" | "busy" | "invalid" | "unavailable"; message: string };

/** Merge under a short lock, then atomically replace the file; corrupt data stays untouched. */
export async function savePacketResultOutcome(seed: string, result: PacketResult, cacheDir?: string): Promise<PacketSaveOutcome> {
  if (!validSeed(seed) || !validResult(result)) return { status: "invalid", message: "成绩格式不正确，未写入本地文件。" };
  let release: (() => Promise<void>) | undefined;
  try {
    const requested = recordsPath(cacheDir);
    await mkdir(path.dirname(requested), { recursive: true, mode: 0o700 });
    const directory = await realpath(path.dirname(requested));
    const target = path.join(directory, "records.json");
    release = await acquireFileLock(directory, "records.json.lock");
    if (!release) return {
      status: "busy",
      message: `成绩文件被占用。若关闭所有游戏后仍无法保存，请确认没有游戏运行，再移除锁文件：${target}.lock（保留 records.json）。`,
    };
    const { records, warning } = await readRecords(target);
    if (warning) return { status: "unavailable", message: warning };
    const previous = records.get(seed);
    const best = isBetterPacketResult(result, previous?.best) ? result : previous!.best!;
    // Map insertion order tracks the most recently completed seeds for bounded storage.
    records.delete(seed);
    records.set(seed, { best: copyResult(best), last: copyResult(result) });
    while (records.size > MAX_SEEDS) records.delete(records.keys().next().value!);
    await writeAtomicFile(target, JSON.stringify({ version: 1, ruleset: PACKET_RULESET, entries: [...records] }));
    return { status: "saved", message: "成绩已保存" };
  } catch {
    return { status: "unavailable", message: "无法写入本地成绩，请检查缓存目录是否可写；本局成绩仍在当前会话中保留。" };
  } finally {
    await release?.();
  }
}

export async function savePacketResult(seed: string, result: PacketResult, cacheDir?: string): Promise<boolean> {
  return (await savePacketResultOutcome(seed, result, cacheDir)).status === "saved";
}
