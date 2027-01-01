# 更新日志 / Changelog

本文档按语言分节；每条对应一个版本号。

**0.7.5** —— 修复 DSH 0.4.1-alpha.2 下 aistudio 客户端整体不挂载（`TypeError: Invalid effect`）。

- 症状：DSH 0.4.1-alpha.2 启动后，aistudio 的各组件按钮（编辑 / 重跑 / 删除 / 分叉 / Markdown 气泡 / 裸模预设）全部消失。
- 根因：Cordis 4.3.1-alpha.3 把 plugin 的 `apply` 也当 effect 跑 —— apply 返回的 thenable 一旦 resolve，
  解析值会被送进内部 `safeCollect`，只有 `function`（disposer）或 null/undefined 合法；普通对象直接
  `throw new TypeError("Invalid effect")`，并让该插件的 fiber 变 failed、整条入口不激活。
  `src/studio.js` 的 apply 末尾 `return mountLiveComponents(ctx)` 解析出来是 `mounted` 记录（对象），
  于是 DSH 的 web boot 报 `1 entry did not activate: dsh-as-aistudio: failed: TypeError: Invalid effect`。
- 改法：`apply` 改为 async，`await mountLiveComponents(ctx)` 后 `return undefined`，不再把对象当回调值交回去。
  挂载行为不变（仍然等 status 响应后才挂组件）。
- 验证：真实 DSH 0.4.1-alpha.2 页面上（浏览器 console）确认 `did not activate` 警告消失、组件日志出现；
  新增测试断言 apply resolve 值为 undefined；121 pass / 0 fail。

**0.7.4** —— 适配 DSH 0.4.1-alpha.2：shell 不再把「依赖尚未就绪」的组件判成失败。

- Cordis 4.3.1-alpha.3（随 DSH 0.4.1-alpha.2 升级）把 `Fiber` 改成 thenable：
  `await ctx.use(plugin)` 会在依赖服务还没就绪（PENDING）时抛 `FiberError('PENDING')`。
  `src/shell.js` 原来 `await ctx.use(plugin)` 只是为了让「组件启动失败」能把行标成
  failed，结果 `dsh-markdown-bubble`（要 `webServer`）与 `dsh-bare-preset`（要
  `agentPresets`）因为服务比 aistudio 的行晚就绪，被直接判成 failed ——
  `fiber is pending: missing webServer` / `missing agentPresets`。
- 改为读 `fiber.settle()` 的终态：只有 `state === 3`（FAILED）才把它的 `reason`
  抛出；`PENDING(0)` / `ACTIVE(2)` / `DISPOSED(4)` 不算行失败。pending 的 fiber
  在服务出现后会自己起来（实测 provide `webServer` 后路由成功注册、provide
  `agentPresets` 后预设成功注册）。老 Cordis（无 `settle` 方法）仍然走 `await fiber`。
- `engines.dsh` 保持 `^0.4.0-alpha.1`（宿主判定带 `includePrerelease: true`，实测
  覆盖 `0.4.1-alpha.2`）；`compatibility.dshReleases` 补 `0.4.1-alpha.2: compatible`。
- 重新 vendor：`dsh-edit-turn` 0.6.13、`dsh-rerun-turn` 0.3.7（上一轮 peer 范围修复后的
  发布版本）。
- 新增测试：pending/active 的 fiber 不拖垮行、failed(3) 的 fiber 仍抛原错误。

**0.7.3** —— 跟进 DSH 0.4.1 的 Cordis 生命周期接口（兼容 0.4.0）。

- `src/shell.js` 挂载子组件优先使用 `ctx.use()`：Cordis 4.3（DSH 0.4.1）把它定为
  `ctx.plugin()` 的替代名，`ctx.plugin` 目前仍是 `@deprecated` 别名。旧宿主没有
  `ctx.use` 时继续回落到 `ctx.plugin`，两种宿主都能挂载。
- `src/index.js` 的 `fiberStateOf` 判断行是否已释放时优先读 `fiber.isDisposed`：
  Cordis 4.3 里 `fiber.uid` 是 `@deprecated` 别名，未来移除后若继续依赖它，活跃的
  组件行会被误报成 `disposed`，导致浏览器端不给该组件挂按钮。没有 `isDisposed`
  的老宿主继续按 `uid` 判断。
- `engines.dsh` 保持 `^0.4.0-alpha.1`：宿主的兼容性闸门带 `includePrerelease: true`
  判定，实测覆盖 `0.4.0-alpha.1` / `rc.1` / `rc.2` / `0.4.1-alpha.1` 且拒绝 `0.5.0-alpha.1`。
  `compatibility.dshReleases` 补 `0.4.0-rc.2` 与 `0.4.1-alpha.1`。
- `HANDOFF.md` 加入 `.gitignore`（本地交接记录，含本机路径，不进公开仓库）。
- 新增测试：无 `uid` 但有 `isDisposed` 的新旧 fiber 状态判定、shell 优先走 `ctx.use`。

**0.7.2** —— 适配 DSH 0.4.0-rc.1。

- 更新编辑与重跑组件声明，独立安装支持 `^0.4.0-rc.1`。
- 重新 vendor `dsh-edit-turn 0.6.12`、`dsh-rerun-turn 0.3.6`，并记录 rc.1 已验证兼容。
- 真实 rc.1 宿主下跑通编辑、删除、重跑、日志裁剪回归，七组件挂载 7/7。

**0.7.1** —— 兼容 DSH 0.4.0-alpha.2 安装门禁。

- 将 `engines.dsh` 从精确的 `0.4.0-alpha.1` 扩展为 `^0.4.0-alpha.1`，接受 alpha.2 及后续 0.4.x。
- 记录 alpha.1 与 alpha.2 两个已验证运行时版本。

## 0.7.0

- 汇总并发布编辑、重跑、删除、日志裁剪和任意位置分叉的修复。
- 纯净环境七组件联合验收通过，七个组件均能挂载。

## 中文

**0.6.12** —— 组件跟进：`dsh-bare-preset` 0.2.2。

- `dsh-bare-preset` 0.2.1 → 0.2.2：只改了版本号与 README（0.2.1 的 keepTools 白名单
  已经在 0.6.11 的 vendor 里），所以代码没变；这一版只是让 `versions.json` 与源仓库对齐、
  `verify:vendor` / sync 测试重新通过。

**0.6.11** —— 组件跟进：`dsh-delete-turn` 0.4.5 —— 用户消息的删除入口改走宿主 0.3.0 的官方槽（issue #3）。

- `dsh-delete-turn` 0.4.4 → **0.4.5**：用户消息的删除按钮改挂到宿主 0.3.0-rc.1 起的
  `conversation.chat.user-actions` 槽（list，scope session，ownerProps `{ messageId }`），
  由宿主渲染在它自己的操作栏里（复制按钮后）。
  - 以前靠 DOM 注入找 `[class*="_actions"]` 落点 —— 别的插件 shadow 了 user 行
    （`dsh-plugin-message-edit` 就是）时匹配不上，按钮就悬浮到行右上角（issue #3）。
  - `view.ids` 里查得到且 `view.surface` 包含它的消息，渲染「删除这条消息」「删除
    这一轮」两个按钮；目标直接用 `{ mode, messageId }`（服务端本来就按 messageId 解析）。
  - 槽存在时 DOM 注入的用户行只保留多选框，不会出现两个删除按钮；槽不存在（0.3.0 之前）
    或声明被收回时，老路径原样生效。
- 其它组件不变：`dsh-log-trim` 0.8.7、`dsh-edit-turn` 0.6.10、`dsh-rerun-turn` 0.3.4、
  `dsh-fork-anywhere` 0.6.4、`dsh-markdown-bubble` 0.2.1、`dsh-bare-preset` 0.2.1。

**0.6.10** —— 组件跟进：`dsh-log-trim` 0.8.7（窗口对切 + 历史切片）、`dsh-edit-turn` 0.6.10、`dsh-delete-turn` 0.4.4、`dsh-rerun-turn` 0.3.4。

- `dsh-log-trim` 0.8.5 → 0.8.7：
  - **窗口对切**：带检查点的窗口不少于 4 就切——偶数留 2 窗、奇数留 3 窗；被切掉的
    窗口每 2 窗写一份 `<日志>.h-NNN` 历史切片（宿主不读、永不删除）。
  - **切不动时结构重建**：`lib/window-reshape.js` 在 turn/start 处切，补回 replace
    端点 / 继承标记 / 工具生命周期 / 压缩组，保序重编号；模型视图逐条不变、宿主校验通过。
  - **压缩驱动**：日志一变就解尾帧数新的 `compaction/end`，到 ≥4 窗且没被锁住立即切；
    被锁的进待办等解锁。
  - **判定只看窗口**：窗口模式不再受条数 / 占比 / 体积阈值阻挡。
  - 还原能力在库里（`lib/window-restore.js`），插件只自动拆分，暂不接入口。
- `dsh-edit-turn` 0.6.6 → 0.6.10 与 `dsh-delete-turn` 0.4.2 → 0.4.4：
  **长 session id 不再被拒**——session id 上限从 128 放宽到 254（与宿主 `encodeSegment`
  的字符集一致）；`dpr-…` 这类 150–250 字符的会话能正常编辑 / 删除。
- `dsh-rerun-turn` 0.3.2 → 0.3.4：peer 依赖范围补上 `^0.3.0-rc.1`（0.3.x 宿主装得上了）。

**0.6.9** —— 组件跟进：`dsh-delete-turn` 0.4.2（三个修复）、`dsh-fork-anywhere` 0.6.4。

- `dsh-delete-turn` 0.3.3 → 0.4.2，带三个修复：
  - **删除之后上下文水位真的下降**：以前只写替换载体不写计量事件，宿主那套影子价格
    协议就一分不扣，被删的那段 token 永远留在运行总额里。现在影子价格与载体同一次
    原子提交落地，中途失败不会留下「有价格没载体」的半截状态。
  - **`clear()` 真的取消已排队的帧**：以前只把句柄置空，队列里的回调照样跑，于是
    切换会话时会出现「队列里两个回调、只剩一个句柄」，另一个再也取消不掉。
  - **空闲会话不再持续写 DOM**：兜底 pass 每一趟都无条件写属性，即使值没变化 ——
    `classList.add` 一个已存在的 token、`setAttribute` 一个相同的值都会产生 mutation
    记录。现在改成先比较再写，兜底间隔也从 2 秒放到 15 秒。挂着会话不操作时不再
    烧 CPU。
- `dsh-fork-anywhere` 0.6.3 → 0.6.4 一并钉齐。
- 版本号、`package.json` 里的依赖声明与 bundle 内嵌的版本三者对齐。

**0.6.8** —— 组件跟进：`dsh-log-trim` 0.8.5、`dsh-edit-turn` 0.6.6。

- 压缩内核注释里原有的 42 处「实测」夹着具体会话的 UUID 前 8 位、事件条数、seq 号；
  这些只在一台机器上有意义，跟着包发出去没有用处。每一条判断的理由都保留，只把
  具体指代换成不带编号的说法，**没有删掉任何一条教训**。
- 行为不变。

**0.6.7** —— 组件跟进：`dsh-log-trim` 0.8.4。

- `dsh-log-trim` 0.8.3 → **0.8.4**：跟进压缩内核的三处修复。`image/offload` 的
  `data.targets[].seq` 过去不参与重编，重编后停在旧编号，宿主会报
  `target seq N is not a current surface node`；同时它过去被 `renumber` 搬到日志
  最前，那一刻节点栈还是空的，`pruneOffloadTargets` 把整条记录连同 targets 判死。
  现在两者都修了：target 跟着事件一起移动，记录留在原位。
  `plugin:dsh-edit-turn/patch` 的 `targets[].seq` 是同一个盲点，一并补上。

**0.6.6** —— 组件跟进：`dsh-rerun-turn` 0.3.2；设置页的组件卡片改成紫色。

- `dsh-rerun-turn` 0.3.1 → **0.3.2**：改完提示词后，中断过的那一轮又能重跑了。
  原位改写提示词写下的载体落在原轮 `turn/end` 之后，既没有自己的 `turn/start`
  括号、也没有 `data.turn`，于是拿不到轮次号；重跑列表里「只有提示词、没有回复」
  的那一支遇到它就跳过 —— 回复未完成的那一轮因此从列表里消失，「保存并重跑」
  只弹一句「已保存，但这一轮没有可重跑的作答」，重跑没有发生。
  现在载体会从它替代的那条事件继承轮次，判据收得很紧（只认提示词改写），
  另外三种载体（本插件的重跑载体、删除载体、压缩折叠载体）刻意不继承 ——
  它们的 `turn` 是「退役了哪一轮」的溯源信息，不是「它属于哪一轮」的身份信息。
  **有回复的轮次一直正常，这次修的是回复未完成的那一类。**
- 设置页的组件设置卡片换成紫色描边 + 左粗边 + 淡紫底，深浅色主题各取一档，
  卡片名也跟着变色 —— 一眼能分开「哪个设置属于哪个组件」。

**0.6.5** —— 组件跟进：`dsh-delete-turn` 0.3.3。

- `dsh-delete-turn` 0.3.0 → **0.3.3**，跟进三项：
  - **0.3.1**：删除按钮的落点改成可配置的选择器列表，别的插件接管用户消息槽位、自己画操作栏时（例如发布 `.mtx-actions` 的那种），按钮不再跑到编辑按钮上方或压在编辑框上；设置页多了「按钮落点选择器」输入框。
  - **0.3.2**：流式输出不再按帧跑全量处理。每会话一个调度器按帧合并，只在视图、节点签名或宿主真的增删节点时才执行；纯文本节点的变更不再唤醒。
  - **0.3.3**：调度器的排队标志改用布尔值。环境里的 `requestAnimationFrame` 同步执行回调时，旧写法会把标志留成 `undefined`，此后每一趟都被拦下，整个叠加层不再跟随转录。

**0.6.4** —— 组件跟进：`dsh-delete-turn` 0.3.0。

- `dsh-delete-turn` 0.2.9 → **0.3.0**：会话空闲时观察者不再把自己写的变更当成新消息。
  `applyDom` 往它自己监听的 `document.body` 子树里写注入宿主，重新插入宿主本身就是
  一个 childList 变更，于是每次 pass 都把下一次 pass 排上队，循环自持；实测单核 100%
  连续 20 秒、帧率 62 → 11。现在只提到本插件自注入节点的批次不再排下一次 pass。

**0.6.1** —— 组件跟进。

- `dsh-log-trim` 0.8.0：完美备份（可选）+ 折叠补全补丁/轮次/扫描回退。
- `dsh-edit-turn` 0.6.1：回复编辑取正文、保存后即时重绘。
- `dsh-markdown-bubble` 0.2.1：卡片文案。

**0.6.0** —— 对比 v0.5.23：组件 5 → 7，四个组件升级。

- 新增组件 **任意位置分叉**（`dsh-fork-anywhere` 0.1.2）：在任意已发送消息或压缩检查点上分叉会话。
- 新增组件 **裸模式预设**（`dsh-bare-preset` 0.2.0，纯宿主）：vendor 工具支持 `hostOnly`，`persona.mjs` 一并带入并改写 URL。
- `dsh-edit-turn` 0.5.24 → **0.6.0**：图标随字号（`16px + delta`，按钮 `28px + delta`）；原地编辑底栏透明、不再上下色差；底栏按钮放大；拖拽进编辑框不再复制一份到输入框、遮罩正常收起。
- `dsh-rerun-turn` 0.2.11 → **0.3.0**：图标尺寸同上；助手行入口先渲染（状态未到时置灰）。
- `dsh-delete-turn` 0.2.4 → **0.2.7**：官方复制出现时删除入口也出现（按 key 里的 id/rpcId 反查）；三个入口图标随字号放大。
- `dsh-markdown-bubble` 0.1.5 → **0.2.0**：新增「气泡 Lite / Pro」两种外观（Pro 铺满整列、与输入框同宽、静默顶线、悬浮圆角框）；Pro 下宿主乐观气泡同样式、不再闪；动作条与下一轮间距 16px；插件页新增外观设置卡。
- `dsh-log-trim` 0.7.9 不变。
- 工程：新增 `link:local`（软链本地仓库到 profile，改完不用发版）；vendor 支持 `hostOnly` 组件。

**0.5.23** —— 跟进 dsh-edit-turn 0.5.24（深色皮肤下编辑器黑底黑字）。

**0.5.22** —— 跟进 dsh-log-trim 0.7.9（最小日志体积可填小数）。

**0.5.21** —— 跟进 dsh-log-trim 0.7.8（「不需要裁」记跳过）。

**0.5.20** —— 跟进 dsh-log-trim 0.7.7（门槛 256KB，前缀清理失败记跳过）。

**0.5.19** —— 跟进 dsh-log-trim 0.7.6（扫描会计入遮蔽前缀，窗口数真的降下来）。

**0.5.18** —— 跟进 dsh-log-trim 0.7.5（裁掉被检查点遮蔽的前缀，窗口数真的降下来）。

**0.5.17** —— 跟进 dsh-log-trim 0.7.4（启动立即扫描、最近日志优先、解锁后补裁）。

**0.5.16** —— 跟进 dsh-log-trim 0.7.3（迟到 tool/result 归位，窗口裁剪不再被校验挡住）。

**0.5.15** —— 跟进 dsh-log-trim 0.7.2（重建可用：标题 / 工具通知 / seq 引用全部重映射）。

**0.5.14** —— 跟进 dsh-log-trim 0.7.1（目标事件不再被折叠/重建丢掉）。

- 内嵌 log-trim 升到 0.7.1：折叠与重建保留 `goal/change` 等状态事件，四条重写路径加守卫，
  启动扫描修复孤儿目标轮次并清投影缓存。
- 重新 vendor（新增 `dsh-log-trim.goal-repair.js`）。

**0.5.13** —— 跟进 dsh-rerun-turn 0.2.11（`/state` 走内存快照 + 派生缓存）。

**0.5.12** —— 跟进 dsh-rerun-turn 0.2.10（行增长节流 + 传输层重试）。

- 内嵌 rerun 半部：行数增长改成 20 秒节流的尾随刷新，`Failed to fetch` 静默重试 3 次；
  大会话里不再一次回答就排队几十次 `/state`。

**0.5.11** —— 跟进 dsh-log-trim 0.7.0（worker 扫描 + 异步裁剪 + 用量账本）。

- 内嵌 log-trim 升到 0.7.0：开机扫描在 worker 里跑（`src/vendor/host/dsh-log-trim.worker.mjs`），
  裁剪内核改异步，账本记录被裁部分的 usage 差额。
- 重新 vendor（含运行时引用的 worker 模块）；删掉 0.5.9 手工补的那份重复校验器副本。
- 包描述与 README 改成五个组件（四个动作 + 一个维护），与内嵌数量一致。

**0.5.10** —— 开机扫描不再把宿主按住（会话列表变空的那个 bug）。

- 整轮扫描搬进 worker（`src/vendor/host/dsh-log-trim.worker.mjs`），主线程只等一份摘要。实测上百份会话、十余份大会话：旧版会按住事件循环近两分钟，新版全程最大停顿只有几十毫秒。
- 解压/压缩分片让出事件循环（`readLogAsync` / `encodeLogAsync`），会话之间也 `setImmediate` 一次。
- 修 `keepLastWindows` 的两处浪费：`events.find()` 套在可见事件的 `map` 里是 O(n²)；被裁掉的事件也照样 `structuredClone` 了一遍。18 MB 日志 6.3 s → 1.6 s。
- 开机扫描延后 3 秒再起，把首屏让开。

**0.5.9** —— 修复内嵌 dsh-log-trim 的校验器副本缺失。

- `dsh-log-trim.js` / `lossless.js` 动态导入 `dsh-log-trim.vendor.verify-session-log.mjs`，但 0.5.8 只带了一份 `dsh-log-trim.verify-session-log.mjs`（少了 `.vendor.`），且那份内部还指向不存在的 `dsh-log-trim.compact-session.mjs`。任何走到「裁剪前用宿主校验器验日志」的路径都会抛 `Cannot find module`，表现为扫描失败、`last:null`。现在补齐命名正确的副本，并对齐两份文件内部的相对导入。
- 新增 `test/vendor-imports.test.js`：扫描 `src/vendor/host/` 下全部相对导入，发布前拦住悬空引用。

**0.5.8** —— 跟进 dsh-log-trim 0.6.1（扫描崩溃修复、`/run` 后台执行）。

**0.5.7** —— 跟进 dsh-delete-turn 0.2.4（多选条「取消」）。

**0.5.6** —— 组件设置里补上「会话日志裁剪」的卡片。

- `CONFIG_CARDS` 之前只列了 edit / rerun / delete，log-trim 的 `ConfigCard` 虽然已导出却没被渲染，
  于是 studio 页面上没有裁剪设置。现在它作为第四张卡片出现（窗口/清流/折叠/清理已遮蔽、
  阈值、备份、`/ledger` 统计开关都在里面）。

**0.5.5** —— 跟进 dsh-delete-turn 0.2.3（多选工具条重排）。

- 内嵌 delete 半部更新：多选条从输入框正中挪到上方右侧、体量缩小。

**0.5.4** —— 跟进 dsh-log-trim 0.6.0（裁剪统计账本）。

- 内嵌的 log-trim 升到 0.6.0：每次改写记一笔窗口/事件/字节账，写在 `~/.dsh/dsh-log-trim/ledger.json`，
  并暴露 `GET /api/dsh-log-trim/ledger` 给其它插件读。

**0.5.3** —— 跟进四个组件：设置卡只挂在包自己的页面上。

- edit 0.5.16 / rerun 0.2.9 / delete 0.2.2 / log-trim 0.5.2：去掉 `plugins.row.config`，只保留 `plugins.bundle.config`。
  于是 `#/panel/plugins/<包名>` 直接看到设置，行上不再有「配置」按钮，也没有两份入口。
- 契约表随之减少三条 `plugins.row.config` 记录。

**0.5.2** —— 跟进三个动作组件：设置卡片同时挂到包自己的页面。

- dsh-edit-turn 0.5.15 / dsh-rerun-turn 0.2.8 / dsh-delete-turn 0.2.1：新增 `plugins.bundle.config`（key 是裸包名），
  于是 `#/panel/plugins/<包名>` 直接能看到设置，不再只能从 `…/<包名>/<包名>` 那一层进去。
- 内嵌浏览器半部随重新 vendor 更新。

**0.5.1** —— 组件行标出「动作 / 维护」；跟进内嵌组件。

- 面板里每个组件行在名字后多一个徽章：`动作`（edit/rerun/delete/markdown）或 `维护`（log-trim）。
- 内嵌 dsh-log-trim 升到 0.5.1（双份安装告警）。

**0.5.0** —— 第五个组件：会话日志裁剪（dsh-log-trim 0.5.0）。

- **维护型组件**：manifest 新增 `{ id: 'dsh-log-trim', suffix: 'trim', kind: 'maintenance' }`，它没有消息行动作、没有输入区浮层，因此不占 slot / overlay；补丁行、`exports["./trim"]`、vendor 副本与状态行照旧，和其它四个组件一样由本包内置。
- **装 studio 就有全部五个功能**：启动时裁掉模型看不到的旧窗口、清空逐块回放记录、折叠 edit/rerun/delete 痕迹，写盘前过宿主自己的九项校验；不需要再单独装 `dsh-log-trim`。
- **体积与内存不重复**：单独安装的副本与本包内置的副本是两个插件身份，同时装会各跑一遍启动扫描（会互相看见对方的备份）。推荐只留一个：要么装本包、要么单独装。
- 内嵌组件版本：edit 0.5.14 / rerun 0.2.7 / delete 0.2.0 / markdown 0.1.5 / trim 0.5.0。

**0.4.9** —— 跟进内嵌组件 dsh-edit-turn 0.5.14。

- 内置版本记录与浏览器半部同步到 `dsh-edit-turn 0.5.14`（工具侧修复，运行代码无行为变化）。
- `vendor --check` 干净，115/115。

**0.4.8** —— 跟进内嵌组件：delete 0.2.0、rerun 0.2.7。

- **dsh-delete-turn 0.2.0**：多选删除；载体写上 `op`/`turn`，整轮删除额外写 `deletedTurn`/`deleteIndex`。
- **dsh-rerun-turn 0.2.7**：遮蔽窗口按表面节点、重放按槽位顺序、生成期间冻结旧轮渲染（不再闪回/空白/丢提问）。
- 内置版本记录同步更新；`vendor --check` 干净，115/115 全绿。

**0.4.7** —— 打开着的会话不再重新解码整份日志（跟进 `dsh-edit-turn` 0.5.13）。

- **组件跟进**：`dsh-edit-turn` **0.5.13**、`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5。

- 单独计时后：插件的全部计算只有几十毫秒，**读日志 + 解压 1,408 ms** 才是瓶颈。现在宿主已经打开的会话直接用内存快照，不再从磁盘重解一遍 —— 编辑笔的出现从"秒级"降到"几十毫秒级"。

**0.4.6** —— 复制已修好，临时诊断撤掉；`/state` 再快一档。

- **组件跟进**：`dsh-edit-turn` **0.5.12**、`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5。

- **复制修好了**：根因是 `/state` 太大太慢（25 MB / 13 秒），那段时间里浏览器半部没有任何编辑条目，按下复制不会被插件接管 —— 瘦身之后复制拿到的是改写后的文本。0.4.4 加的自报诊断按计划撤掉。

- **再提速**：`rollbackLedger` 原本自己又折了一遍表面（`/state` 已经折过），31k 事件等于走两遍；现在折一次、四个遍历共用同一份索引。

- `dsh-edit-turn` 同时把工具链依赖的 `dsh-session-format-catalog` 写进了 devDependencies（之前只在 node_modules 里，重装就丢）。

**0.4.5** —— `/state` 再提速（跟进 `dsh-edit-turn` 0.5.11）。

- **组件跟进**：`dsh-edit-turn` **0.5.11**、`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5。

- 回复列表不再构建分块：同一个会话 **2,227 ms → 29 ms**（中间数据 22.4 MB → 1.1 MB）。编辑笔的出现不再等这一下。

**0.4.4** —— 复制失败的诊断（跟进 `dsh-edit-turn` 0.5.10）。

- **组件跟进**：`dsh-edit-turn` **0.5.10**（另三个不变：`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5）。

- 复制仍拿到改写前的原文时，浏览器**标签页标题**会显示 `[复制诊断] <原因>`，用来定位是哪一环没接管；接管成功时标题自动恢复。

**0.4.3** —— 编辑入口不再"等半天才出现"（`/state` 从 25 MB 降到几百 KB）。

- **组件跟进**：`dsh-edit-turn` **0.5.9**（另三个不变：`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5）。

- **症状**：编辑笔要等很久才出现；而且在这之前按复制，拿到的是改写前的原文。

- **根因（两件事同一个原因）**：`dsh-edit-turn` 的 `/state` 把每条回复的**整轮**推理与正文全文都发了出去。实测一个回复很多的会话，响应体有数十兆，一次 `/state` 要十几秒。这段时间里浏览器半部没有任何编辑条目 —— 笔不出现，复制也就不会被插件接管。

- **修法**：`/state` 的 `replies` 只发身份（`seq` / `turn` / `messageId` / `attachments` / `textLength` / `blockCount`），全文与分块走新的 `/reply` 接口，只在按复制或打开编辑器时取一次。

**0.4.2** —— 复制拿到改写后的文本（改到平台写入器这一层）。

- **组件跟进**：`dsh-edit-turn` **0.5.8**（另三个不变：`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5）。

- 0.4.1 里跟进的 0.5.7 没修好：它把"回答复制按下"从按钮节点挪到文档级捕获监听，实测仍复制出原文，说明这次按下没有经过那条路。0.5.8 换到**所有复制都要经过的唯一关口**——`navigator.clipboard.writeText`（宿主自己的 `writeClipboard` 原语内部就是调它）：写入的文本如果正是某条被改写消息的原文，就换成改写后的文本，其余写入一字不动。登记表放在页级（`globalThis` 上的 Symbol），因为实时重载后旧 bundle 装的包装器仍在写入路径上。

**0.4.1** —— 编辑过的消息，复制按钮被宿主重画之后仍然复制改写后的文本。

- **组件跟进**：`dsh-edit-turn` **0.5.7**（另三个不变：`dsh-rerun-turn` 0.2.6、`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5）。

- **复制拿到的是改写前的原文**：编辑一条消息后，界面上显示的是改写后的文本，但点那一排的复制按钮，粘出来的是原文。原因是这次按下原本由**挂在宿主那个按钮节点上**的捕获期监听回答，而动作条是宿主 React 画的——任何一次重渲染都可能换掉那个按钮节点，监听就跟着旧节点一起消失，按下于是落到宿主自己的处理上（它复制"这一行被画出来时的那条消息"）。现在改由**文档级捕获期监听按行**回答：与按钮是不是同一个节点无关，捕获期在 React 根节点之前，宿主自己的处理看不到这次按下。本包已把修好的 `dsh-edit-turn` 0.5.7 重新 vendor 进来并重建了浏览器 bundle。

**0.4.0** —— 少要一个平台包；四个组件跟进到最新。

- **不再要求 `dsh-tools`**：本包内置的宿主半部以前要 `@deepseek-ai/dsh-tools`，唯一原因是 `dsh-edit-turn` 向模型暴露了一个工具（`edit_turn_targets`）。那个工具已经删掉——编辑是靠 UI 面板做的，模型不需要知道这件事——于是整族插件都不再声明模型可见的工具，宿主半部的解析只需要 `dsh-session`。少一个平台包，就少一处跟宿主版本绑定的地方。

- **组件跟进**：`dsh-edit-turn` **0.5.6**、`dsh-rerun-turn` **0.2.6**；另两个不变（`dsh-delete-turn` 0.1.15、`dsh-markdown-bubble` 0.1.5）。

  - `dsh-edit-turn` 0.5.5 把模型工具拿掉；0.5.6 给会话日志裁剪工具加了"先验后写"（那个工具在 `tools/` 下、不随 npm 包发布，本包也不含它，只是版本号跟着走）。
  - `dsh-rerun-turn` 0.2.6 修 `sourceEventSeqs`：写入前摊平嵌套数组、去重、排序，并且**只接受真正的数字**——之前写出的形状（嵌套数组、缺项、倒序区间）会被宿主的校验器整条拒收，**整份会话日志都加载不了**。这是实测出来的：一个近三万事件的会话里有三条这样的记录，宿主三层校验全拒。

**0.3.0** —— 设置页搬到插件行自己的配置箭头；组件设置卡片直接复用组件自己的那一个。

- **设置页换了位置**：以前是「设置 → 插件 → AI Studio」里多一个标签页，和别的插件都不一样。现在注册到 `plugins.row.config`，键是 `dsh-as-aistudio#dsh-as-aistudio`（`<包名>#<行 id>` 的约定），于是**本包那一行**右侧多了配置箭头 —— 和这个 profile 里其它插件完全一致。点进去是整页：四个组件的实时状态，加下面的「组件设置」。
- **设置卡不再重画**：编辑样式、重跑方式、删除确认这三张卡，现在读组件自己导出的 `exports.ConfigCard`（`EditorStyleOption` / `AskBeforeRerunOption` / `AskBeforeDeleteOption`），渲染的就是组件那个组件函数本身。同一份设置、同一份存储键，组件页和本包页不会漂移；某个组件没跑起来时，它那张卡自动不出现。
- **每张卡用自己的字典**：卡里的文案（`config.style`、`config.ask` …）属于各组件自己的命名空间，本包按组件 id 取那个命名空间的翻译器再交给卡；否则屏幕上会原样打出键名。
- **版本不再「未知」**：四个组件的两半都内置在本包里，所以组件包**可以不装**。版本号以前从「已安装的包」读，于是不装就显示未知；现在 `tools/vendor.mjs` 在抄组件时写一份 `src/vendor/versions.json`，宿主半侧报的是**正在跑的那份代码**的版本（已安装的那份另记为 `installedVersion`）。实测四个包 `installed: false` 而 `mounted: true`，版本照样是 0.5.4 / 0.2.5 / 0.1.15 / 0.1.5。
- **组件跟进**：`dsh-edit-turn` 0.5.4、`dsh-rerun-turn` 0.2.5、`dsh-delete-turn` 0.1.15 —— 三者都导出了设置卡；rerun 另外把「顺补 / 自补」两个选项收成两个字、选项说明各收成一句、下拉宽度改成跟内容走。

**0.2.18** —— 报「正在跑的是哪一版」，不再依赖组件包是否安装。

**0.2.17** —— 重跑的下拉框宽度跟内容走（原来有 190px 下限，被撑满一行）。

**0.2.16** —— 重跑两个补法的选项说明各收成一句，去掉括号堆叠。

**0.2.15** —— 修正后的文案能真正进到页面：客户端按模块 id 缓存，旧 bundle 刷新也换不掉，换版本号是为了换 URL。

**0.2.14** —— 浏览器半侧与宿主半侧全部内置：本包没有任何运行时依赖，装它不会再装别的包；宿主半侧改为从运行中的 harness 解析平台包（`_platform.js`），并把组件导入的兄弟模块一起抄进来。

**0.6.7** —— component bump: `dsh-log-trim` 0.8.4.

- `dsh-log-trim` 0.8.3 -> **0.8.4**: follows three fixes in the trim kernel.
  `image/offload`'s `data.targets[].seq` never took part in renumbering, so the targets
  kept their old numbers and the host rejected the log with `target seq N is not a
  current surface node`; separately, `renumber` used to move the record to the very
  front of the log, where the node stack is empty and `pruneOffloadTargets` judged it
  and its targets dead. Both are fixed: the targets move with the events they point at
  and the record stays where it stood. `plugin:dsh-edit-turn/patch`'s `targets[].seq`
  was the same blind spot and is fixed too.

**0.6.6** —— component bump: `dsh-rerun-turn` 0.3.2; the component cards on the
settings page are purple now.

- `dsh-rerun-turn` 0.3.1 -> **0.3.2**: a turn whose reply never finalized can be
  re-run again after its prompt is edited. The carrier a prompt rewrite writes is
  appended after the original turn's `turn/end`, so it has no `turn/start` bracket
  of its own and no `data.turn` - it got no turn number, the "a turn with only a
  prompt" branch of the rerun list skipped it, and "save and re-run" answered only
  "saved, but this turn has no reply that can be re-run". The carrier now inherits
  the turn of the event it replaced, under a deliberately narrow test (a prompt
  rewrite only); the other three carriers - this plugin's own rerun carrier, the
  deletion carrier and a compaction's fold carrier - inherit nothing, because their
  `turn` is provenance ("which turn was retired"), not identity. **Turns that do
  have a reply were never affected.**
- The component cards on the settings page get a purple outline, a heavier left
  edge and a faint purple fill, with one step for each theme, and the card name
  follows the colour - so which setting belongs to which component reads at a glance.

**0.6.5** —— component bump: `dsh-delete-turn` 0.3.3.

- `dsh-delete-turn` 0.3.0 -> **0.3.3**, picking up three releases:
  - **0.3.1**: the delete action's landing spot is a configurable selector list, so when another plugin shadows the user-message slot and draws its own action strip (publishing `.mtx-actions`, say) the button no longer lands above the edit button or on the editor box. The settings page gains an "action strip selectors" field.
  - **0.3.2**: streaming no longer costs a full pass per frame. One scheduler per session coalesces to one pass per frame and runs only when the view, the node signature or a real host insertion/removal changed; text-node churn no longer wakes it.
  - **0.3.3**: the scheduler's queue flag is a boolean. When the environment's `requestAnimationFrame` runs its callback synchronously, the old code left the flag `undefined` and refused every later pass, so the overlay stopped tracking the transcript.

**0.6.4** —— component bump: `dsh-delete-turn` 0.3.0.

- `dsh-delete-turn` 0.2.9 -> **0.3.0**: the observer no longer treats its own writes as news
  while the session is idle. `applyDom` writes injected hosts into the same `document.body`
  subtree it observes, and re-inserting a host is itself a childList change, so every pass
  queued the next one and the loop never settled -- one core at 100% for 20 s straight,
  frame rate 62 -> 11. A MutationRecord batch naming only nodes this plugin injected no
  longer schedules a pass.

**0.6.0** — against v0.5.23: five components become seven, four of them upgraded.

- New: **Fork anywhere** (`dsh-fork-anywhere` 0.1.2) — fork at any sent message or compaction checkpoint.
- New: **Bare preset** (`dsh-bare-preset` 0.2.0, host-only) — the vendor tool now supports host-only components and carries `persona.mjs` with a rewritten URL.
- `dsh-edit-turn` 0.5.24 → **0.6.0**: icons scale with the content font (`16px + delta`, buttons `28px + delta`); in-place footer is transparent (no top/bottom seam); footer controls enlarged; dropping a file into the editor no longer duplicates it into the composer, and the host overlay closes properly.
- `dsh-rerun-turn` 0.2.11 → **0.3.0**: same icon sizing; assistant-row entry renders before `/state` (disabled until known).
- `dsh-delete-turn` 0.2.4 → **0.2.7**: delete entry now appears wherever the official copy does (key id/rpcId lookup); the three entries scale with the font.
- `dsh-markdown-bubble` 0.1.5 → **0.2.0**: Bubble Lite / Pro layouts (Pro spans the column, matches the composer width, hairline when idle, rounded frame on hover); the host's optimistic bubble uses the same look; 16px gap under the action strip; a layout card on the plugin page.
- `dsh-log-trim` stays 0.7.9.
- Tooling: `link:local`, and host-only support in the vendor tool.

**0.5.10** — the boot scan no longer freezes the host (the bug that left the session list empty).

- The whole scan now runs in a worker (`src/vendor/host/dsh-log-trim.worker.mjs`); the main thread only receives a summary. Measured here: 162 sessions with 12 large ones went from **117 s of blocked event loop** to a **43 ms worst stall**.
- Decompression, parsing and re-compression yield between slices (`readLogAsync` / `encodeLogAsync`), and between sessions.
- Two wasteful passes in `keepLastWindows`: `events.find()` inside a map over visible events was O(n²), and events that were about to be dropped were still `structuredClone`d. 18 MB log: 6.3 s → 1.6 s.
- The boot scan starts 3 s after mount so the first screen loads first.

**0.5.9** — fix a missing vendored verifier.

- `dsh-log-trim.js` / `lossless.js` dynamically import `dsh-log-trim.vendor.verify-session-log.mjs`, but 0.5.8 shipped only `dsh-log-trim.verify-session-log.mjs`, whose own import pointed at a non-existent `dsh-log-trim.compact-session.mjs`. Any trim reaching pre-write verification threw `Cannot find module`. Both names now exist and every internal import resolves.
- New `test/vendor-imports.test.js` scans all relative imports under `src/vendor/host/` so a dangling copy cannot ship again.

**0.3.0** — the settings page moved to this plugin's own row, and the component cards are the components' own.

- **A row surface instead of a settings tab**: registered under `plugins.row.config` with the `dsh-as-aistudio#dsh-as-aistudio` key (`<package name>#<row id>`), so OUR row in the plugin manager gains the configure arrow every other plugin in this profile already has.
- **No second implementation**: the edit, rerun and delete cards render each component's own `exports.ConfigCard`, so the two surfaces share one preference and one storage key; a component that is not running contributes no card.
- **Each card speaks its own namespace**, and the version comes from what is vendored (`src/vendor/versions.json`) rather than from an installed package, which is why a fully self-contained studio never reports "version unknown".
