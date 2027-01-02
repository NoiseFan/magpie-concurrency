<h1 align="center">Magpie 实时并发</h1>

<p align="center">
  <a href="https://www.npmjs.com/package/magpie-concurrency"><img src="https://img.shields.io/npm/v/magpie-concurrency" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/magpie-concurrency"><img src="https://img.shields.io/npm/dm/magpie-concurrency" alt="npm downloads"></a>
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/magpie-concurrency"><img src="https://img.shields.io/npm/v/magpie-concurrency" alt="npm version"></a>
  <a href="https://www.npmjs.com/package/magpie-concurrency"><img src="https://img.shields.io/npm/dm/magpie-concurrency" alt="npm downloads"></a>
</p>

在 Magpie 里查看正在处理和排队的请求，设置各账号的并发上限，跟踪最近 60 秒的并发变化，以及今天的响应速度和 Token 用量。

如果这个插件对你有帮助，欢迎给 [NoiseFan/magpie-concurrency](https://github.com/NoiseFan/magpie-concurrency) 点个 Star。

![Magpie 实时并发界面预览](https://raw.githubusercontent.com/NoiseFan/magpie-concurrency/main/docs/example.png)

## 安装

插件发布到 npm 后，在终端执行以下命令。macOS 上如果找不到 `magpie` 命令，可以使用 `/Applications/magpie.app/Contents/MacOS/magpie`。

```sh
magpie plugin add magpie-concurrency
```

安装后，在 Magpie 侧边栏的 **插件** 分组中打开 **实时并发**。如果入口没有出现，打开 **扩展 → 插件 → 已安装**，确认插件已启用。

## 查看并发和请求

- 顶部的 **最大 N 个请求** 汇总已启用账号和供应商 API 密钥的有限并发上限。全部不限时显示 **并发不限**。在 Magpie 的 **供应商** 页面修改并发上限后，切回插件就会重新读取，即使监控已暂停也会更新上限。
- **处理中**显示网关已接收、没有等待并发名额的请求。**排队中**显示正在等待名额的请求。
- **最近 60 秒**的趋势图用绿色实线表示处理中，橙色虚线表示排队中。
- **请求明细**显示模型、状态、等待时间和实际消耗时间。实际消耗时间已扣除等待时间。带 `≈` 的等待时间为估算值。
- 请求结束后在明细中保留 3 秒，结束的请求不计入当前并发。
- 页面可见时每秒刷新一次。在页面顶部点击 **暂停** 或 **继续**。滚动请求列表时，概览和表头保持可见。

## 设置账号并发

在 **实时并发** 页面右上角点击 **并发设置**。列表只显示已启用的订阅账号和供应商 API 密钥，空闲账号也会列出。在目标行输入上限，点击 **保存** 或按回车。

- **1–1000** 表示这个账号最多同时处理的请求数。不同模型和路由组共用该上限。
- **0** 表示不限制该账号的并发数。
- **清空后保存** 会移除账号的单独设置，恢复供应商默认值。

保存会通过本机 Magpie 的 `provider account-concurrency` 命令修改该账号的设置。保存成功后会直接显示新的上限。点击 **返回监控** 会恢复进入设置前的刷新状态。

## 查看今日用量

今日指标从本地时间零点起统计，只包含经过 Magpie 的请求。

| 指标 | 含义 |
| --- | --- |
| 今日平均 TTFT | 收到首个 Token 的平均耗时。 |
| 今日平均 TPOT | 每个输出 Token 的平均生成耗时，单位为毫秒/Token。 |
| 今日 Token 总数 | 输入、输出、缓存读取和缓存写入的 Token 之和。 |

## 卸载

在 **扩展 → 插件 → 已安装** 中移除 **实时并发**，或在终端执行以下命令。

```sh
magpie plugin rm magpie-concurrency
```
