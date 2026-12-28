# 开发指南

S18 已完成本地模拟、并发压测、隔离切换和回滚演练，未正式发布或上线。

[第四批分片模拟、压测及隔离切换命令](acceptance/S18.md)

## 安装与验收

```sh
pnpm install --frozen-lockfile
pnpm run check
pnpm run build
pnpm start
```

在 Debian GNU/Linux 13 上使用 Node.js 24.24.0、pnpm 11.25.0、TypeScript 5.9.3、Vitest 4.0.18 和 fast-check 4.3.0 验证。检查依次执行类型检查、Node.js 样例与 Vitest。首批无需环境变量或数据库。

## 联机开发与回归

服务只监听 127.0.0.1:3814，托管 apps/web/dist。POST /api/seat 使用游客 Cookie 入座，实时通道为 /live/桌号，GET /api/past 返回当前游客最近 20 局。不同玩家用独立浏览器上下文。同一桌的第二个标签会接管同一游客。

通过进程环境传入 [.env.example](../.env.example) 中的选项。STORAGE 默认 runtime/sandayi.sqlite。CLOCK 默认 35000 毫秒，断线后保留截止时间，超时转为托管，房主暂停时保存剩余时长。PACE 默认 580 毫秒，控制托管动作间隔。底分输入范围为 1–100，均属客户端或服务默认设置。

构建后运行 `pnpm exec playwright install chromium` 和 `pnpm run browser`。可用 CHROME 环境变量指定现有浏览器并省略下载。脚本自动创建临时数据库和 43814 端口的测试进程，结束后清理。网页开发当前使用构建后的同源服务。

## S10–S13 对局与模拟

创建 `packages/match` 的 `Match`，传入 size、seed，可选 previous 和 base。按座位确认准备。用 `view()` 取当前操作人视图，交给 `packages/ai` 的 `decide` 或 `Pool.request`。通过 `submit` 提交 actor、seq 和 move。结算后调用 `restart` 进入下一局。

线程池默认 2 个线程，每个任务默认 300 ms。按对局与座位指定独立任务键。新请求替换同键任务，控制权变化时调用 cancel，取消结果为 null。超时或队列满时使用基础策略，提交仍走裁判校验。结束后调用 close。使用 `archive()` 留存裁判记录，交给 `packages/replay` 的 `restore` 重算 history 和 result。

```sh
node packages/replay/simulate.ts 5000 sandayi.jsonl
node packages/ai/stress.ts
```

第一个参数为每种人数的目标局数，向上补齐整轮。第二个参数为新文件路径，已有文件不会覆盖。失败时保留已提交动作与出错操作。存档包含种子及私有动作，禁止用作玩家视图、AI 输入或普通日志。详见[测试报告](testing.md)。

## 离线调用顺序

- `packages/cards` 用牌面和副本号区分实体牌，向 `distribute` 注入 `replayRandom` 可复现发牌。
- `packages/rules` 用 `Bidding` 和 `Reserve` 管理叫分和底牌。取底、埋牌或出牌后，对新手牌调用 `packages/patterns` 的 `index`，不沿用旧索引。
- `classify` 只分析所选牌。用 `inspect` 检查甩牌，罚后若已达标就停止，否则按实际领出的牌验证 `reply`，再用 `resolve` 裁定赢家。
- `packages/scoring` 的 `Ledger` 分开记录实收分与罚分，跟踪挑战和终局。每局使用独立实例。

## 开发前

1. 阅读 README.md、AGENTS.md、CONTRIBUTING.md。
2. 阅读 [楚雄三打一规则](game-rules/三打一.md)，区分已确认与待核实条目。
3. 检查当前分支、工作区和最近提交。
4. 确认任务不越过本仓库玩法边界。

## 开发约定

- 文档和用户可见说明使用中文。
- 保持变更聚焦，避免无关重构。
- 规则先行：规则确认、状态设计、实现、测试、文档同步。
- 不在缺少架构决策时引入框架、数据库或第三方服务。

## 工程初始化与交付顺序

1. S01 核对 Node.js LTS、pnpm、TypeScript、Vite 与 SQLite 驱动的兼容性，记录操作系统和精确版本。本仓库独立维护依赖锁、环境变量示例和 CNB 配置。
2. 先在干净环境验证安装、类型检查和测试，再将实际可用的命令写入本页。保留现有样例，逐步增加直接调用正式规则模块的测试。
3. S18 按路线图执行综合验收、恢复演练与发行。架构变化需记录决策、替代方案和影响。
4. 以 main 为主线，独立记录中文提交和未发布变更。每阶段附验收命令、环境、结果与未完成事项。发现真实牌局问题时保留脱敏牌例，修正后加入回归集。
