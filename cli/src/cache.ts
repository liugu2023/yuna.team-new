// 共用本地缓存目录解析、父目录检查、安全锁文件与原子替换工具。
// history.ts 与两款小游戏的成绩文件统一复用这里，避免不同存储模块行为漂移。
import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readFile, realpath, rename, rm, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

/** 解析 CLI 缓存根目录：YUNA_CACHE_DIR 优先，否则按平台使用标准用户缓存目录。 */
export function resolveCacheDir(override?: string): string {
  if (override !== undefined) return path.resolve(override);
  const defaultRoot = process.platform === "win32"
    ? process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local")
    : process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache");
  return path.resolve(process.env.YUNA_CACHE_DIR || path.join(defaultRoot, "yuna-team"));
}

/** 校验目标文件的最近已存在祖先目录是否可用（Windows 上中间路径为普通文件时可能报 ENOENT）。 */
export async function hasUsableParent(target: string): Promise<boolean> {
  let parent = path.dirname(target);
  for (;;) {
    try {
      const entry = await lstat(parent);
      if (!entry.isSymbolicLink()) return entry.isDirectory();
      return await stat(parent).then((value) => value.isDirectory(), () => false);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") return false;
      const ancestor = path.dirname(parent);
      if (ancestor === parent) return false;
      parent = ancestor;
    }
  }
}

/** 仅清理已解析目录内的指定附属文件，绝不误删主数据文件。 */
export async function removeSidecar(file: string, directory: string, name: string, protectedName = "records.json"): Promise<void> {
  if (!path.isAbsolute(file) || path.dirname(file) !== directory || path.basename(file) !== name || name === protectedName) return;
  await rm(file, { force: true }).catch(() => {});
}

/** 通过互斥创建锁文件并写入随机 token 获取短时锁，释放时核对 token 避免误删他人锁。 */
export async function acquireFileLock(directory: string, lockName: string, timeoutMs = 1500): Promise<(() => Promise<void>) | undefined> {
  const lockPath = path.join(directory, lockName);
  const token = randomUUID();
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const handle = await open(lockPath, "wx", 0o600);
      try {
        await handle.writeFile(token, "utf8");
      } catch (error) {
        await handle.close().catch(() => {});
        await removeSidecar(lockPath, directory, lockName);
        throw error;
      }
      return async () => {
        await handle.close().catch(() => {});
        if (await readFile(lockPath, "utf8").catch(() => undefined) === token) {
          await removeSidecar(lockPath, directory, lockName);
        }
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  }
  return undefined;
}

/** 在确认目录真实路径后，先互斥创建临时文件写入内容再原子重命名替换目标文件。 */
export async function writeAtomicFile(target: string, content: string): Promise<void> {
  await mkdir(path.dirname(target), { recursive: true, mode: 0o700 });
  const directory = await realpath(path.dirname(target));
  const resolvedTarget = path.join(directory, path.basename(target));
  const tempName = `${path.basename(target)}.${randomUUID()}.tmp`;
  const temporary = path.join(directory, tempName);
  let ownsTemporary = false;
  try {
    const handle = await open(temporary, "wx", 0o600);
    ownsTemporary = true;
    try {
      await handle.writeFile(content, "utf8");
    } finally {
      await handle.close();
    }
    await rename(temporary, resolvedTarget);
  } finally {
    if (ownsTemporary) await removeSidecar(temporary, directory, tempName, path.basename(target));
  }
}

/** 校验目标文件本身不是符号链接且体积在上限内，避免读取异常大文件或外部目标。 */
export async function readBoundedRegularFile(target: string, maxBytes: number): Promise<string> {
  const entry = await lstat(target);
  if (!entry.isFile() || entry.isSymbolicLink() || entry.size > maxBytes) {
    throw Object.assign(new Error("Invalid record file"), { code: "YUNA_INVALID_FILE" });
  }
  return readFile(target, "utf8");
}
