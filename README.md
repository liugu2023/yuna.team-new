# YUNA 协会博客系统

这是燕山大学大学生网络信息协会（YUNA）的协会博客系统。项目部署在 Cloudflare Pages 上，使用 Pages Functions 提供后端接口，D1 保存文章和长期数据，R2 保存图片、PDF 等文件资源，Zitadel 负责登录鉴权。

这个仓库只保存网站框架、页面逻辑、样式和数据库迁移脚本；实际文章、固定页面内容、协会成员、名人堂和首页图库等数据都进入 D1。图片、头像、PDF 等二进制资源进入 R2。

## 功能概览

- 首页展示协会头图、最新文章、部门入口和底部相关服务。
- 普通文章使用 Markdown 编辑器维护，正文存入 D1。
- 协会成员按届数、部门、职位结构化维护。
- 名人堂独立维护头像、名称、职位、履历和联系方式。
- 固定页面内容可以从数据库读取和编辑。
- 后台支持数据库导出和强制导入，方便整站数据迁移。
- 图片和授课资料上传直接写入 R2，页面通过 `/media/...` 访问。
- 各部门拥有独立课表和学期授课主题，支持按部门、学期订阅日历，仅包含日期和起止时间已确定的课程。
- R2 上传支持小文件直传和大文件分片上传。
- 文章或固定 Markdown 页面发生改动后，会自动同步 Markdown 快照到私有 GitHub 仓库。
- Zitadel OIDC 登录后进入管理后台。

## 技术栈

- Cloudflare Pages：静态页面托管。
- Cloudflare Pages Functions：接口、鉴权、媒体读取。
- Cloudflare D1：文章 Markdown、站点结构化数据、会话、备份。
- Cloudflare R2：图片、头像、PDF 等二进制资源。
- Zitadel：OIDC 登录、用户身份和项目角色来源。
- TypeScript：Functions 类型检查。
- 原生 HTML/CSS/JavaScript：前台和后台界面。

## 目录结构

```text
AGENTS.md               前端设计规范：改 public/ 下的 HTML/CSS/JS 之前先读
public/                 前台页面、后台页面、静态资源
public/admin/           管理后台
public/styles/          全局样式：tokens → base → components → layout → fx 为全站基础层，pages/*.css 为页面样式（按 body class 限定作用域），<link> 顺序即层叠顺序；约定见 AGENTS.md
public/js/              前台交互逻辑，按功能拆成 core、markdown、nav 等模块，各页面只引用自己需要的
public/admin/js/        管理后台交互逻辑（state → editor → post-list → fixed-records → site-tools → main）
functions/              Cloudflare Pages Functions
functions/_shared/      鉴权、会话、D1、R2、HTTP 等共享逻辑
migrations/             D1 数据库迁移脚本
scripts/                旧内容迁移、媒体迁移、内容检查脚本
cli/                    命令行工具（独立 workspace 包 yuna-team，只读公开接口）
wrangler.toml           Cloudflare 绑定和公开环境变量
.dev.vars.example       本地 secret 示例
```

## 数据存储规则

D1 存储：

- 文章标题、摘要、状态、主要作者、协同作者、作者链接、头像、发布时间和 Markdown 正文。
- 固定页面 Markdown 内容。
- 协会成员、名人堂、首页图库等长期结构化数据。
- 后台登录会话。
- 站点记录的增量备份。

R2 存储：

- 文章内图片。
- 作者头像、成员头像、名人堂头像。
- 首页背景图。
- 授课资料、PDF、压缩包等资料文件。

仓库不再保存实际文章内容。重新部署 Pages 不会自动修改 D1 数据，也不会自动执行数据库迁移。

## 本地启动

安装依赖：

```bash
npm install
```

复制本地 secret 示例：

```bash
copy .dev.vars.example .dev.vars
```

在 `.dev.vars` 中填写：

```text
ZITADEL_CLIENT_SECRET=Zitadel Web 应用的 client secret
SESSION_SECRET=至少 32 字节的随机字符串
R2_MIGRATION_TOKEN=仅旧媒体迁移脚本写入 R2 时需要
R2_MIGRATION_PREFIXES=activates
GITHUB_BACKUP_TOKEN=GitHub fine-grained token，仅 Markdown 备份需要
```

初始化本地 D1：

```bash
npm run db:migrate:local
```

启动本地预览：

```bash
npm run dev
```

打开：

```text
http://localhost:8788
http://localhost:8788/admin/
```

`wrangler pages dev` 会同时启动静态页面、Functions、D1 和 R2 绑定。只打开 HTML 文件无法完整预览后台和接口功能。

### 本地模拟数据

```bash
npm run db:migrate:local
npm run db:seed:local   # 重置本地 posts / site_records 并写入模拟数据，可重复执行
npm run dev
```

`scripts/seed-local.mjs` 会生成 `scripts/seed-local.sql` 并写入本地 D1，同时往本地 R2 放入若干 PNG 占位图和附件（`/media/seed/...`）。数据包括：20 篇文章（含 2 篇草稿、2 篇 knowledge、两篇“样式全集”`style-gallery-a` / `style-gallery-b`）、首页公告与背景、首页/加入我们部分可编辑块、各页页脚、友链、三届成员与名人堂、三届授课计划、四个部门详情页，以及固定页面 `/page.html?p=about/yuna`（样式全集）和 `/page.html?p=guide/new-member`。

注意：该脚本会**清空本地** `posts`、`site_records`、`site_record_backups`，只作用于 `.wrangler/state`，不影响线上。

本地管理员登录（生产走 Zitadel，本地不可用），二选一：

- seed 会插入一条有效期到 2100 年、属于 `CONTROL_GROUP` 的会话，并在结束时打印一行 `document.cookie = "yuna_session=..."`。在 `http://127.0.0.1:8788` 的 DevTools 控制台执行它后刷新即可（Cookie 按主机区分，用 `localhost` 访问就在 `localhost` 下执行）。签名依赖 `.dev.vars` 的 `SESSION_SECRET`，改了 secret 需重新 seed 获取新值。
- 若 `.dev.vars` 配置了 `FALLBACK_ADMIN_USER` / `FALLBACK_ADMIN_PASSWORD`，也可以直接在 `/admin-login.html` 用备用账密登录。

## 课表日历订阅

`/lesson-plan.html` 是课表总览，开发部、网络安全部、运维部、组宣部和公开课分别使用 `/lesson-plan-dev.html`、`/lesson-plan-security.html`、`/lesson-plan-ops.html`、`/lesson-plan-publicity.html` 和 `/lesson-plan-public.html`。部门页展示对应部门的课程、累计统计和学期授课主题。选择学期后，部门目录、主题与最近课程一同切换，地址中的 `?term=<学期 ID>` 可用于分享；从目录或部门导航进入其他页面会保留当前学期。

管理员可在部门页的「编辑授课计划」中维护该部门的学期主题与课次；总览编辑器可统一管理学期名称、公共说明和所有部门。每个学期的独立主题保存在 `terms[].departmentThemes`（部门名到主题文本的映射），旧课次按已有 `department` 字段归属。四个部门未填写的主题显示「待公布」；公开课只维护具体课次，不设学期授课主题。不需要迁移旧数据。

授课资料以知识库为唯一来源。知识库构建时把五个分类页（`lessons/<方向>.md`）里的讲义清单汇总成 `https://docs.yuna.team/lessons-manifest.json`，官网经同源接口 `GET /api/lesson-resources` 读取（`functions/_shared/lesson-resources.ts` 校验字段，边缘缓存 5 分钟；知识库地址由 `KNOWLEDGE_BASE_URL` 配置）。授课计划各页的「授课资料」按钮（`data-lesson-resource="<方向>"`）默认链接到知识库对应分类页；清单显示该方向 0 篇讲义时自动换成禁用的「暂无内容」，读取失败则保留链接。某部门资料上线只需要在知识库分类页加讲义链接并部署，**官网不用改代码**。单个课次仍可用原有 `links` 直接链接讲义、课件或录播。

资料按钮的地址由页面结构维护：`data-block-href="fixed"` 忽略旧可编辑块中的地址，保留按钮文字编辑；「暂无内容」按钮带 `data-block-fixed`，不受旧文字和地址覆盖，也不进入编辑器。按钮在 HTML 与 `public/js/lesson-plan.js` 的 `lessonResourceActionHtml` 中渲染，清单字段约定见知识库仓库 `shared/lessons-manifest.mjs`，两边改动需同步。

复用官网 R2 附件时，知识库应使用完整 `https://www.yuna.team/media/...` 地址，官网课次的 `links` 也要保留附件直接链接。官网媒体清理不会扫描外站知识库正文，仅保留讲义链接可能让附件被误列为孤儿。

在授课计划页选择届次（学期），展开「订阅本学期课表」，使用「在日历中订阅」打开日历应用，或复制订阅地址，在日历应用的「通过网址订阅」中粘贴。Apple 日历可添加订阅日历；Google 日历网页版可通过「其他日历 → 通过网址」添加复制的 HTTPS 地址。需要持续同步时应订阅网址，单次导入 `.ics` 文件不会持续更新。

内网 HTTP 预览时，优先复制订阅地址后添加到日历应用。直接订阅按钮使用 `webcal://` 唤起日历，小米日历 17.10.8.21 会将它转换为 `https://`；若该端口仅提供 HTTP，会在建立连接时失败。生产环境使用 HTTPS，与此转换匹配。也可使用「下载日历文件」后单次导入。本站接口同时支持 GET 与 HEAD 检查。页面会提示可加入日历的课程数量；旧课表没有起止时间时，需在编辑器中补全真实时间，不能仅凭文件下载成功判断已有日程。

总览的学期订阅地址为 `/api/lesson-calendar.ics?term=<学期 ID>`，包含所有部门；部门页的订阅地址额外带 `department=<部门名>`，只订阅该部门，不随学期改名或课程排序变化。课程调整到其他部门时，原部门订阅会收到取消记录。日历只包含日期、开始时间和结束时间均已确定的课程；仅填写日期或时间待定的课程暂不加入，补全后随日历刷新出现。所有课程时间按北京时间（`Asia/Shanghai`）录入，日历应用会换算到用户所在时区。

管理员在「编辑授课计划」中填写起止时间；结束时间须晚于同一天的开始时间。改期请编辑原课次，取消请使用「已取消」状态。订阅保留课程标识与取消记录，删除已发布课次或把时间改回待定也会发出取消记录。客户端对取消事件的隐藏方式和刷新频率不同，不保证即时更新。

这项功能使用现有 `lesson-plan` JSON 记录，无需新增数据库迁移。保存时由服务器维护日历版本信息；直接覆盖数据库或整站强制导入不属于日常排课操作，可能破坏已有订阅的更新历史。

运行 `npm run lesson:test` 验证部门页面、主题编辑保存、日历生成、订阅接口和课程变更规则。本地模拟数据包含确定时间、仅日期与完全待定的课程，重新生成模拟数据会按既有规则清空本地数据。

## Cloudflare 资源

当前绑定名固定为：

```toml
[[d1_databases]]
binding = "BLOG_DB"
database_name = "cloudflare_markdown_blog"

[[r2_buckets]]
binding = "BLOG_BUCKET"
bucket_name = "cloudflare-markdown-blog"
```

如果是新环境，需要先创建 D1 和 R2：

```bash
npx wrangler d1 create cloudflare_markdown_blog
npx wrangler r2 bucket create cloudflare-markdown-blog
```

然后把 D1 返回的 `database_id` 写回 `wrangler.toml`。

线上执行 D1 迁移：

```bash
npm run db:migrate
```

注意：Pages 重新构建不会自动执行 D1 迁移。只要 `migrations/` 新增了脚本，就需要手动执行一次 `npm run db:migrate`。

## 生产环境 Secrets

Cloudflare Pages 项目名以控制台为准。当前线上项目使用过 `yuna-team-new`，设置 secret 时建议显式指定项目名：

```bash
npx wrangler pages secret put ZITADEL_CLIENT_SECRET --project-name yuna-team-new
npx wrangler pages secret put SESSION_SECRET --project-name yuna-team-new
npx wrangler pages secret put FALLBACK_ADMIN_USER --project-name yuna-team-new
npx wrangler pages secret put FALLBACK_ADMIN_PASSWORD --project-name yuna-team-new
npx wrangler pages secret put R2_MIGRATION_TOKEN --project-name yuna-team-new
npx wrangler pages secret put GITHUB_BACKUP_TOKEN --project-name yuna-team-new
```

说明：

- `ZITADEL_CLIENT_SECRET`：Zitadel Web 应用的客户端密钥。
- `SESSION_SECRET`：用于签名登录会话 Cookie，必须是随机长字符串。
- `FALLBACK_ADMIN_USER` / `FALLBACK_ADMIN_PASSWORD`：备用账密登录凭据，见下方“备用账密登录”。
- `R2_MIGRATION_TOKEN`：只用于旧媒体迁移脚本写入 R2，不具备后台管理权限。
- `GITHUB_BACKUP_TOKEN`：写入私有 GitHub 备份仓库的 token。

`wrangler.toml` 中的公开变量：

```toml
PUBLIC_BASE_URL = "https://www.yuna.team"
ZITADEL_ISSUER = "https://sso.welain.com"
ZITADEL_CLIENT_ID = "replace-with-zitadel-client-id"
ZITADEL_REDIRECT_PATH = "/auth/callback"
SSO_ALLOWED_HOSTS = ""
CONTROL_GROUP = "yuna-docs-edit"
R2_MIGRATION_PREFIXES = "activates"
GITHUB_BACKUP_REPO = ""
GITHUB_BACKUP_BRANCH = "main"
GITHUB_BACKUP_PATH = "yuna-blog"
```

GitHub Markdown 备份配置：

- `GITHUB_BACKUP_REPO`：目标仓库，格式为 `owner/repo`。
- `GITHUB_BACKUP_BRANCH`：目标分支，默认 `main`，需要提前存在。
- `GITHUB_BACKUP_PATH`：写入仓库内的目录前缀，默认 `yuna-blog`。
- `GITHUB_BACKUP_TOKEN`：GitHub fine-grained personal access token，至少需要目标仓库的 `Contents: Read and write` 权限。

保存文章、删除文章、编辑固定 Markdown 页面、导入数据库或迁移旧文章后，系统会在响应返回后自动同步 D1 里的 Markdown 快照到 GitHub。配置缺失时会跳过同步，不影响正常写入。

备份仓库建议使用独立私有仓库，不要把它绑定到 Cloudflare Pages 项目。这个同步只会向 GitHub 写入 Markdown 快照，不会调用 Cloudflare 部署；如果目标仓库本身被 Pages 监听，GitHub 提交仍然会触发 Pages 构建。

## Zitadel 配置

在 `https://sso.welain.com` 中创建 Web 类型 OIDC 应用，认证方式选择 Client Secret Basic。

Issuer：

```text
https://sso.welain.com
```

回调地址默认为：

```text
https://yuna.liugu.cc/auth/callback
```

站点支持通过多个 CNAME 域名访问。把额外域名写进 `SSO_ALLOWED_HOSTS`（逗号分隔，主机名或完整 origin 均可）后，登录会回调到用户实际访问的域名：

```toml
SSO_ALLOWED_HOSTS = "docs.example.com, blog.example.org"
```

同时要把每个域名的回调地址加入 Zitadel 应用的 Redirect URIs，例如 `https://docs.example.com/auth/callback`。不在名单内的域名会退回 `PUBLIC_BASE_URL` 的规范回调地址。

裸域(如 `yuna.team`)无法直接绑定为 Pages 自定义域时，可经外部 CDN(如阿里云 CDN)反代回源 `yuna-team-new.pages.dev`。此时需要在 CDN 上配置：

- 回源 HOST：`yuna-team-new.pages.dev`，回源协议 HTTPS。
- 自定义回源请求头：`X-Forwarded-Host: yuna.team`(Worker 只信任允许名单内的值，用于解析登录回调域名和 CSRF 同源判断)。
- `/api/*` 与 `/auth/*` 必须不缓存，且回源时透传 Cookie、查询串，响应中的 Set-Cookie 不能被剥离，否则登录态无法建立。

规范域名是 `PUBLIC_BASE_URL`（`https://www.yuna.team`），canonical、sitemap、日历订阅链接都用它。裸域的页面请求由根中间件 301 到 www（`functions/_shared/canonical-host.ts`，经 CDN 时按上面的 `X-Forwarded-Host` 识别）；`/api/*`、`/auth/*` 和写请求不跳，裸域仍保留在 `SSO_ALLOWED_HOSTS` 里。CDN 可以缓存这个 301。

本地开发时，如果需要完整测试登录，也需要在 Zitadel 应用中加入本地回调地址：

```text
http://localhost:8788/auth/callback
```

后台权限规则：

- `CONTROL_GROUP` 保留原变量名，但现在表示唯一控制权限角色。
- 登录用户必须拥有 `CONTROL_GROUP` 对应的 Zitadel 项目角色，才可以进入后台、管理文章、维护成员和名人堂、编辑固定 Markdown 页面、上传后台资源。
- 未登录用户，以及已登录但不在该组内的用户，都没有控制权限。
- `CONTROL_GROUP` 为空时，没有任何登录用户拥有控制权限。

在 Zitadel 项目设置中开启 **Assert Roles on Authentication**，创建与 `CONTROL_GROUP` 同名的项目角色，并通过 **Role Assignments** 把该角色分配给管理员。Zitadel 的普通组织成员关系或其他系统中的“用户组”不会自动成为项目角色。角色信息会在登录时写入会话；角色变更后，用户需要退出并重新登录。

## 备用账密登录

Zitadel 网关不可用时，后台入口页（`/admin-login.html`）提供备用账号密码登录，接口为 `POST /api/auth/password-login`。

- 仅当 `FALLBACK_ADMIN_USER` 与 `FALLBACK_ADMIN_PASSWORD` 两个 secret 都已配置时启用；缺任一个接口返回 404。
- 凭据核对通过后创建的会话与 OIDC 登录完全同构，用户组直接写入 `CONTROL_GROUP`，拥有全部后台权限；退出登录、会话过期逻辑一致。
- 密码务必使用高强度随机串（建议 24 位以上）。校验失败统一延迟约 0.8 秒并返回相同文案，不区分账号或密码错误。
- 失败限流（`functions/_shared/login-throttle.ts`，表 `login_failures`，迁移 `0013`）：同一 IP 15 分钟内失败 5 次、或全站 15 分钟内失败 30 次后返回 429 并带 `Retry-After`；登录成功清除该 IP 的计数。全站上限是为了挡换 IP 的分布式爆破，触发后管理员也需等待窗口结束。
- 这是应急通道：SSO 恢复后建议轮换或清空这两个 secret。

调试权限时，登录后访问：

```text
/api/auth/me
```

返回里的 `user.groups` 是从 Zitadel userinfo 角色 claim 提取并写入会话的项目角色（字段名为兼容旧会话而保留），`authz.controlGroupMatched` 会显示当前配置的角色名是否命中。

## 部署

方式一：通过 Cloudflare Pages 连接 Git 仓库。

- 构建命令：可以留空，或使用 `npm install`。
- 输出目录：`public`。
- Functions 目录：`functions`。
- D1 绑定名：`BLOG_DB`。
- R2 绑定名：`BLOG_BUCKET`。

方式二：使用 Wrangler 手动部署：

```bash
npm run deploy
```

部署前确认：

```bash
npm run typecheck
npm run db:migrate
```

## 协会项目与参与指南

- `/projects`：项目目录，支持搜索、按进展筛选、查看详情和项目 / 仓库链接。
- `/contribute`：独立参与指南，说明公开仓库的 Issue、Fork、PR 和评审流程；项目页的“了解参与方式”指向这里。
- 管理员登录后可在项目页新增、编辑、删除项目；页面介绍与参与指南文案沿用页内编辑。
- 项目可标注“公网 / 内网”并按访问范围筛选。旧数据缺少 network 字段时显示“待确认”，不根据 URL 推断；服务访问范围与源码仓库是否公开无关。
- 项目集合存入 `site_records` 的 `association-projects` JSON 记录，复用现有权限、站点导出和历史备份，不需要新增数据库迁移。
- 没有项目记录或项目列表为空时都展示空状态，不会回退成示例内容；接口错误单独提示并可重试。

## 招新收官页

- `/recap`：招新结束后对外说明本届已经结束、记录这一届的战报，并把没赶上的同学导到「下一次招新 / 公开课 / 知识库」三条路径。
- **入口由后台开关控制**：后台「站点维护 → 招新状态」切到「已结束」后，`/join` 会收起招新流程、报名按钮及报名区域，显示收官与咨询入口，首页主按钮由「了解加入方式」切为「查看收官情况」，sitemap 开始收录 `/recap`；切回「进行中」全部还原，不用改代码、不用发版。
- 状态存在 `site_records` 的 `recruitment-status`（JSON：`{ version, closed }`）。记录缺失、解析失败或接口出错时一律按「进行中」处理，所以首次部署不需要预置数据，也不会误显示「已结束」。
- 页面文案与四个数字（报名、覆盖院系、面试场次、录取）是 `recap-*` 可编辑块，管理员在页面上直接改；URL 不带年份，可长期复用。
- 数字以四格统计卡展示，手机端为两列。填入有效的报名与录取人数后自动显示一条录取占比；支持纯整数、千分位及「人 / 名」后缀，未填写或人数矛盾时不展示比例，页内编辑后即时更新。
- 首页和加入页由 `public/js/recruitment.js` 按 `[data-recruitment="open|closed"]` 切换。`/recap` 由服务器同步生成正文显隐、索引标记及分享摘要：进行中只显示提示并返回 `noindex`，结束后展示完整收官内容并允许索引，禁用 JavaScript 时同样有效。收官页及 sitemap 不缓存状态响应。
- 后续方向（AI 问答、现场签到、CLI 扩展等）见 [ROADMAP.md](ROADMAP.md)。

## 命令行工具（yuna CLI）

`cli/` 是一个独立的 npm 包（workspace，发布名 `yuna-team`，命令名 `yuna`），把站点公开接口搬到终端：招新信息、文章、项目、授课计划，也有离线数据包冒险。官网独立介绍页为 [`/cli`](https://www.yuna.team/cli)，从首页、加入页、项目页和页脚都可进入。首页和加入页的 `yuna join --with curiosity` 点击后复制最新已发布版本的临时运行命令。

当前源码另包含文章关键词搜索（`posts Docker`）、下一节课（`lesson --next`）、网络诊断（`doctor`）、完整代码与附件链接渲染，以及更详细的子命令帮助。发布状态见 `cli/CHANGELOG.md`；标为未发布的功能请先本地构建体验。

```bash
npm run cli:build        # 编译（tsc → cli/dist）
npm run cli -- posts -n 5
node cli/bin/yuna.mjs join --base http://127.0.0.1:8788   # 本地联调
```

- 命令：`join`、`posts`、`read <编号|slug>`、`projects`、`lesson`、`open <页面>`；全局 `--json`、`--base`（或 `YUNA_API_BASE`）、`--proxy`。
- 只读公开接口，不需要密钥，不写入线上数据；记录缺失时退回页面内置文案，项目为空时输出与网页一致的空状态。
- 运行时只有一个依赖（undici，在直连连接失败后的兼容重试或传了 `--proxy` 时加载）；单文件二进制通过 GitHub Release 分发。
- 发版：推 `cli-vX.Y.Z` tag 后由 `.github/workflows/cli.yml` 自动发布到 npm 并编译六平台单文件二进制挂到 Release；日常检查在 `.github/workflows/ci.yml`。
- 详见 [cli/README.md](cli/README.md) 与 [cli/PUBLISHING.md](cli/PUBLISHING.md)（发布步骤与 token 获取）。

## 管理后台

后台地址：

```text
/admin/
```

当前后台包含：

- 文章管理：创建、编辑、发布、保存草稿、删除文章。
- 协会成员：按届数、部门、职位维护成员。
- 名人堂：维护头像、名称、职位、履历和联系方式。
- 站点维护：手动同步 Markdown 备份、导出数据库、强制导入数据库、维护首页图库。
- 文章编辑器：维护主要作者及多位协同作者的署名、链接与头像，上传正文图片和附件资料，并自动插入 Markdown 链接。

数据库导出会生成完整 JSON 备份。数据库导入会以导入内容为准强制覆盖对应数据，操作前建议先导出一份当前数据。

资料文件保存在 R2。文章编辑器上传附件时，8MB 以内走普通上传，超过 8MB 自动按 8MB 分片上传并在 R2 合并。

## 数据迁移

旧 Markdown 固定页面迁移到 D1：

```powershell
$env:PUBLIC_BASE_URL="https://www.yuna.team"
$env:ADMIN_SESSION_COOKIE="登录后台后的 yuna_session Cookie 值"
$env:CONTENT_SOURCE_REF="旧内容所在的 git ref，例如 9e4fd12^"
npm run db:migrate-pages
```

旧动态文章迁移到 D1：

```powershell
$env:PUBLIC_BASE_URL="https://www.yuna.team"
$env:ADMIN_SESSION_COOKIE="登录后台后的 yuna_session Cookie 值"
npm run db:migrate-posts
```

旧授课资料、PDF、压缩包等文件迁移到 R2：

```powershell
$env:SITE_BASE_URL="https://www.yuna.team"
$env:R2_MIGRATION_TOKEN="与 Cloudflare Pages 中一致的 R2_MIGRATION_TOKEN"
$env:SOURCE_ROOT="D:\System\Desktop\yuna\yuna.team\docs"
npm run media:migrate
```

`media:migrate` 只迁移旧站 `public/activates` 下的授课资料。小文件直接上传，大文件自动使用 R2 multipart 分片上传。`R2_MIGRATION_TOKEN` 只允许写入 `R2_MIGRATION_PREFIXES` 配置的媒体前缀，默认是 `activates`。

这些迁移脚本只用于旧内容搬迁，日常写文章和传图片直接在后台完成。

## 常用命令

```bash
npm run dev               # 本地启动 Pages + Functions
npm run deploy            # 部署到 Cloudflare Pages
npm run db:migrate:local  # 本地 D1 迁移
npm run db:migrate        # 线上 D1 迁移
npm run typecheck         # TypeScript 类型检查
npm run content:check     # 检查内容链接
npm run db:migrate-pages  # 旧固定页面迁移到 D1
npm run db:migrate-posts  # 旧文章迁移到 D1
npm run media:migrate     # 旧媒体文件迁移到 R2
```

## 接口概览

公开接口：

- `GET /api/posts`：获取已发布文章列表。
- `GET /api/posts/:slug`：获取文章详情和 Markdown 正文。
- `GET /api/site?keys=a,b,c`：批量获取固定页面或结构化站点记录，缺失的 key 返回 null。
- `GET /media/:path`：读取 R2 媒体文件。

鉴权接口：

- `GET /api/auth/login`：跳转 Zitadel 登录。
- `POST /api/auth/password-login`：备用账密登录（需配置 fallback secrets）。
- `GET /auth/callback`：OIDC 回调。
- `POST /api/auth/logout`：退出登录。
- `GET /api/auth/me`：获取当前登录用户。

后台接口：

- `POST /api/posts`：创建文章，服务器生成与标题无关的 32 位十六进制随机 `slug`；请求中的 `slug` 不参与地址分配。
- `PUT /api/posts/:slug`：更新文章。
- `DELETE /api/posts/:slug`：删除文章。
- `PUT /api/admin/media/:path`：上传媒体到 R2。
- `POST /api/admin/uploads/init`：初始化 R2 分片上传。
- `PUT /api/admin/uploads/part`：上传一个 R2 分片。
- `POST /api/admin/uploads/complete`：完成 R2 分片上传。
- `POST /api/admin/uploads/abort`：取消 R2 分片上传。
- `POST /api/admin/github-sync`：手动同步 D1 Markdown 快照到 GitHub。
- `PUT /api/admin/site/:key`：更新站点记录。
- `GET /api/admin/export?download=1`：导出数据库数据。
- `POST /api/admin/import`：导入数据库数据。

文章使用 `/post?slug=<随机标识>` 访问，例如 `/post?slug=8f3d7a920c6e4b51a2d9e6047c8b1530`。首次保存草稿就分配永久标识，之后修改标题或发布文章都保留同一地址。已有文章不迁移，历史中文或标题形式的 `slug` 仍可访问；数据库导入恢复继续保留备份中的原地址。无需数据库迁移。运行 `npm run posts:test` 验证新建地址、碰撞重试、改标题与历史链接兼容性。

## 安全说明

- 不要把 `ZITADEL_CLIENT_SECRET`、`SESSION_SECRET`、`R2_MIGRATION_TOKEN`、`GITHUB_BACKUP_TOKEN` 提交进仓库。
- `SESSION_SECRET` 修改后，已有登录会话会失效。
- R2 文件通过后端接口输出，非图片类型会按下载文件处理。
- 联系方式链接会限制协议，避免写入危险链接。
- 数据库导入是覆盖型操作，执行前先确认导入文件来源可信。
- 公开接口不输出成员登录邮箱：文章的 `author_email`、站点记录的 `updated_by` 只保留在数据库和管理端导出里。
- 所有写请求（POST/PUT/DELETE）在中间件统一校验 Origin 头，跨站请求直接拒绝；无 Origin 的脚本客户端仍需各接口自身的鉴权。
- `public/_headers` 下发全站安全响应头（CSP、X-Frame-Options、HSTS 等），只覆盖静态资源；接口响应的安全头在代码中单独设置。
- 文章阅读计数按浏览器 Cookie 去重（30 分钟内同一篇不重复累计），计数写入在响应后异步执行。
