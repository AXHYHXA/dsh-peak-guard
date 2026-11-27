/**
 * peak-guard：按 token 峰谷调度所有会话的人力工作节奏。
 *
 * - 峰前收束窗口：向进入本轮次的会话注入「尽快收束并保存检查点、标注未完成」的提示。
 * - 峰时：用 tool guard 硬拦截所有工具调用（plugin_manager 作为紧急出口），并注入暂停说明。
 * - 谷时：把峰时被打断、标定为「未完成」的会话唤醒，提醒从检查点继续。
 *
 * 全部状态写在 DSH_HOME/peak-guard/state.json；不影响会话历史格式。
 */
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { DEFAULTS, describePhase, formatClock, nextChange, phaseAt } from './lib/window.js'

export const name = 'peak-guard'
export const inject = ['systemPrompt', 'tools']

const LOG = '[peak-guard]'
const HOUR = 3600000

function log(...args) {
  console.log(LOG, ...args)
}

function stateHome(config) {
  if (typeof config.stateFile === 'string' && config.stateFile !== '') return config.stateFile
  const home = process.env.DSH_HOME || join(homedir(), '.dsh')
  return join(home, 'peak-guard', 'state.json')
}

function readJson(path) {
  try {
    if (!existsSync(path)) return {}
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (error) {
    log('读取状态文件失败：', error?.message ?? error)
    return {}
  }
}

function writeJson(path, value) {
  try {
    const tmp = `${path}.tmp`
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
    renameSync(tmp, path)
  } catch (error) {
    log('写入状态文件失败：', error?.message ?? error)
  }
}

/** 会话 id -> 检查点相对路径（相对该会话工作区根目录）。 */
function checkpointPath(prefix, sessionId) {
  const short = String(sessionId ?? 'unknown').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 8) || 'unknown'
  return `${prefix}-${short}.md`
}

function sessionIdOf(agent) {
  const id = agent?.session?.id
  return typeof id === 'string' && id !== '' ? id : undefined
}

export function apply(ctx, rawConfig) {
  const config = { ...DEFAULTS, ...(rawConfig ?? {}) }
  const statePath = stateHome(config)
  const forcePath = join(dirname(statePath), 'force-phase')

  const state = readJson(statePath)
  state.sessions = state.sessions ?? {}

  /** 本轮次见到过的会话（内存，用于峰时标定活跃会话）。 */
  const recent = new Map()
  const texts = new Map()
  let current = null
  let until = null
  let lastPersist = 0
  let force = null
  let forceMtime = -1

  function refreshForce() {
    let mtime = 0
    try {
      mtime = statSync(forcePath).mtimeMs
    } catch {
      mtime = 0
    }
    if (mtime === forceMtime) return force
    forceMtime = mtime
    force = null
    if (mtime === 0) return force
    try {
      if (Date.now() - mtime < HOUR) {
        const value = readFileSync(forcePath, 'utf8').trim()
        if (value === 'peak' || value === 'wrap' || value === 'valley') force = value
      }
    } catch {
      force = null
    }
    return force
  }

  function phaseNow() {
    if (!config.enabled) return { phase: 'valley', reason: '已停用', date: '', minute: 0 }
    const forced = refreshForce()
    if (forced !== null) {
      const probe = phaseAt(Date.now(), config)
      return { ...probe, phase: forced, reason: '强制阶段（测试）', forced: true }
    }
    return phaseAt(Date.now(), config)
  }

  function checkpointFor(sessionId) {
    return checkpointPath(config.checkpointPrefix ?? DEFAULTS.checkpointPrefix, sessionId)
  }

  function renderNotice(phase, sessionId) {
    if (phase.phase === 'valley') return { text: '', key: 'valley' }
    const cp = checkpointFor(sessionId)
    if (phase.phase === 'wrap') {
      const peakAt = phase.peakAt === undefined ? '峰时' : '北京时间 ' + formatClock(phase.peakAt)
      const text = [
        '【峰谷调度 · 峰前收束】' + peakAt + ' 进入 token 峰时，现在处于收束窗口。',
        '请立即收束，不要开始新的长任务或子代理：',
        '1. 把「已完成 / 未完成 / 下一步（恢复时第一件事）」写入工作区根目录 ' + cp + '；',
        '2. 在回复中明确标注「未完成」并写出恢复时的第一步；',
        '3. 然后结束本轮。谷时开始后会自动收到恢复提醒。',
        '如果当前工作已全部完成，直接在回复中标注「已完成」即可。',
      ].join('\n')
      return { text, key: 'wrap' }
    }
    const ends = phase.endsAt === undefined ? '' : formatClock(phase.endsAt)
    const text = [
      '【峰谷调度 · 峰时暂停】现在是 token 峰时' + (ends === '' ? '' : '（北京时间 ' + ends + ' 结束）') + '。',
      '所有工具调用已被硬拦截：不要尝试调用任何工具，也不要继续实质性工作。',
      '本轮只需用一两句话说明「已按峰谷调度暂停」，并提示谷时开始后会自动恢复未完成的工作。',
      '若确有必须立即执行的紧急事项，告知用户可临时禁用 peak-guard 插件（plugin_manager 是唯一仍放行的工具）。',
    ].join('\n')
    return { text, key: 'peak' }
  }

  function persist(forceWrite = false) {
    const now = Date.now()
    if (!forceWrite && now - lastPersist < 5000) return
    lastPersist = now
    state.updatedAt = new Date(now).toISOString()
    state.phase = current?.phase ?? 'valley'
    state.nextChangeAt = until === null ? null : new Date(until).toISOString()
    writeJson(statePath, state)
  }

  function pruneRecords() {
    const cutoff = Date.now() - 7 * 24 * HOUR
    for (const [id, record] of Object.entries(state.sessions)) {
      const seen = Date.parse(record?.lastSeen ?? '')
      if (Number.isNaN(seen) || seen < cutoff) delete state.sessions[id]
    }
  }

  function markPhaseEntry(phase) {
    const now = Date.now()
    if (phase.phase === 'wrap') {
      for (const [id, seen] of recent) {
        if (now - seen > 2 * HOUR) continue
        const record = state.sessions[id] ?? (state.sessions[id] = {})
        record.status = 'wrapping'
        record.wrapAt = new Date(now).toISOString()
        record.checkpoint = checkpointFor(id)
        log('进入收束窗口：', id.slice(0, 8))
      }
    } else if (phase.phase === 'peak') {
      for (const id of Object.keys(state.sessions)) {
        const record = state.sessions[id]
        const seen = recent.get(id) ?? Date.parse(record?.lastSeen ?? '')
        if (record === undefined || Number.isNaN(seen) || now - seen > 3 * HOUR) continue
        if (record.status === 'resumed') continue
        record.status = 'paused'
        record.markedUnfinished = true
        record.peakAt = new Date(now).toISOString()
        record.checkpoint = checkpointFor(id)
        log('峰时标定未完成：', id.slice(0, 8))
      }
    } else if (phase.phase === 'valley') {
      wakePaused().catch((error) => log('谷时恢复失败：', error?.message ?? error))
    }
    persist(true)
  }

  async function deliver(sessionId, text) {
    const content = [{ type: 'text', text }]
    const gateway = ctx.get('typertGateway')
    if (gateway && typeof gateway.invoke === 'function') {
      try {
        await gateway.invoke({
          namespace: 'session',
          method: 'prompt',
          args: { sessionId, mode: 'queue', content },
        })
        return 'gateway'
      } catch (error) {
        log('gateway 投递失败，回退 followup：', error?.message ?? error)
      }
    }
    const agents = ctx.get('agents')
    const agent = agents && typeof agents.get === 'function' ? agents.get(sessionId) : undefined
    if (agent && typeof agent.followup === 'function') {
      agent.followup({
        id: randomUUID(),
        role: 'user',
        content,
        source: { kind: 'user' },
      })
      return 'followup'
    }
    return null
  }

  async function wakePaused() {
    if (!config.wakeOnValley) return
    const paused = Object.entries(state.sessions).filter(([, record]) => record?.status === 'paused')
    if (paused.length === 0) return
    const now = Date.now()
    for (const [id, record] of paused) {
      const markedAt = Date.parse(record.peakAt ?? '')
      if (!Number.isNaN(markedAt) && now - markedAt > 3 * 24 * HOUR) {
        record.status = 'stale'
        continue
      }
      const checkpoint = record.checkpoint ?? checkpointFor(id)
      const text = [
        '【峰谷调度 · 谷时恢复】北京时间 ' + formatClock(phaseAt(now, config).minute) + ' 起进入谷时，峰时已结束。',
        '此前因峰时中断、被标定为「未完成」的工作现在可以继续：',
        '1. 先读取工作区根目录 ' + checkpoint + '（若不存在，回顾本会话中标有「未完成」的说明）；',
        '2. 从记录的「下一步」继续推进；',
        '3. 如果该工作其实已完成或已不需要，简短说明后结束，不要臆造内容。',
      ].join('\n')
      const via = await deliver(id, text)
      if (via === null) {
        log('唤醒失败（会话未激活）：', id.slice(0, 8))
        record.status = 'resume-failed'
      } else {
        record.status = 'resumed'
        record.resumedAt = new Date(now).toISOString()
        log('谷时恢复：', id.slice(0, 8), 'via', via)
      }
    }
    persist(true)
  }

  function refresh() {
    const phase = phaseNow()
    const changed = current === null || current.phase !== phase.phase
    if (changed) {
      current = phase
      const next = nextChange(Date.now(), config)
      until = next === null ? null : next.at
      log('阶段 ->', describePhase(phase), until === null ? '' : '，下次变化 ' + new Date(until).toISOString())
      markPhaseEntry(phase)
    }
    return phase
  }

  ctx.effect(() =>
    ctx.systemPrompt.context({
      name: 'peak-guard:window',
      order: 880,
      required: true,
      text: (assembly) => {
        const phase = refresh()
        const sessionId = sessionIdOf(assembly?.agent)
        const cached = texts.get(phase.phase + '|' + sessionId)
        if (cached !== undefined) return cached
        const notice = renderNotice(phase, sessionId)
        texts.set(phase.phase + '|' + sessionId, notice.text)
        return notice.text
      },
    }),
  )

  ctx.effect(() =>
    ctx.tools.guard((exec) => {
      const phase = refresh()
      if (phase.phase === 'peak') {
        const allow = config.allowToolsDuringPeak ?? []
        if (allow.includes(exec?.name)) return undefined
        const ends = phase.endsAt === undefined ? '' : '（北京时间 ' + formatClock(phase.endsAt) + ' 结束）'
        return '峰时已暂停' + ends + '：token 峰时禁用工具调用。工作已标定为「未完成」，谷时开始后会自动继续。'
      }
      if (phase.phase === 'wrap' && (config.wrapDenyTools ?? []).includes(exec?.name)) {
        const peakAt = phase.peakAt === undefined ? '峰时' : '峰时 ' + formatClock(phase.peakAt)
        return '峰前收束窗口：不再开启新的长任务或子代理，请立即保存检查点并结束本轮（' + peakAt + ' 开始）。'
      }
      return undefined
    }),
  )

  ctx.on('agent/pre-step', async (payload, next) => {
    const id = sessionIdOf(payload?.agent)
    if (id !== undefined) {
      recent.set(id, Date.now())
      const record = state.sessions[id] ?? (state.sessions[id] = {})
      record.lastSeen = new Date().toISOString()
      if (record.status === undefined || record.status === 'stale' || record.status === 'resume-failed') {
        record.status = current?.phase === 'peak' ? 'paused' : 'active'
      } else if (record.status === 'resumed' && current?.phase === 'valley') {
        record.status = 'active'
      }
      persist()
    }
    return next()
  })

  ctx.effect(() => {
    refresh()
    pruneRecords()
    const timer = setInterval(() => {
      try {
        refresh()
        pruneRecords()
        persist()
      } catch (error) {
        log('定时检查失败：', error?.message ?? error)
      }
    }, Math.max(5000, Number(config.tickMs) || 30000))
    if (typeof timer.unref === 'function') timer.unref()
    return () => clearInterval(timer)
  })

  log('已启用：', statePath, '当前阶段', describePhase(phaseNow()))
}
