# 峰谷调度守护 · dsh-token-peak-guard

给 DeepSeek Harness（DSH）用的 **token 峰谷调度插件**：按 token 峰谷时段自动调度工作区里所有会话——峰前 15 分钟收束并保存检查点，峰时硬性拦住工具调用，谷时自动唤醒未完成的会话接着做。

> 时段按 `Asia/Shanghai`（北京时间）判断：工作日 `09:00–12:00`、`14:00–18:00` 为峰时，其余（含周末与法定节假日）为谷时。2026 / 2027 年国务院法定节假日已内置。

## 它能做什么

| 阶段 | 时段 | 插件行为 |
| --- | --- | --- |
| 谷时 | 工作日 00:00–08:45、12:00–13:45、18:00–24:00；周末与法定节假日全天 | 自动唤醒峰时被打断的会话，提示从检查点继续 |
| 收束窗口 | 工作日 08:45–09:00、13:45–14:00 | 注入收束提示，拒绝 `subagent` / `subagent_fork` / `workflow`，其余工具正常 |
| 峰时 | 工作日 09:00–12:00、14:00–18:00 | 硬拦截全部工具调用，仅放行 `plugin_manager` 作为紧急出口 |

进入收束窗口时，会话会收到提示，要求把「已完成 / 未完成 / 下一步」写进工作区根目录 `.peak-guard/checkpoint-<会话 id 前 8 位>.md`，并在回复里标明「未完成」。峰时开始后，最近 3 小时内活跃的会话被标定为 `paused`；谷时开始后插件逐个投递恢复消息，从检查点接着做。

## 安装

从 npm：

```
dsh plugin --profile desktop add dsh-token-peak-guard
```

从 GitHub：

```
dsh plugin --profile desktop add github:AXHYHXA/dsh-peak-guard
```

本地目录（开发态）：

```
dsh plugin --profile desktop add /path/to/dsh-peak-guard
```

装好后在 设置 → 插件 里显示为「峰谷调度守护」（英文环境为 Peak-hour guard）。改动对所有会话即时生效，跨重启保留。

## 配置

在 profile 的 `cordis.patch.yml` 里覆盖 `peak-guard` 行的 `config`：

```yaml
- id: peak-guard
  config:
    windows: ['09:00-12:00', '14:00-18:00']
    leadMinutes: 15
    workdays: [1, 2, 3, 4, 5]
    holidays: ['2026-12-31']
    enabled: true
    wakeOnValley: true
    tickMs: 30000
```

| 键 | 默认值 | 说明 |
| --- | --- | --- |
| `timezone` | `Asia/Shanghai` | 判断时段用的时区 |
| `windows` | `['09:00-12:00', '14:00-18:00']` | 峰时窗口，可多段 |
| `leadMinutes` | `15` | 峰前多少分钟进入收束窗口 |
| `workdays` | `[1,2,3,4,5]` | 可能有峰时的星期（1=周一） |
| `holidays` | `[]` | 追加的节假日，`YYYY-MM-DD`（内置 2026/2027 法定节假日） |
| `enabled` | `true` | 关掉后不再拦截也不再唤醒 |
| `allowToolsDuringPeak` | `['plugin_manager']` | 峰时放行的工具 |
| `wrapDenyTools` | `['subagent','subagent_fork','workflow']` | 收束窗口拒绝的工具 |
| `wakeOnValley` | `true` | 谷时是否自动唤醒未完成会话 |
| `tickMs` | `30000` | 内部计时器间隔 |

## 验证

想看「峰时」效果，在状态目录放一个强制阶段文件（1 小时后自动失效）：

```
echo peak > "$DSH_HOME/peak-guard/force-phase"
```

之后再调用工具会被拒；把内容改成 `valley` 或删掉文件即恢复。状态文件默认在 `$DSH_HOME/peak-guard/state.json`，记录每个会话的进度状态。

## 限制

- 只在 DSH Host 进程存活时工作；进程关掉就没有定时唤醒。
- 阶段切换靠 30 秒一次的计时器，加上工具调用与提示组装的触发，最多滞后约 30 秒。
- 注入文本只随阶段变化（不带倒计时），以免每步破坏提示前缀缓存。
- 谷时唤醒依赖 `agents` 注册表：会话已被彻底结束就不再唤醒，记录会标为 `stale`。

## 开发

```
node test/window.test.mjs   # 时间窗纯函数，34 条断言
node test/plugin.test.mjs   # 插件行为：注入 / 拦截 / 标定 / 唤醒
```

## License

MIT
