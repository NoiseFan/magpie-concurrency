# Magpie 实时并发

打开 Magpie，在侧边栏选择 **插件 → 实时并发**。请求状态变化时，页面通过 SSE 接收更新。在 **共 N 个请求** 这一行点击 **暂停** 或 **继续**。只有请求列表可以滚动，概览和表头保持可见。切换到其他页面时，插件断开订阅。

![示例数据展示 4 个处理中、16 个排队中，以及今日平均 TTFT、TPOT 和 Token 总数。](docs/example.png)

## 读懂数字

| 页面 | 计算方式 | 含义 |
| --- | --- | --- |
| 处理中 | `requests - waiting` | 网关已接收且没有等待并发名额的请求。可能仍在等待速率额度或执行脱敏。 |
| 排队中 | `waiting` | 正在等待并发名额的请求。 |
| 总请求数 | `requests` | 处理中和排队中的请求之和。 |

今天的指标来自本机网关的 `/v1/magpie/usage?period=today`。从本地零点开始统计，只计入经过 Magpie 的请求。页面随实时数据更新用量，连续两次查询至少间隔 5 秒。

| 今日指标 | 含义 |
| --- | --- |
| 平均 TTFT | 收到首个 Token 的平均等待时间，按 `ttft_ms ÷ timed ÷ 1000` 换算为秒。 |
| 平均 TPOT | 每个输出 Token 的平均生成耗时，按网关有效样本的 `decode_ms ÷ decode_out` 计算，单位为毫秒/Token。 |
| Token 总数 | 输入、输出、缓存读取、缓存写入之和。推理 Token 已包含在输出中。 |

当日没有有效计时样本时，对应耗时显示长横线。用量读取失败时，三项均显示长横线，请求明细继续更新。

绿色实线表示处理中，橙色虚线表示排队中。图表只保留最近 60 秒的本页采样。断线时数字显示为长横线，连接恢复后自动更新。

## 查看请求明细

**等待时间**包括等待并发名额和速率额度的时间。排队时，带有 `≈` 的数字按本次尝试的开始时间估算。请求出队后，插件用网关记录的各次等待时长校准。

**实际消耗时间**为总耗时减去各次等待时间，包含网关处理、网络传输和上游响应。排队时这一列显示长横线。网关未提供计时记录时，插件同样以长横线表示缺失值。

请求结束后，两列数字停止变化。**已完成**、**已失败**和**已取消**的行在结束 3 秒后消失。顶部的当前请求数不包含这些行。

明细使用网关报告的请求阶段。只有网关明确返回 `upstream` 时，页面才会标为 **上游响应中**。如果网关没有给出足够的阶段信息来定位排队请求，相关行显示 **状态未知**。总数仍按网关的计数显示。

## 安装或卸载

从源码安装时，先在插件目录构建页面和本机服务，再将该目录添加到 Magpie。安装后保留目录。

```sh
pnpm install --frozen-lockfile
pnpm run build
/Applications/magpie.app/Contents/MacOS/magpie plugin add "$PWD"
```

如果侧边栏没有出现 **实时并发**，点一次 **扩展 → 插件** 刷新列表。

卸载时，在同一目录执行以下命令。

```sh
/Applications/magpie.app/Contents/MacOS/magpie plugin rm "$PWD"
```

## 开发与测试

使用 `package.json` 指定的 Node.js 和 pnpm 版本。

```sh
pnpm run dev        # 在终端显示的本机地址预览仪表盘
pnpm run lint       # 使用 Antfu 的 ESLint 规则检查项目
pnpm run lint:fix   # 修复可自动处理的 lint 问题
pnpm run typecheck  # 检查 Vue 和 TypeScript 类型
pnpm test          # 构建项目并运行 Vitest
```

Vite 开发服务默认从 `127.0.0.1:3425` 读取 Magpie 数据。网关使用其他本机端口时，可运行 `MAGPIE_ADDR=127.0.0.1:3426 pnpm run dev`。

`src/server/service.ts` 提供页面和 HTTP 接口，`src/server/stream.ts` 订阅网关事件、读取快照和用量，`src/server/timing.ts` 计算等待时间和实际耗时。发布包可用 `pnpm pack` 构建。Magpie 直接加载 `dist/server/index.js`，本机服务从 `dist/` 提供构建后的页面。

安装依赖时会注册 Git 提交前钩子，通过 `lint-staged` 检查和修复已暂存的 JavaScript、TypeScript、Markdown、YAML 和 JSON 文件。

准备发布时运行 `pnpm run release`。确认版本后，`bumpp` 会创建版本提交和标签，并推送到远端。

## 数据来源

页面服务默认监听 `127.0.0.1:34671`，只访问本机的 HTTP 网关。插件通过 [路由事件](https://github.com/yetone/magpie/blob/d4073abc20811fb714bce27d0650e1b69ae77dce/docs/subsystems/gateway-routing.md#route-events-for-a-display)订阅变化，使用 `/v1/magpie/concurrency` 核对排队请求数，通过 `/v1/magpie/trace` 获取各次等待和结束时间。有请求时每秒补查一次，SSE 暂不可用时自动改为每秒查询并尝试重连。

路由记录可能包含账号和会话信息。页面服务只保留显示所需的字段，不向界面传递账号、会话标识或提示词。插件不写入历史记录，不修改路由或并发上限。
