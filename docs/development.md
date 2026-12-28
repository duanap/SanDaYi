# 开发指南

S10–S13 已完成离线对局、基础 AI、标准 AI 和回放。下一阶段为 S14，联机服务和网页客户端尚未实现。

## 安装与验收

```sh
pnpm install --frozen-lockfile
pnpm run check
```

在 Debian GNU/Linux 13 上使用 Node.js 24.24.0、pnpm 11.25.0、TypeScript 5.9.3、Vitest 4.0.18 和 fast-check 4.3.0 验证。检查依次执行类型检查、Node.js 样例与 Vitest。首批无需环境变量或数据库。

另在临时目录验证 Vite 7.3.8 最小页面构建和 better-sqlite3 12.6.2 内存查询（SQLite 3.51.2）。未接入应用运行环境，部署前仍需验证目标平台。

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
3. 第二批通过后，按阶段接入联机和客户端。架构变化需记录决策、替代方案和影响。
4. 以 main 为主线，独立记录中文提交和未发布变更。每阶段附验收命令、环境、结果与未完成事项。发现真实牌局问题时保留脱敏牌例，修正后加入回归集。
