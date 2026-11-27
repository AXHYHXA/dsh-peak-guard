import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { apply } from '../index.js'

const dir = mkdtempSync(join(tmpdir(), 'peak-guard-'))
const stateFile = join(dir, 'state.json')
const forceFile = join(dir, 'force-phase')

const deliveries = []
let guard
let contextText
let preStep

const ctx = {
  effect(fn) {
    return fn()
  },
  on(event, listener) {
    if (event === 'agent/pre-step') preStep = listener
    return () => {}
  },
  get(name) {
    if (name === 'typertGateway') {
      return {
        async invoke({ args }) {
          deliveries.push({ sessionId: args.sessionId, text: args.content[0].text })
        },
      }
    }
    return undefined
  },
  systemPrompt: {
    context(section) {
      contextText = section.text
      return () => {}
    },
  },
  tools: {
    guard(fn) {
      guard = fn
      return () => {}
    },
  },
}

apply(ctx, { stateFile, tickMs: 60000 })

const agent = { session: { id: 'sess-abc123-4567' } }
const assembly = { agent }
const force = (phase) => writeFileSync(forceFile, phase, 'utf8')
const guardOf = (name) => guard({ name })

// 1. 谷时：无注入文本、无拦截
force('valley')
assert.equal(contextText(assembly), '')
assert.equal(guardOf('bash'), undefined)

// 2. 收束窗口：提示写检查点，禁止新开子代理，普通工具仍放行
force('wrap')
const wrapText = contextText(assembly)
assert.match(wrapText, /峰前收束/)
assert.match(wrapText, /\.peak-guard\/checkpoint-sess-abc\.md/)
assert.match(guardOf('subagent'), /收束窗口/)
assert.equal(guardOf('bash'), undefined)

// 3. 峰时：硬拦截，仅 plugin_manager 放行
force('peak')
assert.match(guardOf('bash'), /峰时已暂停/)
assert.match(guardOf('write'), /峰时已暂停/)
assert.equal(guardOf('plugin_manager'), undefined)
assert.match(contextText(assembly), /峰时暂停/)

// 4. 会话在峰时被标定未完成，谷时被自动唤醒并投递恢复消息
await preStep({ agent }, async () => ({ kind: 'proceed', messages: [] }))
force('valley')
guardOf('bash') // 触发阶段刷新 -> 谷时恢复
await new Promise((resolve) => setTimeout(resolve, 100))
assert.equal(deliveries.length, 1)
assert.match(deliveries[0].text, /谷时恢复/)
assert.match(deliveries[0].text, /checkpoint-sess-abc\.md/)
assert.equal(deliveries[0].sessionId, 'sess-abc123-4567')
const finalState = JSON.parse(readFileSync(stateFile, 'utf8'))
assert.equal(finalState.sessions['sess-abc123-4567'].status, 'resumed')

console.log('index.js: 峰谷守护行为验证通过（注入/拦截/标定/唤醒）')
