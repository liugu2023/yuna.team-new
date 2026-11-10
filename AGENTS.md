# AGENTS.md —— 前端设计与改版约定

给后续 AI / 协作者看的**前端开发规范**。动 `public/` 下的 HTML、CSS、JS 之前先读这份文件。
非前端部分（Pages Functions、D1/R2、部署、迁移、CLI 发布）见 `README.md`。

本文件是设计约定的**唯一权威**。仓库里曾有一份 `.ui-notes/SYSTEM-v2.md`（改版过程笔记），
该目录已被 `.gitignore` 排除，不会随仓库分发；内容已并入本文件。

---

## 0. 硬约束（先看这一节）

这些是用户在改版中明确确认过的底线，违反即为回退：

1. **保留品牌配色**：浅底 + 品牌蓝 `#0a6fb1` 色阶 + 墨色文字。品牌蓝只作重点（主按钮、链接、焦点、选中态、少量渐变光晕）。不要换色相、不要加杂乱高饱和配色。
2. **不用 emoji**。装饰用 CSS 画（箭头用 `.arrow`）或文字符号。
3. **不做大面积深色区块**。深海军蓝（`--navy-*`）只作小面积点缀（如部门卡里的终端小窗），通过 `.theme-dark` 容器实现。用户否决过深色「加入我们」大带。
4. **简约但第一眼惊艳**：排版驱动、大量留白、精确网格、层次靠 1px 细线与极轻阴影，不靠投影和堆料。
5. **只用 tokens 变量**，页面 CSS 不写新的硬编码色值（`#fff`、mask 里的 `#000` 除外）。
6. **不写 `!important`**，例外只有 `[hidden]` 与 `prefers-reduced-motion` 块（`scripts/check-css.mjs` 会拦）。
7. **页面级 CSS 一律以 body class 开头**（`.page-articles .control-row {…}`），不写裸选择器，否则串页。
8. **被 JS 读取的 class / `data-*` 不改名**。要改必须同时改 JS 和所有引用它的 HTML（见第 6 节）。
9. **所有功能必须保持可用**：后台编辑、页内文案编辑、图片/资料上传、登录、授课计划编辑。改结构时同步改驱动它的 JS，并保证空值安全。
10. **可访问性**：WCAG AA 对比度、`focus-visible`、skip-link、语义标签；触屏热区 ≥40px；移动端输入框 16px（防 iOS 自动缩放）。
11. **断点只用 1024 / 720**。
12. **`prefers-reduced-motion` 下关闭全部动效**（内容直接可见、计数显示终值、轮换停在第一个词）。
13. **不联网、不看截图/图片**来判断视觉效果（改版期间的既定工作方式）；结论基于源码与 DOM 实测。
14. 改完必须过第 9 节的自检命令。

---

## 1. 目录与分层

```
public/
  *.html                前台页面（每页一个 body class）
  admin/index.html      后台控制台
  styles/
    tokens.css          设计变量 + .theme-dark（唯一变量来源）
    base.css            reset、排版、可访问性、通用工具类
    components.css      跨页组件（按钮、表单、卡片、弹窗、正文…）
    layout.css          外壳（顶栏、页头、主体网格、版式模式、页脚）
    fx.css              动效与小巧思（reveal、聚光、装饰背景…）+ reduced-motion 总开关
    pages/*.css         页面专属样式，按 body class 限定作用域
  js/                   前台交互，按功能拆模块；页面只引用自己需要的
  yuna-ui.js            轻量增强脚本，所有页面最后加载
  images/               campus-bg.webp（校园背景）、logo.svg、og-image.png
```

**层叠顺序即 `<link>` 顺序**（后覆盖前），每个页面固定五层基础 + 1 个页面文件：

```html
<link rel="stylesheet" href="/styles/tokens.css" />
<link rel="stylesheet" href="/styles/base.css" />
<link rel="stylesheet" href="/styles/components.css" />
<link rel="stylesheet" href="/styles/layout.css" />
<link rel="stylesheet" href="/styles/fx.css" />
<link rel="stylesheet" href="/styles/pages/xxx.css" />
```

`<head>` 里还要有这一行（无 JS 时 `.reveal` 不隐藏，避免内容永远不可见）：

```html
<script>document.documentElement.classList.add("js");</script>
```

### 页面矩阵（当前实际状态）

| 页面 | body class | pages/*.css | 备注 |
|---|---|---|---|
| index.html | `page-home home-page` | home | 用 `.hero-wrap`，**无** `.page-wrap`；`<main id="content">` |
| articles.html | `page-articles` | articles | |
| post.html | `page-post` | articles | |
| page.html | `page-page` | team | 固定 Markdown 页，含 `?record=` 成员记录 |
| team.html | `page-team` | team | |
| departments.html | `page-departments` | departments | |
| department-{dev,ops,publicity,security}.html | `page-department page-department-{dev,ops,publicity,security}` | departments | |
| join.html | `page-join join-page` | join | |
| lesson-plan.html | `page-lesson` | lesson | |
| lesson-plan-{dev,ops,public,publicity,security}.html | `page-lesson` + `data-lesson-department="开发部/运维部/公开课/组宣部/网络安全部"` | lesson | 部门课表按 `data-lesson-department` 过滤 |
| projects.html | `page-projects` | projects | |
| contribute.html | `page-contribute` | contribute | |
| recap.html | `page-recap` | recap | 招新收官页；`<main id="content">` |
| cli.html | `page-cli` | cli | CLI 产品页；`.cli-hero-wrap`，**无** `.page-wrap`；`<main id="content">` |
| admin-login.html | `page-admin-login` | login | `<main class="login-stage">` |
| admin/index.html | `page-admin` | admin | 后台控制台，不加校园背景 |
| functions/admin/_middleware.ts:42 | `page-403` | login | 403 页由中间件内嵌输出，改 login.css 时注意 |
| knowledge.html | `page-knowledge` | 无 | 纯跳转页，无外壳 |

---

## 2. 设计变量（tokens.css）

**原色**：`--blue-50…900`（**600 = `#0a6fb1` 品牌蓝**）、`--navy-700/800/900/950`、`--ink-900/700/500/300`，以及给 `rgba()` 用的 `--ink-rgb`、`--brand-rgb`、`--glow-sky`。

**语义色**（组件只用这些；`.theme-dark` 会整体重映射）：
`--c-bg`（页面底）`--c-bg-2` `--c-surface`（卡片）`--c-surface-2` `--c-surface-glass`；
`--c-line`（默认 1px 细线，墨色 8%）`--c-line-strong`；输入框边框 `--c-border` `--c-border-strong`；
`--c-text` `--c-text-2` `--c-text-3`（最浅，仍满足 AA）；
`--c-brand` `--c-brand-hover` `--c-brand-soft` `--c-brand-strong` `--c-accent-b`；
`--c-success/-soft` `--c-warning/-soft` `--c-danger/-soft` `--c-focus`。

**组件级**（深色主题整体替换）：`--btn-primary-*`、`--spot-color`、`--spot-fill`、`--grad-text`、`--grid-dot`、`--glass*`、`--menu-bg`、`--scrim`、`--ring`。

**字体**：`--font`（正文）、`--font-display`（标题）、`--font-mono`（眉标、编号、代码）。

**字号阶梯**：`--fs-2xs 11` `--fs-xs 12` `--fs-sm 14` `--fs-base 16` `--fs-md 17` `--fs-lg 18` `--fs-xl 22` `--fs-2xl 28` `--fs-3xl clamp(30,3.6vw,40)` `--fs-4xl clamp(34,4.8vw,56)` `--fs-display clamp(44,7vw,88)`。
行高/字距：`--lh-display 1.05` `--lh-heading 1.2` `--lh-body 1.7`；`--tracking-display -.035em` `--tracking-heading -.02em` `--tracking-eyebrow .14em`。

**间距**：`--space-1…10` = 4/8/12/16/24/32/48/64/96/120。
**圆角**：`--r-xs 6` `--r-sm 10` `--r-md 14` `--r-lg 20`（卡片）`--r-xl 28`（bento、大带）`--r-pill`。旧名 `--radius-sm/--radius/--radius-lg` 仍在用，新代码别再用。
**阴影**：`--shadow-xs/sm/md/lg`（墨色、分层、极轻）、`--ring`（焦点外圈）。
**尺寸**：`--max 1200`、`--max-prose 720`、`--gutter`（桌面 24 / ≤720px 16）、`--topbar-h 56`、`--topbar-offset`、`--header-space`（= 顶栏总占位）。
**动效**：`--ease cubic-bezier(.2,.8,.2,1)`、`--ease-in-out`、`--dur-1…4`（.15/.25/.4/.6s）、`--motion`。
**层级**：`--z-raised 2` `--z-topbar 100` `--z-modal 150` `--z-skip 200`。

### 深色主题
任意容器加 `.theme-dark`，内部按钮、标签、卡片、tabs、正文颜色自动换成深海军蓝版本，不需要写第二份样式。**只用于小面积点缀**（第 0 节第 3 条）。

---

## 3. 排版与间距节奏

- 正文 16px / `--lh-body 1.7`；`.lead` 导语 18px；标题字重最高 700。
- `.display` 是展示级标题（`--fs-display`）；`.text-gradient` 只给一两个关键词用，别整段（`background-clip:text` 必须留 `padding-bottom:.1em` 且行高 ≥1.1，否则字形下沿被裁）。
- `.eyebrow`（等宽大写小字 + 前置短线）作区块眉标，`.eyebrow.is-plain` 去掉短线。
- 工具类：`.meta`（小号灰字）`.muted` `.error` `.mono` `.num-tabular` `.sr-only`。

**全站只有一个间距节奏：`--section-gap`（桌面 64px、≤720px 48px）**。这是 2026-09-29 收紧留白时定下的模型，务必沿用：

- `.section` 自身**没有**上下内边距；相邻区块的间距由 `margin-top: var(--section-gap)` 给（`.main > section + section`、`.main > .shell + .shell`）。
- `.main` 顶部内边距为 0，底部收尾用 `--section-gap`；`.page-hero` 的底部留白同样是 `--section-gap`。
- **不要再给某个 `.section` / 某页 hero 单独写 `padding` 或 `margin` 来「调间距」**（各页曾写覆盖规则对抗叠加，已全部删除）。要改全站节奏就改 `--section-gap`；平板（721–1024）目前跟随桌面 64px，如需单独一档在 tokens.css 加 1024px 媒体查询。
- 手机端 48px 的依据：页头顶部内边距本来就是 `--space-7`（48px），上下对齐；且不引入魔法数字。

---

## 4. 外壳结构（layout.css）

### 顶栏
```html
<header class="topbar">
  <div class="shell topbar-inner">
    <a class="brand" href="/"><img src="/images/logo.svg" alt="" /><span>YUNA.BLOG</span></a>
    <nav class="nav" aria-label="站点导航">
      <a href="/">首页</a> …
      <a class="active" href="/xxx.html" aria-current="page">当前页</a>
      <a class="nav-cta" href="/join.html">加入我们</a>
      <span data-user-nav data-login-label="后台入口"><a href="/admin-login.html">后台入口</a></span>
    </nav>
  </div>
</header>
```
- 悬浮胶囊，玻璃层在 `.topbar-inner::before` 上；**不要把 `backdrop-filter` 移到 `.topbar/.topbar-inner` 本身**，否则移动端 fixed 菜单会被困在胶囊里。
- 顶栏不占文档流（`margin-bottom: -header-space`），所以**每个页面第一个区块必须自己留 `padding-top: var(--header-space)`**（`.page-wrap`、首页 `.hero-wrap`、`.cli-hero-wrap` 已处理）。
- 状态类由 JS 切换：`.is-scrolled`、`.nav-open`、`.topbar-hide`；body 加 `.menu-open` 锁滚动。当前页滑动指示器 `.nav-indicator` 由 yuna-ui.js 插入；没有指示器时 `.active` 自带 `rgba(var(--ink-rgb), .06)` 浅底（`layout.css:108`），**≤1024px 时这条被改成 `background: none`，当前态改用小圆点 `::after`**（`:235`、`:237`）。
- `.nav-cta`：墨色胶囊「加入我们」（`background: var(--ink-900)`，悬停与当前态转 `--navy-700`，`layout.css:135`、`:146`；`order: 2` 使它排在默认 `order: 0` 的其它导航项之后，即桌面最后一个）；当前页是 join 时写 `class="nav-cta active" aria-current="page"`（见 `join.html:37`），移动端菜单里是 52px 整宽胶囊。
- ≤1024px：汉堡按钮 + 全屏菜单，链接逐条错开入场（`--i` 由 JS 写）；点链接/空白/Esc/焦点移出/变宽都会关闭。参考实现在 `public/js/nav.js`。

### 子页页头
```html
<div class="page-wrap">
  <section class="shell page-hero">
    <div class="reveal" data-editable-block="…">
      <p class="eyebrow" data-block-field="eyebrow">Articles</p>
      <h1 data-block-field="title">…</h1>
      <p class="lead" data-block-field="lead">…</p>
      <div class="hero-actions">…按钮…</div>
      <div class="page-kpi"><div><strong>…</strong><span>…</span></div>×3</div>
    </div>
  </section>
</div>
<main class="main page-main" id="content">…</main>
```
页面可以在自己的 CSS 里强化页头，但要保留这套类名（其它页面和 403 页都在用）。首页 hero 用 `.hero-wrap > .hero-bg + .hero-fx(.fx-dots/.fx-glow) + .shell.hero`。

**校园背景（全站）**：首页 hero 用 `/images/campus-bg.webp` 整幅显示（`home.css`，后台配置头图时由 `home.js` 覆盖）；所有子页页头由 `.page-wrap` 统一带同一张图（比首页含蓄：照片 `cover`、左侧标题区罩 88% 浅色近乎纯底色、中部 66%、右侧 22% 逐渐露出，底部融进 `--c-bg`）；`≤1024px` 或触屏时背景从 `fixed` 改成 `scroll`（`layout.css:902`）；`≤720px` 没有左右分栏的余地，改成**近乎均匀的浅色罩（62%→74%）**，所以手机端照片比桌面右半更糊、比左半更透，不是「罩层更淡」。后台入口与 403 用 `.login-stage` 淡化背景；**后台控制台不加**。新增罩层只能更淡地露照片——深色标题叠在照片上必须保持 AA。

### 主体与页脚
- `.main`（底部由 `--section-gap` 收尾）、`.content-grid`（主栏 + 320px 侧栏，≤1024 单列）、`.section-title`（旧页面区块标题）。
- 页脚结构（实测）：`.site-footer > .shell.site-footer-main`（品牌段 + `.site-footer-cli` 入口 + `.site-footer-nav` 三列链接）+ `.shell.footer`（两个 `<span>`）。
- **`.footer` 是 `public/js/footer.js` 的挂载点**：它读 `.footer`、取其中 span 作左右文案、插入友链区、管理员时追加编辑按钮。类名与两个 span 不能动。
- 页脚不再有大号「YUNA」字标（用户否决，已全站删除，不要再加）。页脚导航是静态 HTML，每页一份：`public/*.html` 里除 knowledge.html（跳转页）外都带页脚，403 页另有一份，改链接要把它们同步。

---

## 5. 组件清单（components.css）

组件皮肤是同一套：白底、1px `--c-line`、`--r-lg`、`--shadow-xs`、24px 内边距。写新组件前先看这里有没有现成的。

**按钮**：`.btn` + 修饰 `.primary` `.secondary` `.ghost` `.ink` `.danger`；尺寸 `.lg`（48px，首屏 CTA）`.compact`（32px）`.block`（整宽）。全部胶囊形。禁用态 `.btn:disabled`、`.btn[aria-disabled="true"]`（另加 `pointer-events:none`，写在 `<a>` 上也点不开）、`button:disabled`。
- **悬停只写在 `@media (hover: hover)` 里，并跳过禁用**（`:not(:disabled, [aria-disabled="true"]):hover`）：触屏点完不会"粘住"悬停色，禁用的危险按钮悬停也不会变成整块红。新写按钮/胶囊的悬停照此办理。
- **处理中**：`<button aria-busy="true">` 在文字左侧画转动细环（`fx-spin`，reduced-motion 下停成静止缺口环）。JS 一律用 `core.js` 的 `setButtonBusy(button, busy)`（同时管 `disabled` 与 `aria-busy`，空值安全）；后台 `withLockedButtons` 会锁住整组按钮、只给真正被点的那个加处理中。旁边 `.meta` 的"正在保存..."文字照旧保留。
- `.ink` 的颜色走 `--btn-ink-*`（`.theme-dark` 里换成浅色半透明），顶栏 `.nav-cta` 共用这组变量；`.primary` 按下时阴影收到 `--btn-primary-shadow-active`。
`.arrow` 是 CSS 画的箭头，放在 `a`/`button` 的直接子级，悬停或键盘聚焦时箭杆伸出、箭头前推 —— 不要用文字或 emoji 箭头（`posts.js` 模板里的「阅读全文 →」是历史文案，可以不动）。`.arrow-link` 是区块头右侧的品牌色文字链接 + 箭头。`.icon-button` 是 36px 圆形图标按钮（弹窗关闭）；关闭按钮写 `class="icon-button is-close"`，叉号由 CSS 画（按钮里的"×"文字保留作兜底、被隐藏），悬停时旋转 90°。不带 `.btn` 的 `button.danger` 是后台 30px 小号危险按钮。注意危险态的选择器是 `.btn.danger, button.danger`（`components.css:63`）：写在 `<button>` 上可以只用 `.danger`，写在其它元素上必须用 `.btn.danger`。

**标签 / 胶囊 / 键帽**：`.tag`（24px 胶囊）+ `.is-brand/.is-success/.is-warning/.is-danger`；`.contact-row` 是一行标签容器。**容器 `[data-block-tags]` 被 `editable-blocks.js` 读取，不能改名**；它内部用 `.contact-row` 排一行、单项是 `.tag`（`posts.js` 与 editable-blocks 都往这里填内容）。`.pill` + `.pill-dot` 是公告式胶囊（圆点带脉冲）。`kbd` / `.kbd` 键帽，配合 `.input-affix` 做输入框内提示（聚焦或输入后自动淡出）。

**表单 / 上传 / 筛选**：`input/select/textarea`、`.admin-input`、`.search-input`、`.select-input` 统一 **`min-height: 40px`**（是最小高度，不是固定高度）、圆角 `--r-sm`、聚焦时品牌蓝边 + `--ring` 外圈。`textarea` 单独覆写为 `min-height: 120px`（`components.css:264`），所以它不是 40px。
`.control-row`（筛选行，文章列表与后台共用）、`.editor-shell`、`.admin-form`（label 竖排）、`.inline-uploader`（上传行）、`.editor-actions`（按钮行）、`.dropzone`（新拖拽区）。
拖拽态 `.is-dragover`（`textarea.is-dragover` / `.dropzone.is-dragover`，由 `page-editor.js` 与后台 main.js 切换，**类名不能改**）。
`.filter-chips > .filter-chip`：34px 胶囊，可带 `> span` 等宽计数，选中 `.is-active`（JS 同步 `aria-pressed`）。文章列表标签筛选（posts.js）与授课计划部门筛选（lesson-plan.js）共用；JS 只认 `data-*` 钩子，类名只管外观。

**空状态**：`.empty-state`（虚线框 + 线条小图 + 一句话）、`.empty-state.error`（posts.js 出错时生成）、`.empty-state.is-compact`；放在 `:is(.aside-card, .aside-list, .modal, .admin-list, .editor-shell)` 内会自动小号化。文案写人话，可以轻松一点。

**卡片**：基底类共 9 个，皮肤完全相同 —— `.card` `.aside-card` `.knowledge-card` `.resource-card` `.member-card` `.visual-card` `.login-card` `.tool-card` `.surface-card`（新代码用这个中性名）。
可点卡：`a.card:hover`、`.resource-card:hover`，或加 `.is-interactive`。**`.is-interactive` 只在 `.card` 与 `.surface-card` 上生效**（`.card.is-interactive`、`.surface-card.is-interactive`，`components.css:491`），写在其它卡片类上不会命中。悬停效果是上浮 2px + `--shadow-md`。
卡内通用件：`.card-footer`（底栏两端对齐）、`.read-more`、`.meta`、`.pipeline > .pipeline-row > strong + span`（「标签：值」行，`editable-blocks.js` 的 `[data-block-rows]` 生成）。
侧栏：`.aside-card h3` + `.aside-list > a` + `.aside-list a.active` + `.aside-meta`。
头像/作者：`.avatar`（48px 圆）、`.image-avatar`、`.author-collection`、`.author-byline`、`.author-chip > .author-avatar`。
分页：`.pagination > .btn.compact + .pagination-info`（posts.js 生成）。

**标签条 tabs**：容器 `.tabs` `.team-term-switcher` `.resource-tabs`（后台另有 `.admin-tabs`，基类定义在 `pages/admin.css`）；项 `.tab` `.team-term-button` `.resource-tabs > button|a`。默认是**分段胶囊**（灰底槽 + 白色选中块），选中 `.active` 或 `.is-active`（JS 切换，**不能改名**）；下划线版 `.tabs.is-underline`；横向溢出时 yuna-ui.js 自动加 `.scroll-more`（右侧渐隐）。**`.scroll-more` 单独用无效**，选择器写成 `.tabs.scroll-more` / `.team-term-switcher.scroll-more` / `.resource-tabs.scroll-more` / `.admin-tabs.scroll-more`（`components.css:703`）。容器类名被 yuna-ui.js 读取，不能改。

**弹窗**：骨架 `.modal-overlay[hidden] > .modal > .modal-head(h2 + p.meta + .icon-button) + .modal-body [+ .modal-foot]`，body 加 `.modal-open` 锁滚动。遮罩 `--scrim` + 轻模糊，面板 `--r-lg` + `--shadow-lg`，进场关键帧 `overlay-in` / `modal-in`；≤720px 全屏；宽弹窗在页面 CSS 覆盖 `.modal { max-width }`。
`.modal-foot`：固定底栏（不随 `.modal-body` 滚动），顶部细线；左 `p.meta` 状态文字（空时自动收起），右 `.editor-actions` 或按钮；≤720px 按钮等分整宽。

**页内文案编辑**：带 `data-editable-block` 的元素被 JS 加 `.editable-block`；管理员登录后追加 `.editable-block-actions > button.btn.secondary[data-edit-block]`。按钮浮在块右上角，悬停/聚焦时出现，同时块外出现品牌色虚线轮廓；触屏设备常显并回到文档流。块本身需要是定位上下文（`position: relative`）；若按钮位置与设计冲突，在页面 CSS 里覆盖 `.xxx > .editable-block-actions { top/right }`（首页 `.stat`、`.home-dept` 有示例）。

**正文 `.article-body`**（文章、固定页、部门页、后台预览共用，17px/1.85）：
- 标题带 `scroll-margin-top` 和 `#` 锚点 `.heading-anchor`（悬停出现、触屏半透明常显、跳转后短暂变品牌色）。
- 代码块 `.code-block > .code-block-head(.code-block-lang + button.code-copy)`，复制成功加 `.code-copy.is-done`（浅绿底 + CSS 对勾）、失败加 `.is-failed`，按钮有 76px 最小宽度防止文案切换时跳动；表格 `.table-wrap`（外圈圆角细边 + 横向滚动）；`.link-button`、`.attach-item`；提示块 `.custom-block.tip/.note/.warning/.danger` + `.custom-block-title`；`.article-body > .empty-state:only-child`；`hr` 是居中短线。
- 增强脚本：`markdown.js` 的 `enhanceArticleBody(el)`（幂等）给 h1–h4 分配 `article-…` id 并追加 `.heading-anchor`，把 `<pre>` 包成 `.code-block`。yuna-ui.js 会扫描页面上所有 `.article-body`（含之后插入/重渲染的）自动调用，posts.js 渲染文章后也会调用一次。**新页面只要把 Markdown 渲染进 `.article-body` 就自动获得这些增强。**
- 正文自身不画边框/底色；需要面板时由页面给**外层容器**加（`[data-static-page] > .article-body`、`[data-department-markdown-page] > .article-body`），不要在面板里再套一层卡片。

后台专属类（`.admin-list`、`.admin-tabs` 基类等）定义在 `public/styles/pages/admin.css`，不在本文件。

---

## 6. 小巧思 API 与 JS 钩子（yuna-ui.js / fx.css）

全部由 `public/yuna-ui.js`（无依赖、空值安全、所有页面最后加载）和 `fx.css` 提供。`prefers-reduced-motion` 下全部关闭。

| 想要的效果 | 写法 | 说明 |
|---|---|---|
| 入场淡入上移 | `class="reveal"` | 进视口加 `.visible`（IntersectionObserver，rootMargin `0px 0px -8% 0px`），同批自动错开 ≤350ms。变体 `.is-scale` / `.is-fade`；自定义 `style="--reveal-delay:120ms"`。JS 模板想立即可见就写 `reveal visible`（动画仍播一次）。**无 JS 时不隐藏**（只在 `html.js` 下生效）。 |
| 鼠标聚光边框 | `class="spotlight"` 或父级 `data-spotlight` | 父级写法只作用于直接子元素 `> *`；pointermove 写 `--x`/`--y`（rAF 节流，仅鼠标）。元素需 `position:relative`（`.spotlight` 自带）。颜色随 `--spot-color`/`--spot-fill`，深色主题自动变。因占用 `::before/::after`，页面 CSS 不要再给同一元素写这两个伪元素。 |
| 数字计数 | `<span data-count="1280">1280</span>` | 进视口（threshold .5）从 0 滚到目标值（`toLocaleString("zh-CN")`）；之后改写 `data-count` 会从当前值继续滚（首页文章数/阅读量由 posts.js 写 `[data-home-count]`）。 |
| 关键词轮换 | `<span data-rotator><span class="rotator-word">A</span><span class="rotator-word">B</span></span>` | 每 2.6s 换一个词，宽度平滑过渡。**JS 只认 `[data-rotator]` 和 `.rotator-word`**，`.rotator` 只是 CSS 类。记得另写 `.sr-only` 读屏版本。 |
| 按键聚焦 | `data-hotkey="/"` | 非输入态、无弹窗时按该键聚焦元素（输入框 `select()`）。配合 `.input-affix > kbd` 显示提示。 |
| 阅读进度细线 | `<div data-scroll-progress="[data-article]">` | 写 `--progress`（0–1），属性值是选择器时只统计该元素范围，空值统计整页。**`.scroll-progress` 只是 CSS 类。** |
| 背景点阵 / 网格 / 柔光 | `.fx-dots` `.fx-grid` `.fx-glow`（`.is-sky` 浅天蓝版） | 纯 CSS 装饰，放在 `position:relative; isolation:isolate; overflow:hidden` 的容器里并加 `aria-hidden`。柔光可调 `--glow-size --glow-alpha --glow-dur`，自带缓慢漂移。 |
| 渐变高光字 / 闪烁光标 / 箭头推动 | `.text-gradient` / `.fx-caret` / `.arrow` | 纯 CSS。 |
| 共用关键帧 | `fx-ping` `fx-halo` `fx-flow` `fx-target-flash` | 纯 CSS（fx.css），不要各页再写一份。`fx-ping` 可调 `--ping-from/--ping-to/--ping-alpha`。 |
| 横滑渐隐 | 容器 `.tabs` / `.team-term-switcher` / `.resource-tabs` / `.admin-tabs` 出现滚动余量时加 `.scroll-more` | 这 4 个容器类名都被 JS 读取，不能改。 |
| 命令行胶囊复制 | `[data-copy-command="npx -y …"]` | 点击复制，成功加 `.is-copied` 并短暂改文案；失败直接显示命令。 |
| 后台标签页 | `[data-admin-tab]` / `[data-admin-panel]` | 同步 `.active`/`.is-active`/`aria-pressed`，支持 `#hash` 与 `?tab=`。 |
| 办公室地图 | `[data-office-map]`（team.html 东/西区各一个） | 读 `data-map-lat` / `data-map-lng` / `data-zoom`（兼容 `data-lat`/`data-lng`），把高德瓦片填进必需的子元素 `.office-map-tiles` 并平移，另生成 `.office-map-zoom` 按钮。**`.office-map-tiles` 缺失时 JS 直接 return，地图静默失效。** |
| 正文自动增强 | 页面上所有 `.article-body` | yuna-ui.js 自动调用 `window.blog.enhanceArticleBody`（markdown.js），见第 5 节。 |

`.js` 类由每页 `<head>` 的内联脚本添加；fx.css 的隐藏规则都带 `.js` 前缀，所以禁用 JS 时内容直接可见。

**yuna-ui.js 的其它职责**（原有功能，保持可用）：汉堡菜单与全屏导航、顶栏滚动态与隐藏、当前页滑动指示器、横滑渐隐、后台 tab、办公室地图。它**不挂 `window.blog`**，并且反向依赖 `window.blog.enhanceArticleBody`（所以 markdown.js 必须在它之前）。
它用 `MutationObserver` 观察 `document.body`（`childList/subtree/attributes`，只过滤 `data-count`），rAF 节流后重跑扫描，因此 JS 模板生成的节点也能用上面这些能力；另有一个只挂在站点导航上的 observer，用于登录态链接被异步替换后重新定位指示器。

**reduced-motion**：yuna-ui.js 加载时求值一次 `matchMedia("(prefers-reduced-motion: reduce)")`（不是响应式监听）；CSS 总开关在 `fx.css` 末尾，覆盖 `.js .reveal` 并关掉聚光伪元素。

**core.js 提供什么**：`window.blog` = `fetchJson` / `fetchSiteRecord` / `formatDate` / `formatDay` / `formatViews` / `escapeHtml`；另有一批顶层全局函数（`currentUser`、`safeLinkUrl`、`setupModalDismiss`、`saveSiteJsonRecord`、`saveSiteMarkdownRecord` 等）。**没有 API 基址常量**，端点都硬编码 `/api/...`。

### 不能改名的钩子

**A 级 —— 静态写死在 HTML，改名会同时打断 HTML 与 JS：**
- 外壳：`.topbar` `.topbar-inner` `.nav` `.nav-cta` `.footer`（其中左右两个 `<span>` 靠 dataset 识别）`.article-body`
- 登录与导航：`[data-user-nav]`（含 `data-login-label` / `data-login-href`）、`data-side-nav`、`[data-logout]`、`[data-admin-only]`、`[data-fallback-login]` / `[data-fallback-message]` / `[data-fallback-submit]`
- 可编辑块整套：`[data-editable-block]`、`[data-block-field]`、`[data-block-href]`、`[data-block-multiline]`、`[data-block-list]`、`[data-block-list-text]`、`[data-block-tags]`、`[data-block-rows]`、`[data-block-links]`
- 小巧思：`.reveal`、`[data-count]`、`[data-rotator]`、`.rotator-word`、`.spotlight`/`[data-spotlight]`、`[data-hotkey]`、`[data-scroll-progress]`、`[data-copy-command]`
- 页面模块：`<body data-lesson-department>`、`[data-lesson-plan]`、`[data-home-hero]`、`[data-home-notice*]`、`[data-post-list]`（含 `data-post-list-mode`）、`[data-article-search]`、`[data-article-tag]`、`[data-project-directory]`、`[data-team-members]`、`[data-team-fame]`、`[data-recruitment]`、`[data-cli-copy]` / `[data-cli-command]`、`[data-recap-ratio]`
- 后台：`admin/js/state.js` 的 `fields` 映射里那批 `[data-title]` / `[data-markdown]` / `[data-member-*]` / `[data-fame-*]` / `[data-import-*]` 等

**B 级 —— 只由 JS 生成，改名只需改一个文件：** `.nav-toggle` `.nav-indicator` `.has-indicator` `.topbar-hide` `.nav-open` `.office-map-zoom` `.is-copied`、`.editable-block` `.editable-block-actions`、`.footer-friend-*`、`.article-card` `.filter-chip` `.article-toc-link` `.article-pager-link`、`[data-lesson-term-*]`、`[data-team-term-*]`、`[data-project-filter]` 系列、`[data-coauthor-*]`。

**C 级 —— 一个属性被多个文件共用，改前先全局搜：** `data-count`（yuna-ui.js + editable-blocks.js + posts.js + lesson-plan.js）、`data-editable-block`（editable-blocks.js + recap.js + lesson-plan.js）、`data-post-list`（前台 posts.js 与后台 post-list.js）、`data-search`（后台）与 `data-article-search` / `data-project-search`（前台）是**不同**钩子，别混。

### 加载顺序

- **`/js/core.js` 必须是每页第一个本地脚本，`yuna-ui.js` 永远最后**（`scripts/check-scripts.mjs` 强制）。普通 `<script>` 共享全局作用域：同名顶层标识符会互相覆盖，`let/const` 撞名直接让后一个脚本执行失败。
- 前台通式：`core → markdown → nav → editable-blocks → footer → [页面模块] → yuna-ui`。`footer.js` 依赖 markdown.js；`home.js` 依赖 markdown + page-editor；`pages.js` 依赖 markdown + page-editor + team；`lesson-plan.js` 依赖 editable-blocks。
- 后台顺序：`core → markdown → nav → footer → posts → uploads → state → editor → post-list → fixed-records → site-tools → main → yuna-ui`。`state.js` 必须最先（定义 `state`/`fields` 与 `bind`/`withLockedButtons`），`uploads.js` 早于 `editor.js`，`main.js` 最后（唯一做事件绑定与 `bootAdmin()` 的脚本）。
- 拆分或调整模块后跑 `node scripts/check-scripts.mjs` 验证。

---

## 7. 版式模式（可复用）

- **区块 + 区块头**：`.section > .section-head`（内 left 栏 eyebrow/h2/lead + 右侧 `.arrow-link`），`.section-head.is-center` 居中。
- **Bento 网格**：`.bento` 12 栏，子项 `.bento-card` 默认 6 栏，修饰 `.span-3/4/5/7/8/12`、`.row-2`；≤1024 半宽、≤720 单列。卡内底部画面区 `.bento-visual`（`margin-top:auto`），示意窗 `.viz-*`（`viz-window`/`viz-term`/`viz-flow`/`viz-specimen`）为纯 HTML/CSS，定义在 layout.css。
- **浅色品牌 CTA 带** `.band.is-brand`：蓝-50→白底、顶部品牌柔光、浅蓝细边、内容居中（≤720 左对齐）；可带 `.band-prompt` 命令行小胶囊。一页最多一条，**不要加 `.theme-dark`**。
- **数字行** `.stats > .stats-item`（四列细线分隔，≤1024 两列），值用 `[data-count]` 计数，只放真实可核对的数字。
- 编辑式列表（首页「最新文章」）与「左标题 + 右编号列表」见 `pages/home.css`。

---

## 8. 可编辑块（editable-blocks.js）

原则：访客能看到的静态文案都挂在某个 `data-editable-block` 下，管理员在页内直接改；存 `site_records`（key = 块名）。**同一内容在多页出现时共用一个块名**。

字段钩子：`data-block-field`（文字）、`+ data-block-href`（链接）、`data-block-multiline="breaks"`、`data-block-list` / `data-block-list-text`、`data-block-tags` / `data-block-rows` / `data-block-links`。记录里缺的键保留 HTML 默认内容，所以给老块加字段不需要迁移。

固定入口：`data-block-href="fixed"` 保留原钩子，但地址由 HTML / 模板维护，不应用记录中的旧地址，编辑器只提供文字编辑。`data-block-fixed` 用于由页面状态决定的固定字段（如暂无授课资料按钮），跳过记录中的文字和地址，也不进入编辑器；仍需在 HTML 中使用真正的 `button disabled` 实现禁用。授课资料方向启用时须同步静态页头和 `lessonPlanEmptyHtml()`，恢复文字编辑时移除 `data-block-fixed`，固定路由继续保留 `data-block-href="fixed"`。

**全站共用**（`public/*.html` 里除 knowledge.html 这个跳转页外每页都有；后台控制台 `admin/index.html` 不在此列）：`site-footer-brand`、`site-footer-nav-content`、`site-footer-nav-association`、`site-footer-nav-departments`。（页脚底行与友链不在此体系，由 `footer.js` 维护。）

**四页共用的部门卡**：`team-dept-{dev,ops,publicity,security}-card` —— 首页、部门一览、关于协会、加入我们共用同一份记录，各页展示字段不同；保存时 JS 会先合并线上已有内容，本页没有的字段原样保留。

各页块名（当前实际）：

- **index**：`home-hero-copy`、`home-stat-articles/-knowledge/-members`、`home-stats-posts/-views/-departments/-offices`、`home-latest-heading`、`home-notice-frame`、`home-hot-card`、`home-departments-heading`、`home-knowledge-heading`、`home-knowledge-devops/-security/-ai`、`home-join-cta`、`team-dept-*-card`
- **articles**：`articles-hero-copy`、`articles-kpi-posts/-notice/-knowledge`、`articles-tags-card`、`articles-docs-card`
- **post**：`post-back-link`、`post-info-card`、`post-browse-card`、`post-toc-card`、`post-end-actions`
- **page**：`page-hero-copy`、`page-kpi-lessons/-join/-contact`、`page-nav-card`、`page-maintenance-card`
- **team**：`team-hero-copy`、`team-kpi-dev/-security/-ops`、`team-jump-nav`、`team-departments-heading`、`team-members-heading`、`team-fame-heading`、`team-office-heading`、`team-office-east/-west`、`team-office-note`
- **departments**：`departments-hero-copy`、`departments-join-cta`、`team-dept-*-card`
- **department-\***：`department-{dev,security,ops,publicity}-hero-copy`、`department-{…}-join-card`、共用 `department-nav-card`
- **join**：`join-hero-copy`、`join-kpi-time/-target/-contact`、`join-process-heading`、`join-process-register/-briefing/-result`、`join-directions-heading`、`join-contact-card`、`join-closed-notice`
- **lesson-plan\***：`lesson-plan-hero`、`lesson-plan-{dev,ops,public,publicity,security}-hero`、`lesson-plan-empty`（JS 插入；插入后需再调 `window.blog.renderEditableBlocks()`）
- **projects**：`projects-hero-copy`、`projects-directory-copy`、`projects-contribute-copy`
- **contribute**：`contribute-hero-copy`、`contribute-process-heading`、`contribute-direction-code/-docs/-feedback`、`contribute-step-{issue,branch,pr,review,project}`、`contribute-guidelines`、`contribute-private-projects`、`contribute-start`、`contribute-next`
- **recap**：`recap-hero-copy`、`recap-stat-{signup,majors,interviews,admitted}`、`recap-review-heading/-briefing/-interview/-decision`、`recap-next-heading/-self/-class/-wait`、`recap-start`、`recap-contact`
- **admin-login**：`admin-login-hero-copy`、`admin-login-entry-card`、`admin-login-scope-card`
- **cli**：仅页脚共用块（页面文案是静态的）

**不纳入**（别再往里加）：顶栏导航与面包屑（结构，由 JS 驱动）、`aria-hidden` 装饰窗、数据渲染内容（文章、成员、名人堂、课表、公告）、系统提示与控件文案、`<head>` 的 SEO 元信息、knowledge.html、后台控制台。

---

## 9. 自检与 CI

改完前端至少跑这四条（CI 的 site job 也是这些）：

```bash
npm run styles:check    # scripts/check-css.mjs：括号配平、var() 未定义、!important 位置
npm run scripts:check   # scripts/check-scripts.mjs：逐页校验脚本依赖、重名、window.blog.* 是否存在
npx tsc --noEmit        # Functions 类型
npm run lesson:test     # 课表订阅回归（改 lesson 相关时必跑）
```

`scripts:check` 的两条隐含约定：**`/js/core.js` 必须是每页第一个脚本**（它创建 `window.blog`，其余模块往上追加）；页面只引用自己用到的模块，漏引不会立刻报错，而是运行到某分支才 `ReferenceError`。

`styles:check` 认可的「JS 运行时写入的变量」白名单：`--x` `--y` `--i` `--indicator-x` `--indicator-w` `--progress` `--reveal-delay`。新增同类变量要一起改 `scripts/check-css.mjs`。

本地启动：`npm run dev`（Pages + Functions，默认本地模拟数据见 `npm run db:seed:local`）。

---

## 10. 移动端与触屏（2026-09-28 审计后定下的规则）

- 普通输入框在移动端必须 16px（`input[type=…]` 与 `input:not([type])` 的特异性高于裸 `input`，写覆盖规则时注意对齐优先级；Markdown 编辑区有专用规则）。
- 后台列表的状态 / 作者日期 / 阅读数 / 操作拆到独立网格区域，窄屏作者日期单独换行，避免重叠。
- **整卡链接（`.dept-go`、首页入口卡）不参与通用触屏伪元素热区扩展**：它的 `::after { position:absolute; inset:0 }` 用来铺满卡片，被热区规则改成 40×40 会直接让整卡失效。同类 `::after` 已兼作装饰（如登录页 summary 的 6px 箭头）也不要套热区规则。
- 小控件（复制代码、附件链接、地图缩放、后台操作、弹窗关闭）实际触控尺寸补足 40px。
- 窄屏取消 `.inline-uploader > label` 的 `min-width:200px`。
- 2026-09-28 审计复核过的 14 个页面 × 320/390px 无整页横向溢出；长标题/正文/图片不越界；代码块与表格保留局部横向滚动。（该清单早于 cli / recap / projects / contribute 与部门课表页，这些新页未按上述尺寸逐项复核。）

---

## 11. 已知待办与不一致

- 指向旧设计文档的路标已全部改到本文件：`README.md` 的目录结构与样式层说明、`public/yuna-ui.js` 顶部注释、`public/styles/tokens.css` 与 `public/styles/fx.css` 的文件头。（`cli/PUBLISHING.md` 里的 `.ui-notes/cli-cache` 是本地缓存目录用法，与设计文档无关，保留。）
- 无 404 页；如需，用 `.page-wrap` + `.empty-state` 风格做。
- 文章详情无封面时的首个 `h1` 仍有额外上外边距：`articles.css` 的 `.page-post .article-body h1` 优先级高于 `components.css` 的 `.article-body > :first-child`（间距审计 W06，未改）。
- 手机端短项目详情仍用全屏弹窗，内容短时底部留白偏大（W08，待定）。
- `posts.js` 里的 `[data-feature-grid]`（v1 首页精选网格）已无挂载点，空值安全、不渲染，可删。
- 后台短文章编辑器在桌面是固定高度弹窗，短预览下方留白可能很大（待用真实内容核验）。
- **CLI 的终端界面不受本文件约束**：`cli/` 是独立 workspace（`yuna` 命令、离线 oncall 小游戏），有自己的渲染层与测试，改它请另见 `cli/README.md`。它唯一的终端样式模块是 `cli/src/ui.ts`（TTY / `NO_COLOR` / 东亚字符宽度），其余颜色与符号按 renderer 各自硬编码；引擎（`*-engine.ts`）是纯规则层、控制器管输入与会话态、renderer 只读地把 state 变成字符串，三者单向依赖。注意 `oncall-view` / `packet-renderer` / `terminal-session` 几组测试断言的是精确尺寸（列宽 `columns-1`）、具体 ANSI 码和文案子串，改渲染输出会打断它们。`public/cli.html` 只是它的产品介绍页，属于本文件范围。
