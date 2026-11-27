import assert from 'node:assert/strict'
import { phaseAt, nextChange, formatClock, describePhase } from '../lib/window.js'

/** 北京时间 -> ISO 瞬间 */
const bj = (text) => Date.parse(`${text}+08:00`)

const cases = [
  ['2026-11-27T08:44', 'valley'], // 周五早间
  ['2026-11-27T08:45', 'wrap'],
  ['2026-11-27T08:59', 'wrap'],
  ['2026-11-27T09:00', 'peak'],
  ['2026-11-27T11:59', 'peak'],
  ['2026-11-27T12:00', 'valley'], // 午休谷时
  ['2026-11-27T13:44', 'valley'],
  ['2026-11-27T13:45', 'wrap'],
  ['2026-11-27T14:00', 'peak'],
  ['2026-11-27T17:59', 'peak'],
  ['2026-11-27T18:00', 'valley'],
  ['2026-11-28T10:00', 'valley'], // 周六
  ['2026-11-29T10:00', 'valley'], // 周日
  ['2026-10-01T10:00', 'valley'], // 国庆
  ['2026-02-16T10:00', 'valley'], // 春节
  ['2027-06-09T10:00', 'valley'], // 2027 端午单日
  ['2027-06-10T10:00', 'peak'], // 2027 端午次日恢复
  ['2026-11-30T09:30', 'peak'], // 周一
]

for (const [when, expected] of cases) {
  const got = phaseAt(bj(when)).phase
  assert.equal(got, expected, `${when} 应为 ${expected}，实际 ${got}`)
}

// 边界：下一次变化
assert.deepEqual(formatClock(540), '09:00')
assert.equal(nextChange(bj('2026-11-27T08:44')).at, bj('2026-11-27T08:45'))
assert.equal(nextChange(bj('2026-11-27T08:46')).at, bj('2026-11-27T09:00'))
assert.equal(nextChange(bj('2026-11-27T11:59')).at, bj('2026-11-27T12:00'))
assert.equal(nextChange(bj('2026-11-27T18:00')).at, bj('2026-11-30T08:45')) // 跨周末到周一
assert.equal(nextChange(bj('2026-11-27T18:00')).phase, 'wrap')

// 周五收束窗口内的下一次变化是峰时开始
assert.equal(nextChange(bj('2026-11-27T13:50')).at, bj('2026-11-27T14:00'))

// 描述文本
assert.equal(describePhase(phaseAt(bj('2026-11-27T10:00'))), '峰时（至 12:00）')
assert.equal(describePhase(phaseAt(bj('2026-11-27T08:50'))), '收束窗口（09:00 进入峰时）')
assert.equal(describePhase(phaseAt(bj('2026-11-28T10:00'))), '谷时（周末）')

// 自定义窗口与提前量
const custom = { windows: ['07:00-09:00'], leadMinutes: 30 }
assert.equal(phaseAt(bj('2026-11-27T06:30'), custom).phase, 'wrap')
assert.equal(phaseAt(bj('2026-11-27T07:00'), custom).phase, 'peak')
assert.equal(phaseAt(bj('2026-11-27T09:00'), custom).phase, 'valley')

// 追加节假日
assert.equal(phaseAt(bj('2026-12-24T10:00'), { holidays: ['2026-12-24'] }).phase, 'valley')
assert.equal(phaseAt(bj('2026-12-24T10:00')).phase, 'peak')

console.log(`window.js: ${cases.length + 16} 条断言全部通过`)
