# 峰谷调度守护（peak-guard）

按 token 峰谷时段自动调度工作区全部会话的工作节奏：峰前收束保存、峰时硬停、谷时自动续做。

## 时段规则

全部按 `Asia/Shanghai`（北京时间）墙钟判断，周一至周五且不在法定节假日列表中的日期才可能有峰时。

| 阶段 | 时段 | 插件行为 |
| --- | --- | --- |
| 谷时 | 工作日 00:00–08:45、12:00–13:45、18:00–24:00；周末与法定节假日全天 | 自动唤醒峰时被打断的会话，提示从检查点继续 |
| 收束窗口 | 工作日 08:45–09:00、13:45–14:00（峰前 15 分钟） | 注入收束提示，拒绝 `subagent` / `subagent_fork` / `workflow` 这类会开启长任务或子代理的工具，其余工具正常 |
| 峰时 | 工作日 09:00–12:00、14:00–18:00 | 硬拦截全部工具调用，仅放行 `plugin_manager` 作为紧急出口 |

内置 2026、2027 年国务院法定节假日（元旦、春节、清明、劳动节、端午、中秋、国庆）。调休补班的周六、周日仍按周末算，不做补班处理。

## 收束与续做协议

进入收束窗口时，会话会收到一条注入提示，要求：

1. 把「已完成 / 未完成 / 下一步」写入工作区根目录 `.peak-guard/checkpoint-<会话 id 前 8 位>.md`；
2. 在回复里明确标注「未完成」并写出恢复的第一步；
3. 结束本轮。

峰时开始后，最近 3 小时内活跃的会话会被标定为 `paused`（未完成）。谷时开始后，插件对每个 `paused` 会话投递一条恢复消息（先走 `typertGateway` 的 session prompt，失败回退 `agents.get(id).followup(...)`），成功则记为 `resumed`，投递失败记为 `resume-failed`。超过 3 天的未完成记录会被标记为 `stale`，不再唤醒；超过 7 天的记录会被清理。

## 状态文件

`$DSH_HOME/peak-guard/state.json`，默认 `C:\Users\<用户>\.dsh\peak-guard\state.json`。结构：

```json
{
  "phase": "peak",
  "nextChangeAt": "2026-11-27T02:00:00.000Z",
  "updatedAt": "2026-11-27T01:10:00.000Z",
  "sessions": {
    "<会话 id>": {
      "status": "active | wrapping | paused | resumed | resume-failed | stale",
      "lastSeen": "ISO 时间",
      "checkpoint": ".peak-guard/checkpoint-<short>.md",
      "markedUnfinished": true,
      "peakAt": "ISO 时间",
      "resumedAt": "ISO 时间"
    }
  }
}
```

## 配置

插件 patch 里的 `config` 会覆盖默认值：

| 键 | 默认 | 说明 |
| --- | --- | --- |
| `enabled` | `true` | 总开关，关掉后一律按谷时处理 |
| `timezone` | `Asia/Shanghai` | 判断墙钟用的时区 |
| `windows` | `["09:00-12:00", "14:00-18:00"]` | 峰时区间，可自行调整 |
| `leadMinutes` | `15` | 峰前提前收束的分钟数 |
| `workdays` | `[1,2,3,4,5]` | 视为工作日的星期（1 = 周一） |
| `holidays` | `[]` | 追加的法定节假日日期，格式 `YYYY-MM-DD` 或 `YYYY-MM-DD..YYYY-MM-DD` |
| `allowToolsDuringPeak` | `["plugin_manager"]` | 峰时仍放行的工具 |
| `wrapDenyTools` | `["subagent","subagent_fork","workflow"]` | 收束窗口拒绝的工具 |
| `wakeOnValley` | `true` | 谷时是否自动唤醒未完成会话 |
| `tickMs` | `30000` | 定时检查间隔 |
| `stateFile` | `null` | 自定义状态文件路径，`null` 表示用 `$DSH_HOME/peak-guard/state.json` |
| `checkpointPrefix` | `.peak-guard/checkpoint` | 检查点路径前缀 |

## 手动验证（强制阶段）

在状态文件同目录写一个 `force-phase` 文件，内容为 `peak`、`wrap` 或 `valley`，可临时把全部会话切到该阶段，便于验证拦截与注入。该文件只在写入后 1 小时内有效，删除即失效。验证完请删除。

## 限制

- 只在本机 Host 进程存活时生效：DSH 未运行期间不会唤醒、不会拦截，重启后首次定时检查会补做阶段标定。
- 阶段切换最多滞后一个检查间隔（默认 30 秒）；工具调用与系统提示在被调用时会即时重算阶段，因此实际拦截是即时的。
- 注入文本只随阶段变化，不含「剩余 N 分钟」之类的倒计时，避免每一步破坏提示前缀缓存。
- 恢复投递依赖会话仍在 `agents` 注册表中；已被彻底关闭或归档的会话会记为 `resume-failed`，不会凭空唤醒。
- 峰时只放行 `plugin_manager`：若需要紧急继续工作，可用它在设置里临时禁用本插件，谷时再启用。
