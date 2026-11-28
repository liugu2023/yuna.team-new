// yuna CLI 入口：命令表、帮助、统一错误处理。
import { ApiError, YunaApi } from "./api.js";
import { COMMAND_SPECS, parseCli, UsageError, type CommandName } from "./args.js";
import { runDoctor } from "./commands/doctor.js";
import { runJoin } from "./commands/join.js";
import { runLesson } from "./commands/lesson.js";
import { PAGE_PATHS, runOpen } from "./commands/open.js";
import { runPlay } from "./commands/play.js";
import { runPosts } from "./commands/posts.js";
import { runProjects } from "./commands/projects.js";
import { runRead } from "./commands/read.js";
import type { CommandContext } from "./context.js";
import { configureProxy, shutdownProxy } from "./net.js";
import { style, wrapText } from "./ui.js";
import { isTerminalOutputOwned } from "./terminal-errors.js";

/** 兜底版本号；bin/yuna.mjs 会优先传 cli/package.json 里的版本。 */
export const VERSION = "0.4.0";

interface CommandDefinition {
  summary: string;
  usage: string;
  details?: string[];
  examples?: string[];
  run: (ctx: CommandContext) => Promise<void | number>;
}

const COMMANDS: Record<CommandName, CommandDefinition> = {
  join: {
    summary: "招新与加入信息", usage: "yuna join [--with curiosity]", run: runJoin,
    details: ["自动读取当前招新状态；结束后展示收官情况、公开课与咨询入口。", "--with curiosity 是一句终端里的问候，不会提交报名或更改线上数据。"],
    examples: ["yuna join", "yuna join --json"],
  },
  posts: {
    summary: "已发布文章列表",
    usage: "yuna posts [关键词] [-n 数量] [--tag 标签] [--kind article|knowledge] [--all]",
    details: [
      "默认显示最新 10 篇；关键词匹配标题、摘要、标签和作者，包含空格时加引号。",
      "-n / --limit 指定篇数，自动跨页读取；--all 读取全部匹配文章，与 -n 不能同时使用。",
      "--tag 按标签包含匹配；--kind 限定 article（文章）或 knowledge（本站资料）。",
      "每次查询保存本站的编号快照，包括 --json；随后用 yuna read 1 阅读本次列表第一篇。",
    ],
    examples: ["yuna posts Docker -n 5", "yuna posts --tag 运维 --all", "yuna posts --json"],
    run: runPosts,
  },
  read: {
    summary: "在终端读一篇文章", usage: "yuna read <编号|slug> [--tag 标签] [--kind article|knowledge] [--slug] [--web]", run: runRead,
    details: [
      "编号对应本站最近一次 posts 列表；第一次使用编号前先运行 yuna posts。",
      "显式 --tag / --kind 会查询当前筛选结果中的编号，不使用或覆盖上次列表快照。",
      "纯数字 slug 加 --slug；按 slug 阅读时不能同时传入 --tag / --kind。",
      "--web 用浏览器打开；--web --json 只输出地址。--json 保留文章信息与完整 Markdown 原文。",
      "长文章可搭配分页器阅读：FORCE_COLOR=1 yuna read 1 | less -R。",
    ],
    examples: ["yuna read 1", "yuna read 2026 --slug", "yuna read 1 --web --json"],
  },
  projects: {
    summary: "协会项目目录",
    usage: "yuna projects [关键词] [--network public|internal|unspecified] [--status planning|building|maintaining|archived] [--tag 标签]",
    details: [
      "默认列出全部项目；关键词匹配名称、摘要、分类、维护者、访问范围与标签。",
      "--network：public 公网、internal 校园内网、unspecified 未标注。",
      "--status：planning 规划中、building 建设中、maintaining 维护中、archived 已归档。",
      "--tag 按标签包含匹配；多个筛选条件同时满足才会显示。",
    ],
    examples: ["yuna projects --network public", "yuna projects 网站 --status maintaining"],
    run: runProjects,
  },
  lesson: {
    summary: "授课计划",
    usage: "yuna lesson [--term 关键词] [-d|--department 部门] [--all] [-n 数量] [--status planned|completed|cancelled] [--next]",
    details: [
      "默认显示后台排序的最新届次与全部课次，时间按北京时间展示；缺时间时明确标注待定。",
      "--term 匹配届次名称或说明；-d / --department 按部门包含匹配；--all 展示全部届次；-n / --limit 限制每届显示课次数。",
      "--status：planned 待授课、completed 已完成、cancelled 已取消。",
      "--next 跨届次找下一节待授课课程，可用 --term 或 --department 限定范围；不能与 --all、-n 或 --status 同用。",
      "下一节课排除无日期和已开始的课；今天时间待定的课仍会显示，并注明时间待定。",
    ],
    examples: ["yuna lesson --next", "yuna lesson --next --department 运维", "yuna lesson --term 2026", "yuna lesson --all --status completed"],
    run: runLesson,
  },
  open: {
    summary: "在浏览器打开页面", usage: "yuna open <页面|路径|地址>", run: runOpen,
    details: [
      `页面名：${Object.keys(PAGE_PATHS).join(" / ")}。`,
      "post:<slug> 打开文章，page:<名字> 打开固定页面；也接受以 / 开头的路径和完整 HTTP(S) 地址。",
      "--json 只输出地址，不启动浏览器；相对路径与页面名使用 --base 指定的站点。",
    ],
    examples: ["yuna open cli", "yuna open post:hello-yuna", "yuna open /projects --json"],
  },
  doctor: {
    summary: "检查 CLI 配置与站点连接", usage: "yuna doctor [--json] [--base 地址] [--proxy 地址]", run: runDoctor,
    details: [
      "显示 CLI 与运行时版本、目标站点、实际直连或显式代理模式，并检查公开文章接口。",
      "沿用普通命令的请求和重试策略，单次 API 检查总时限 15 秒。",
      "--json 输出可分享的诊断报告；不输出代理凭据，不修改 DNS、网卡或系统代理。",
      "全部通过返回 0，配置或连接检查失败返回 1。",
    ],
    examples: ["yuna doctor", "yuna doctor --proxy http://127.0.0.1:7890 --json"],
  },
  play: {
    summary: "离线小游戏：数据包冒险 / 机房值班",
    usage: "yuna play <packet|oncall> [--seed 名字] [--scenario welcome|live|archive] [--difficulty normal|hard] [--daily] [--json]",
    examples: ["yuna play packet", "yuna play packet --seed yuna", "yuna play oncall --seed yuna", "yuna play oncall --daily", "yuna play packet --help"],
    run: runPlay,
  },
};

export interface MainOptions {
  version?: string;
  proxy?: string;
}

function terminalWidth(): number {
  return Math.min(Math.max(process.stdout.columns ?? 84, 40), 100);
}

let pipeClosed = false;
let pipeHandlersInstalled = false;

/** 下游提前关闭管道（`yuna posts | head`）时 node 会抛 EPIPE；这属于正常用法，安静退出即可。
 *  注意不要在 uv 的错误回调里直接 process.exit：Windows 上偶发 libuv 断言
 *  （uv_async_send on closing handle），改成置好退出码、下一轮事件循环再退，并停掉后续写入。 */
function ignorePipeErrors(): void {
  if (pipeHandlersInstalled) return;
  pipeHandlersInstalled = true;
  for (const stream of [process.stdout, process.stderr]) {
    stream.on("error", (error: NodeJS.ErrnoException) => {
      // An interactive session must restore raw input before handling output failure.
      if (isTerminalOutputOwned(stream)) return;
      if (error.code !== "EPIPE") throw error;
      if (pipeClosed) return;
      pipeClosed = true;
      process.exitCode = 0;
      setTimeout(() => process.exit(0), 0);
    });
  }
}

function printHelp(version: string, stream: NodeJS.WriteStream = process.stdout): void {
  const flagRows: Array<[string, string]> = [
    ["--json", "以 JSON 输出，便于脚本处理"],
    ["--base", "联网命令指定站点地址（默认 https://www.yuna.team，也可用环境变量 YUNA_API_BASE）"],
    ["--proxy", "联网命令指定代理地址，例如 --proxy http://127.0.0.1:7890"],
    ["-h, --help", "显示帮助；yuna <命令> --help 查看单个命令"],
    ["-v, --version", "显示版本"],
  ];
  const commandRows = Object.entries(COMMANDS).map(([name, command]) => [name, command.summary] as [string, string]);
  const flagWidth = Math.max(...flagRows.map(([flag]) => flag.length));
  const commandWidth = Math.max(...commandRows.map(([name]) => name.length));

  const lines = [
    "",
    `  ${style.bold(style.brand("yuna"))} ${style.dim(`v${version}`)} ${style.dim("· 燕山大学大学生网络信息协会命令行工具")}`,
    "",
    `  ${style.bold("用法")}   yuna <命令> [参数]`,
    "",
    `  ${style.bold("命令")}`,
    ...commandRows.map(([name, summary]) => `    ${style.brand(name.padEnd(commandWidth))}  ${summary}`),
    "",
    `  ${style.bold("全局参数")}`,
    ...flagRows.map(([flag, description]) => `    ${flag.padEnd(flagWidth)}  ${description}`),
    "",
    `  ${style.bold("示例")}`,
    `    ${style.dim("$")} yuna join --with curiosity`,
    `    ${style.dim("$")} yuna posts -n 5 --tag 运维`,
    `    ${style.dim("$")} yuna read 1`,
    `    ${style.dim("$")} yuna read hello-yuna`,
    `    ${style.dim("$")} yuna projects --network public`,
    `    ${style.dim("$")} yuna lesson --term 2026`,
    `    ${style.dim("$")} yuna lesson --next`,
    `    ${style.dim("$")} yuna doctor`,
    `    ${style.dim("$")} yuna open projects`,
    `    ${style.dim("$")} yuna play packet`,
    "",
    "  安装与使用说明：https://www.yuna.team/cli",
    "",
  ];
  stream.write(lines.join("\n") + "\n");
}

const PACKET_HELP_LINES = [
  `  ${style.bold("packet · 数据包冒险")}`,
  "  你是数据包 []。先经过两个 R 路由（打卡点），再到 G 服务器（终点）。",
  "  TTL（体力）每步减 1，遇到 ~~ 链路拥塞时减 3；停着思考和撞墙不扣。",
  "  !! 丢包会消耗 1 次重传机会（护盾），没有机会时再遇到丢包就输了。",
  "  ++ 补充重传机会，** 是加分的缓存奖励。两个路由先去哪个都行。",
  "  方向键 / WASD 移动；不知道往哪走就按 T 看提示。",
  "  P / 空格暂停；H / ? 帮助；R 重开；N 新地图（已有步数时同键确认）；Q 退出。",
  "  Esc 关闭弹窗、取消确认或退出；结束后 Enter 重玩，V 查看传输复盘。",
  "  --seed <名字>  指定地图；名字相同，地图就相同。不指定时随机生成。",
  "  --json         只输出初始地图数据，不进入游戏。",
  "  自动保存同一地图的最好成绩和上次通关成绩，结束后比较分数和步数。",
  "  看提示不扣分，但会记录次数；站着不动反复查看只算一次。",
  "  每次启动默认随机地图；--seed yuna 可玩固定练习图。R 重玩当前图，N 换图。",
  "  默认铺满终端，缩放窗口会调整地图和布局；至少需要 42 列 × 18 行。",
];

const ONCALL_HELP_LINES = [
  `  ${style.bold("oncall · 今晚别宕机（运维部试玩版）")}`,
  "  撑过活动上线的 10 回合；每回合 2 次操作，Enter 结算，停着思考不扣资源。",
  "  1 扩容、2 清盘、3 散热、4 修复、5 备份、6 限流；界面显示成本和结算预测。",
  "  ↑↓ 选择、Space 执行；Z 撤销本轮操作；V 逐轮复盘，箭头翻页；H / ? 规则。",
  "  R 重玩同一局，N 新局（已有进度时同键确认）；Q / Esc 退出。至少 64 列 × 24 行。",
  "  --scenario welcome|live|archive：招新、直播、资料归档，默认 welcome。",
  "  --difficulty normal|hard：标准或挑战，默认 normal；两项选项只用于 oncall。",
  "  --daily：按北京时间生成当天固定局名（daily-YYYY-MM-DD），仅 oncall 可用；与 --seed 二选一。",
  "  --seed yuna 是固定练习局；--json 查看初始状态，不读取或写入成绩。",
  "  完成的胜负结果按场景、难度和种子保存本地最佳与上次成绩；提前退出不保存。",
];

function printCommandHelp(name: string, version: string, subcommand?: string): void {
  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name as CommandName] : undefined;
  if (!command) {
    printHelp(version);
    return;
  }
  const playGame = name === "play" && (subcommand === "packet" || subcommand === "oncall") ? subcommand : undefined;
  const headerName = playGame ? `play ${playGame}` : name;
  const headerSummary = playGame === "packet" ? "数据包冒险（离线小游戏）"
    : playGame === "oncall" ? "今晚别宕机（运维部试玩版）" : command.summary;
  const usage = playGame === "packet" ? "yuna play packet [--seed 名字] [--json]"
    : playGame === "oncall" ? "yuna play oncall [--seed 名字 | --daily] [--scenario welcome|live|archive] [--difficulty normal|hard] [--json]"
    : command.usage;
  const playBody = playGame === "packet"
    ? [...PACKET_HELP_LINES, "  完全离线，不请求网络，也不操作真实服务器。", "", `  ${style.dim("可用通用参数：--json、-h/--help、-v/--version；不接受 --base 或 --proxy。")}`]
    : playGame === "oncall"
    ? [...ONCALL_HELP_LINES, "  完全离线，不请求网络，也不操作真实服务器。", "", `  ${style.dim("可用通用参数：--json、-h/--help、-v/--version；不接受 --base 或 --proxy。")}`]
    : [
        ...PACKET_HELP_LINES,
        "",
        ...ONCALL_HELP_LINES,
        "  两款游戏都完全离线，不请求网络，也不操作真实服务器。",
        "",
        `  ${style.dim("可用 yuna play packet --help 或 yuna play oncall --help 单独查看说明。")}`,
        `  ${style.dim("可用通用参数：--json、-h/--help、-v/--version；不接受 --base 或 --proxy。")}`,
      ];
  const examples = playGame === "packet"
    ? ["yuna play packet", "yuna play packet --seed yuna", "yuna play packet --seed yuna --json"]
    : playGame === "oncall"
    ? ["yuna play oncall --seed yuna", "yuna play oncall --daily", "yuna play oncall --scenario live --difficulty hard --json"]
    : (command.examples ?? []);

  process.stdout.write(
    [
      "",
      `  ${style.bold(style.brand(headerName))} ${style.dim(`· ${headerSummary}`)}`,
      "",
      `  ${style.bold("用法")}   ${usage}`,
      "",
      ...(command.details ?? []).flatMap((line) => wrapText(line, terminalWidth(), "  ")),
      ...(command.details?.length ? [""] : []),
      ...(name === "play" ? playBody : [`  ${style.dim("全局参数同样可用：--json、--base、--proxy、-h/--help、-v/--version")}`]),
      "",
      `  ${style.bold("示例")}`,
      ...examples.map((example) => `    ${style.dim("$")} ${example}`),
      "",
    ].join("\n") + "\n",
  );
}

function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => i);
  for (let j = 1; j <= b.length; j++) {
    let prev = dp[0]!;
    dp[0] = j;
    for (let i = 1; i <= a.length; i++) {
      const temp = dp[i]!;
      dp[i] = a[i - 1] === b[j - 1] ? prev : 1 + Math.min(prev, dp[i]!, dp[i - 1]!);
      prev = temp;
    }
  }
  return dp[a.length]!;
}

/** 根据常见别名和编辑距离为拼错的子命令给出最接近建议。 */
export function suggestCommand(input: string): string | undefined {
  const normalized = input.trim().toLocaleLowerCase();
  if (!normalized || normalized.length > 24) return undefined;
  const aliases: Record<string, string> = {
    post: "posts",
    article: "posts",
    articles: "posts",
    project: "projects",
    lessons: "lesson",
    course: "lesson",
    courses: "lesson",
    game: "play",
    games: "play",
    packet: "play",
    oncall: "play",
    check: "doctor",
    diag: "doctor",
    status: "doctor",
  };
  if (Object.hasOwn(aliases, normalized)) return aliases[normalized];
  let best: string | undefined;
  let bestDistance = 3;
  for (const candidate of [...Object.keys(COMMANDS), "help"]) {
    const distance = editDistance(normalized, candidate);
    if (distance < bestDistance && distance <= Math.max(1, Math.floor(candidate.length / 2))) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

function unknownCommandMessage(input: string): string {
  const suggestion = suggestCommand(input);
  if (suggestion === "play" && (input.toLocaleLowerCase() === "packet" || input.toLocaleLowerCase() === "oncall")) {
    return `不认识的命令「${input}」。想玩小游戏请运行 yuna play ${input.toLocaleLowerCase()}。`;
  }
  return suggestion
    ? `不认识的命令「${input}」。你是不是想输入 yuna ${suggestion}？`
    : `不认识的命令「${input}」。用 yuna --help 查看全部命令。`;
}

function fail(error: unknown): number {
  if (error instanceof UsageError || error instanceof ApiError) {
    process.stderr.write(`${style.red("✗")} ${error.message}\n`);
    return 1;
  }
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${style.red("✗")} 出错了：${message}\n`);
  if (process.env.YUNA_DEBUG && error instanceof Error && error.stack) {
    process.stderr.write(`${style.dim(error.stack)}\n`);
  }
  process.stderr.write(style.dim("  加上 YUNA_DEBUG=1 可以看到调用栈。\n"));
  return 1;
}

export async function main(argv: string[], options: MainOptions = {}): Promise<number> {
  const version = options.version ?? VERSION;
  ignorePipeErrors();

  let parsed;
  try {
    parsed = parseCli(argv);
  } catch (error) {
    return fail(error);
  }

  if (parsed.flags.version) {
    process.stdout.write(`yuna ${version}\n`);
    return 0;
  }

  const [name, ...rest] = parsed.positionals;
  // 显式 --help 属于正常请求，返回 0；完全不带参数才按用法错误处理（返回 1）。
  if (parsed.flags.help && !name) {
    printHelp(version);
    return 0;
  }
  if (!name || name === "help") {
    if (name === "help" && rest[0] && Object.hasOwn(COMMANDS, rest[0])) {
      printCommandHelp(rest[0], version, rest[1]);
      return 0;
    }
    if (name === "help" && rest[0]) return fail(new UsageError(unknownCommandMessage(rest[0])));
    printHelp(version, name ? process.stdout : process.stderr);
    return name ? 0 : 1;
  }

  const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name as CommandName] : undefined;
  if (!command) {
    process.stderr.write(`${style.red("✗")} ${unknownCommandMessage(name)}\n`);
    if (!suggestCommand(name)) printHelp(version, process.stderr);
    return 1;
  }
  if (parsed.flags.help) {
    printCommandHelp(name, version, rest[0]);
    return 0;
  }

  const spec = COMMAND_SPECS[name as CommandName];
  const offline = "offline" in spec && spec.offline;
  try {
    const ctx: CommandContext = {
      // 离线命令不读取站点环境变量；仅保留共用上下文的类型兼容。
      api: new YunaApi({ base: offline ? "https://example.invalid" : parsed.flags.base }),
      flags: parsed.flags,
      positionals: rest,
      width: terminalWidth(),
      out: (line = "") => {
        if (!pipeClosed) process.stdout.write(`${line}\n`);
      },
    };

    const proxy = parsed.flags.proxy ?? options.proxy;
    if (name === "doctor") {
      let initializationError: unknown;
      try { await configureProxy(proxy); } catch (error) { initializationError = error; }
      return await runDoctor(ctx, { version, proxy: proxy !== undefined, initializationError });
    }
    if (!offline) await configureProxy(proxy);

    const result = await command.run(ctx);
    if (typeof result === "number") return result;
    // 终端会话收到 Ctrl+C / 信号时保留其退出码，避免启动器覆盖为成功。
    return offline && typeof process.exitCode === "number" ? process.exitCode : 0;
  } catch (error) {
    if (name === "doctor") {
      const message = "无法初始化诊断，请检查 --base 站点地址与 CLI 安装。";
      if (parsed.flags.json) process.stdout.write(JSON.stringify({ ok: false, version, error: { code: "CONFIGURATION_ERROR", message } }, null, 2) + "\n");
      else process.stderr.write(`${message}\n`);
      return 1;
    }
    return fail(error);
  } finally {
    if (!offline) await shutdownProxy();
  }
}
