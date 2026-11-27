/**
 * 峰谷时间窗计算（纯函数，无 DSH 依赖，可单独用 node 测试）。
 *
 * 峰时定义：周一至周五（不含中国法定节假日）的 [09:00,12:00) 与 [14:00,18:00)。
 * 收束窗口：峰时开始前 leadMinutes 分钟（默认 15）到峰时开始。
 * 其余时间（含午休、夜间、周末、法定节假日）都是谷时。
 */

/** 内置中国法定节假日（国务院通知，已核对 2026 与 2027 年安排）。 */
const BUILTIN_HOLIDAY_RANGES = [
  // 2026
  '2026-01-01..2026-01-03',
  '2026-02-15..2026-02-23',
  '2026-04-04..2026-04-06',
  '2026-05-01..2026-05-05',
  '2026-06-19..2026-06-21',
  '2026-09-25..2026-09-27',
  '2026-10-01..2026-10-07',
  // 2027
  '2027-01-01..2027-01-03',
  '2027-02-05..2027-02-13',
  '2027-04-03..2027-04-05',
  '2027-05-01..2027-05-05',
  '2027-06-09..2027-06-09',
  '2027-09-15..2027-09-15',
  '2027-10-01..2027-10-07',
]

export const DEFAULTS = {
  /** IANA 时区名，峰谷按此时钟计算。 */
  timezone: 'Asia/Shanghai',
  /** 峰时窗口，'HH:MM-HH:MM'，左闭右开。 */
  windows: ['09:00-12:00', '14:00-18:00'],
  /** 峰前收束提前量（分钟）。 */
  leadMinutes: 15,
  /** 工作日（1=周一 … 7=周日）。 */
  workdays: [1, 2, 3, 4, 5],
  /** 追加的法定节假日，'YYYY-MM-DD' 或 'YYYY-MM-DD..YYYY-MM-DD'。内置 2026/2027 已包含。 */
  holidays: [],
  /** 是否启用调度守护。 */
  enabled: true,
  /** 峰时仍允许调用的工具名（默认只留 plugin_manager 作为紧急出口）。 */
  allowToolsDuringPeak: ['plugin_manager'],
  /** 收束窗口内禁止新开的工具（长任务类）。 */
  wrapDenyTools: ['subagent', 'subagent_fork', 'workflow'],
  /** 谷时是否自动唤醒未完成会话。 */
  wakeOnValley: true,
  /** 定时检查间隔（毫秒）。 */
  tickMs: 30000,
  /** 状态文件路径，null 表示 <DSH_HOME>/peak-guard/state.json。 */
  stateFile: null,
  /** 检查点文件名前缀（相对会话工作区根目录）。 */
  checkpointPrefix: '.peak-guard/checkpoint',
}

const MIN = 60000
const DAY = 86400000
const WEEKDAY_INDEX = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

const formatterCache = new Map()
function formatterFor(timezone) {
  let fmt = formatterCache.get(timezone)
  if (fmt === undefined) {
    fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
    })
    formatterCache.set(timezone, fmt)
  }
  return fmt
}

const wallCache = new Map()
/** 取某个瞬间在指定时区的墙上时间。按分钟缓存。 */
export function wallClock(ms, timezone) {
  const key = `${timezone}|${Math.floor(ms / MIN)}`
  const hit = wallCache.get(key)
  if (hit !== undefined) return hit
  const parts = {}
  for (const part of formatterFor(timezone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') parts[part.type] = part.value
  }
  const value = {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    minute: Number(parts.hour) * 60 + Number(parts.minute),
    dow: WEEKDAY_INDEX[parts.weekday] ?? 0,
  }
  if (wallCache.size > 20000) wallCache.clear()
  wallCache.set(key, value)
  return value
}

/** 'HH:MM' -> 分钟数。 */
export function parseClock(text) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(text).trim())
  if (m === null) throw new Error(`无效时间：${text}`)
  const hour = Number(m[1])
  const minute = Number(m[2])
  if (hour > 23 || minute > 59) throw new Error(`无效时间：${text}`)
  return hour * 60 + minute
}

/** 'HH:MM' 格式化分钟数。 */
export function formatClock(minutes) {
  const normalized = ((minutes % 1440) + 1440) % 1440
  const hour = Math.floor(normalized / 60)
  const minute = normalized % 60
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`
}

/** 把 'YYYY-MM-DD' / 'YYYY-MM-DD..YYYY-MM-DD' 展开成日期集合。 */
export function expandDates(ranges) {
  const days = new Set()
  for (const raw of ranges ?? []) {
    const text = String(raw).trim()
    if (text === '') continue
    const [from, to] = text.split('..')
    const start = Date.parse(`${from}T00:00:00Z`)
    if (Number.isNaN(start)) continue
    const end = to === undefined ? start : Date.parse(`${to}T00:00:00Z`)
    if (Number.isNaN(end)) continue
    for (let t = start; t <= end; t += DAY) days.add(new Date(t).toISOString().slice(0, 10))
  }
  return days
}

const holidayCache = new Map()
function holidaySetFor(config) {
  const extra = config.holidays ?? []
  const key = extra.join(',')
  let set = holidayCache.get(key)
  if (set === undefined) {
    set = expandDates([...BUILTIN_HOLIDAY_RANGES, ...extra])
    holidayCache.set(key, set)
  }
  return set
}

const windowCache = new Map()
function windowsFor(config) {
  const key = (config.windows ?? []).join(',')
  let wins = windowCache.get(key)
  if (wins === undefined) {
    wins = (config.windows ?? []).map((item) => {
      const [a, b] = String(item).split('-')
      return { start: parseClock(a), end: parseClock(b) }
    })
    windowCache.set(key, wins)
  }
  return wins
}

/**
 * 判断某个瞬间处于哪个阶段。
 * @returns {{ phase: 'valley'|'wrap'|'peak', reason: string, date: string, minute: number,
 *   peakAt?: number, endsAt?: number, onHoliday?: boolean }}
 */
export function phaseAt(ms, config = {}) {
  const cfg = { ...DEFAULTS, ...config }
  const wall = wallClock(ms, cfg.timezone)
  const onWorkday = (cfg.workdays ?? []).includes(wall.dow)
  const onHoliday = holidaySetFor(cfg).has(wall.date)
  if (!onWorkday || onHoliday) {
    return {
      phase: 'valley',
      reason: onHoliday ? '法定节假日' : '非工作日',
      date: wall.date,
      minute: wall.minute,
      onHoliday,
    }
  }
  const lead = Number(cfg.leadMinutes) || 0
  for (const win of windowsFor(cfg)) {
    if (wall.minute >= win.start - lead && wall.minute < win.start) {
      return { phase: 'wrap', reason: '峰前收束窗口', date: wall.date, minute: wall.minute, peakAt: win.start, onHoliday }
    }
    if (wall.minute >= win.start && wall.minute < win.end) {
      return { phase: 'peak', reason: '峰时', date: wall.date, minute: wall.minute, peakAt: win.start, endsAt: win.end, onHoliday }
    }
  }
  return { phase: 'valley', reason: '谷时', date: wall.date, minute: wall.minute, onHoliday }
}

/** 扫描找到下一次阶段变化（最多 30 天）。 */
export function nextChange(ms, config = {}) {
  const cfg = { ...DEFAULTS, ...config }
  const current = phaseAt(ms, cfg)
  const limit = ms + 30 * DAY
  for (let cursor = (Math.floor(ms / MIN) + 1) * MIN; cursor <= limit; cursor += MIN) {
    const probe = phaseAt(cursor, cfg)
    if (probe.phase !== current.phase) {
      return { at: cursor, phase: probe.phase, wall: probe }
    }
  }
  return null
}

/** 中文摘要，给日志与状态文件用。 */
export function describePhase(phase) {
  if (phase.phase === 'peak') return phase.endsAt === undefined ? '峰时' : `峰时（至 ${formatClock(phase.endsAt)}）`
  if (phase.phase === 'wrap') return phase.peakAt === undefined ? '收束窗口' : `收束窗口（${formatClock(phase.peakAt)} 进入峰时）`
  return phase.reason === '法定节假日' ? '谷时（法定节假日）' : phase.reason === '非工作日' ? '谷时（周末）' : '谷时'
}
