# 技术说明

工程实现细节。面向使用者 / 安装配置请看 [README](../README.md)。

## 架构概览

```
┌──────────────────────────── content script（页面内） ────────────────────────────┐
│ 注入 mp.weixin.qq.com，读取 #js_content（只读，不修改官方节点）                    │
│  ├─ 章节抽取  selectors / toc / scroll-spy → 侧边栏目录                          │
│  ├─ 插图抽取  extract-images → 图集网格                                          │
│  └─ 侧边栏 UI Panel（Shadow DOM 隔离）                                            │
└───────────────┬──────────────────────────────────────────────────────────────────┘
                │ chrome.runtime.sendMessage
┌───────────────▼──────────── background service worker ───────────────────────────┐
│ 消息路由 / 设置读写 / 24h 缓存 / 调用 OpenAI 兼容接口（fetch 在 SW 里发，凭         │
│ host_permissions 免 CORS；content script 直接 fetch 会被页面 CSP 拦）             │
└───────────────┬──────────────────────────────────────────────────────────────────┘
                │ POST {baseURL}/chat/completions
            模型服务（用户自填 baseURL / model / key）

海报：src/share/poster-svg.ts 生成 SVG（唯一视觉源）
   ├─ animate=true  → 注入侧边栏内联播放（一次性入场动效）
   └─ animate=false → 光栅化 2x → canvas → PNG（复制/下载/放大）
```

## 目录结构

```
src/shared/     纯逻辑契约：常量、消息协议、错误码、缓存、设置校验、URL 归一化
src/content/    页面侧：正文/章节/插图抽取、滚动高亮、侧边栏面板、挂载
src/background/ service worker：消息路由、LLM 请求、缓存读写
src/share/      海报：SVG 生成、光栅化、二维码、剪贴板、下载
src/options/    设置页（Vue 3）
public/         manifest.json 与图标
scripts/        产物自检、图标生成、dev 调试、e2e 工具
tests/          vitest + jsdom
```

## 章节识别

按「视觉信号」判定，命中任一即算章节：

| 信号 | 来源 | 典型例子 |
|---|---|---|
| `h1`–`h6` | 语义标签 | 常规排版 |
| `data-role="title"` | 135 编辑器等模板（内层文本块可继承祖先标记） | 五层 `section` 嵌套 |
| 装饰符号前缀 | 文本以 `▐ ▌ ▍ ■ □ ● ○ ◆ ▶ ► ★ ☆` 等开头 | `▐ 从可观察错误开始`（字号可与正文相同甚至更小） |
| 相对字号 | `fontSize ∈ [正文基准+2, 正文基准+14]` | 正文 15px、大章节 17px |
| 绝对字号 | `fontSize ≥ 20px` | 24px 黑底白字 |
| 反色块 | 显著背景色 + 文字强对比 | 深蓝底白字 |
| 整段加粗 | `<strong>/<b>` 包裹全部文本且 ≤20 字 | 短小标题 |

- **正文基准字号**：按「字符数加权众数」估算（只统计叶子文本块，样本 <200 字时不启用相对字号）。
- **排除**：链接块（文本被同一个 `<a>` 完整包裹）、视频/音频/小程序卡片与 `table`/`figure` 子树、关注引导/来源署名/在看点赞等互动文案、以 `。！；` 结尾的句子（问号结尾保留）。
- **优先级**：装饰符号高于字号（`▐` 小节即使被放大也是子章节）。
- **去重**：嵌套模板按「最内层优先 + 文本去重」，再按 DOM 顺序排序。

源码：`src/content/toc.ts`（`extractToc` / `classifyHeading` / `estimateBaseFontSize`），选择器集中在 `selectors.ts`，官方页改版只需改这一处。

**异步正文**：公众号正文常被脚本二次渲染甚至整体替换 `#js_content`。首次提取不足 3 条时，会在 3 秒内重试（每次重新查询节点，防抖 250ms）；挂载后仍不足则继续后台复查 8 秒，够 3 条自动升级为目录面板。

**目录编号**：一级项在没有自带编号时自动显示 `01`、`02`…（很多公众号把编号做成图片，文字层取不到）。标题自带编号（`一、` / `1.` / `第一章` / `(1)` / `01 `）时整篇不叠加。

## 分享海报

- **SVG 为唯一视觉源**：渐变背景、柔光、文字、二维码（合并为单条 `<path>`，整张约 17KB）都在 `poster-svg.ts` 生成。
- **动效**：只做一次性入场（标签淡入 → 标题逐行上浮 → 强调线生长 → 摘要浮现 → 二维码弹出 → 页脚淡入，约 1.4s）。不循环——循环会让「看到的画面」与「导出的 PNG」永久不一致。尊重 `prefers-reduced-motion`；页面切后台时换成静态图。
- **导出**：`rasterizePoster` 用同一份 SVG（`animate:false`）→ `<img>` → canvas（2x）→ PNG，视觉与首帧一致（实测行投影相关 0.991）。
- **排版**：1080×1440（小红书 3:4）。标题按**整词**折行（英文/数字不拆开，超长词才硬切），摘要字号在 `[56,50,44,38]` 里按可用高度自适应，二维码固定在右下。
- **契约**：`{"summary": "..."}` 强制 JSON、≤100 字、解析失败即失败；正文截断 8000 字；30s 超时、不自动重试；缓存键 = 归一化 URL + 模型 + 提示词版本，TTL 24h。

## 文章图集

- **提取**（`extract-images.ts`）：优先 `data-src`、只收 `http(s)`、过滤头像/二维码/表情（class 与 `data-type`/`wx_fmt=emoticon`）、过滤已知小图（`data-w < 180` 或 `data-h < 120`）、按 URL 去重。
- **懒加载**：初始只写 `data-src`，`IntersectionObserver`（root = 滚动容器，`rootMargin: 0`）在卡片进入可视区时才设 `src`；没有 IO 的环境退化为立即加载。
- **跟随页面补充**：图集打开期间用 `MutationObserver`（防抖 400ms）监听正文，新图自动补进网格并更新张数；关闭即断开，从不看图集的用户零开销。
- **增量更新**：按 `data-src` 索引做 diff，已有格子原地保留（不重建、不重设 `src`、observer 复用），只插入新项、移除消失项——避免整片闪烁。
- **放大**：多图左右切换（按钮 / `←` `→`）、`Esc` 关闭、FLIP 动画缩回对应缩略图。
- **批量下载**：「N 张」旁边点「下载」→ 优先用 `showDirectoryPicker()` 让用户选目录，逐张 `fetch → blob` 写成 `01.jpg` / `02.png`（扩展名按 `blob.type` 与 `wx_fmt` 推断）；用户取消则中止；环境不支持该 API 时退化为逐张下载。单张失败跳过，全部失败才报 `E_DOWNLOAD`。
- **头部按视图切换**：目录态 `[图集][分享][收起]`，图集态 `[N 张][下载]`，分享图态 `[重写]`，图片态左上统一 `← 返回`。

## 消息与存储

| 消息 | 方向 | 说明 |
|---|---|---|
| `WAE_GET_SETTINGS` | content/options → SW | 返回脱敏设置（不含 key 明文） |
| `WAE_SAVE_SETTINGS` | options → SW | 校验 baseURL（必须 https）、模型名 |
| `WAE_GENERATE_SUMMARY` | content → SW | 传 url/title/text/`force`，返回摘要与是否命中缓存；`force` 跳过缓存（「重写」用） |
| `WAE_OPEN_OPTIONS` | content → SW | 打开设置页（内容脚本无法直接打开扩展页） |

存储：`wae.settings`（baseURL / model / apiKey / sidebarEnabled）、`wae.cache.<hash>`（摘要缓存）、`wae.ui.collapsed`（折叠态）。

## 构建与验证

```bash
npm install
npm run typecheck
npm test            # vitest + jsdom
npm run build       # 三份 Vite 构建 + scripts/verify-dist.mjs 产物自检
npm run icons       # 重新生成图标
```

产物自检会检查：manifest 引用文件齐全、权限只含 `storage` + `mp.weixin.qq.com`、content 为 IIFE 无 ESM、无远程资源引用、图标 PNG 尺寸正确、无 sourcemap。

**端到端（真实 Chrome）**：Chrome 137+ 已禁用 `--load-extension`，脚本改用 CDP `Extensions.loadUnpacked` 加载一份「本地域名版」产物：

```bash
npm run build && npm run e2e:build
npm run e2e:serve                     # 另开终端：http://127.0.0.1:8898
npm run e2e:verify -- http://127.0.0.1:8898/mock /tmp/panel.png
npm run e2e:interact                  # 分享→滑入→复制/下载→放大→图集→懒加载补充
npm run e2e:anim                      # 动效是否在播（两帧像素差异）
npm run e2e:consistency               # 动效结束画面与导出 PNG 的一致性
npm run e2e:canvas                    # 海报像素分布
```

脚本默认 macOS 的 Chrome 路径，其它平台用 `CHROME_PATH` 指定。

## 测试

378 个用例，15 个文件，覆盖：章节识别（含三个真实页面片段）、文本抽取、折行、海报布局、SVG 结构、光栅化契约、缓存 TTL、错误映射、消息路由、面板交互（图集/放大/懒加载/增量更新/编号/折叠）、设置校验。

未覆盖：真实 canvas 解码、剪贴板写入、真实页面懒加载节奏（依赖 `npm run e2e:*` 在真机验证）。