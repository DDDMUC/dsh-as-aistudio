// dsh-log-trim host half (dsh-log-trim.window-split.js), VENDORED by tools/vendor.mjs - DO NOT EDIT.
//
// Source: ../dsh-log-trim/lib/window-split.js  (v0.8.8, sha256 b880465fa1e63e2c)
// Regenerate with `npm run vendor`; test/sync.test.js fails when this is stale.
//
// src/shell.js imports the copy named after the component, which is why the
// studio installs with no runtime dependency on the component package.
/**
 * 窗口对切：宿主读的日志只留 2 窗，被切掉的按「每 2 窗一份」排成历史切片。
 *
 * 规则：
 *   - 当前日志的窗口数是 2 的倍数、且 >= 4 才切；
 *   - 切完之后宿主读的那份只剩最后 2 窗；
 *   - 前面的窗口每 2 窗写成一份历史切片，编号从最老开始递增；
 *   - 历史切片宿主永不读取，所以只保证「可解析」，不追求能当会话负载。
 *
 * 切片布局（N 窗的会话，N 为偶数）：
 *
 *   session.v4.jsonl.zstd.h-001   窗口 1–2   （最老）
 *   session.v4.jsonl.zstd.h-002   窗口 3–4
 *   ...
 *   session.v4.jsonl.zstd.h-k     窗口 N-3、N-2
 *   session.v4.jsonl.zstd         窗口 N-1、N  （宿主读这一份）
 */

import fs from 'node:fs'
import path from 'node:path'

import {
  assertNoGoalEventsDropped,
  checkpointTailStart,
  checkLogVersion,
  commitTrim,
  derivedHistory,
  encodeLogAsync,
  readLogAsync,
  snapToTurnStart,
  stageTrim,
  windowsOf,
} from './dsh-log-trim.vendor.compact-session.mjs'
import { buildReshapeTrim } from './dsh-log-trim.window-reshape.js'

/** 偶数额时宿主保留的窗口数。 */
export const KEEP_WINDOWS_EVEN = 2
/** 奇数额时宿主保留的窗口数（多留一窗，被切掉的仍是偶数，能整片切）。 */
export const KEEP_WINDOWS_ODD = 3
/** 兼容别名：偶数情形下保留的窗口数。 */
export const KEEP_WINDOWS = KEEP_WINDOWS_EVEN
/** 每片历史切片覆盖的窗口数。 */
export const SPLIT_STEP = 2
/** 触发对切的最小窗口数。 */
export const SPLIT_MIN = 4

/**
 * 该留几窗：偶数留 2、奇数留 3。
 *
 * 这样「总数 - 保留数」永远是偶数，被切掉的窗口总能整片（每 2 窗一份）切完，
 * 不会剩下半片。
 *
 * @param {number} windows - 带检查点的窗口数。
 * @returns {number} 保留的窗口数。
 */
export function keepWindowsFor(windows) {
  return windows % SPLIT_STEP === 0 ? KEEP_WINDOWS_EVEN : KEEP_WINDOWS_ODD
}
/** 历史切片的后缀前缀。 */
export const SLICE_PREFIX = '.h-'
/** 切片里那条元信息的类型。 */
export const SLICE_META_TYPE = 'trim-history'

/**
 * 第 index 个历史切片的路径。编号固定宽度，字典序即时间序。
 *
 * @param {string} logFile - 会话日志路径。
 * @param {number} index - 1 起的切片编号。
 * @returns {string} 切片路径。
 */
export function historySlicePath(logFile, index) {
  const width = index < 1000 ? 3 : String(index).length
  return `${logFile}${SLICE_PREFIX}${String(index).padStart(width, '0')}`
}

/**
 * 列出已有的历史切片，按编号升序。
 *
 * @param {string} logFile - 会话日志路径。
 * @returns {{ index: number, path: string }[]} 切片列表。
 */
export function listHistorySlices(logFile) {
  const dir = path.dirname(logFile)
  const base = path.basename(logFile) + SLICE_PREFIX
  let names = []
  try {
    names = fs.readdirSync(dir)
  } catch {
    return []
  }
  return names
    .filter((name) => name.startsWith(base))
    .map((name) => ({ index: Number(name.slice(base.length).replace(/[^0-9]/g, '')), name }))
    .filter((entry) => Number.isSafeInteger(entry.index) && entry.index > 0)
    .sort((a, b) => a.index - b.index)
    .map((entry) => ({ index: entry.index, path: path.join(dir, entry.name) }))
}

/**
 * 读一份切片开头的元信息。
 *
 * @param {string} slicePath - 切片路径。
 * @returns {Promise<object|null>} 元信息，读不出来时 null。
 */
export async function readSliceMeta(slicePath) {
  try {
    const { events } = await readLogAsync(slicePath)
    const meta = events.find((event) => event.type === SLICE_META_TYPE)
    return meta === undefined ? null : meta
  } catch {
    return null
  }
}

/**
 * 写一份历史切片。
 *
 * 第一行是元信息（切片号、窗口区间、seq 区间、来源会话），后面才是事件本身；
 * 宿主只读固定文件名，所以这份文件怎么组织都行，但保持 JSONL + 多帧 zstd 便于
 * 用同一套工具读回来。
 *
 * @param {string} logFile - 会话日志路径。
 * @param {number} index - 切片编号。
 * @param {object[]} events - 该区间的原始事件。
 * @param {object} meta - 元信息字段（windows / fromSeq / toSeq / sessionId / createdAt）。
 * @returns {Promise<{ index: number, path: string, events: number, bytes: number }>}
 */
export async function writeHistorySlice(logFile, index, events, meta) {
  const target = historySlicePath(logFile, index)
  const header = {
    type: SLICE_META_TYPE,
    version: 1,
    session: meta.sessionId ?? path.basename(path.dirname(logFile)),
    slice: index,
    windows: meta.windows,
    fromSeq: meta.fromSeq,
    toSeq: meta.toSeq,
    events: events.length,
    createdAt: meta.createdAt ?? new Date().toISOString(),
  }
  const bytes = await encodeLogAsync(header, events)
  await fs.promises.writeFile(target, bytes)
  return { index, path: target, events: events.length, bytes: bytes.length }
}


/**
 * 切片计划：被切掉的窗口每 2 窗一片，编号接在已有序号后面。
 *
 * 抽成纯函数是为了能直接测——真日志很难凑齐「4 或 6 个窗口」的样本。
 *
 * @param {{ startSeq: number }[]} windows - `windowsOf()` 的结果。
 * @param {{ keep?: number, baseWindow?: number }} [options] - 保留数、本次第一片的绝对窗口号。
 * @returns {{ index: number, firstWindow: number, lastWindow: number, fromSeq: number, toSeq: number|null }[]}
 */
export function planHistorySlices(windows, options = {}) {
  // 「窗口」指界面上那一窗，也就是带检查点的窗口；`windowsOf` 的第 1 项是会话开头的
  // 设置窗（系统提示词、权限、预设），它没有检查点、只出现在最老的那一片里。
  const realIndexes = windows
    .map((window, index) => ({ window, index }))
    .filter((entry) => entry.window.checkpointSeq !== null)
    .map((entry) => entry.index)
  const realWindows = realIndexes.length
  const keep = options.keep ?? keepWindowsFor(realWindows)
  const baseWindow = options.baseWindow ?? 1
  const cutWindows = realWindows - keep
  const plan = []
  for (let offset = 0; offset < cutWindows / SPLIT_STEP; offset += 1) {
    const localFirst = offset * SPLIT_STEP + 1
    const firstWindow = baseWindow + offset * SPLIT_STEP
    // 第一片要把设置窗一起带走（它的 startSeq 就是日志开头）。
    const fromSeq = offset === 0 ? windows[0].startSeq : windows[realIndexes[localFirst - 1]].startSeq
    const localNext = localFirst + SPLIT_STEP
    const toSeq = localNext <= realWindows ? windows[realIndexes[localNext - 1]].startSeq : null
    plan.push({
      index: options.startIndex === undefined ? offset + 1 : options.startIndex + offset,
      firstWindow,
      lastWindow: firstWindow + 1,
      fromSeq,
      toSeq,
    })
  }
  return plan
}

/**
 * 这一份日志该不该切。
 *
 * @param {object[]} windows - `windowsOf()` 的结果。
 * @returns {{ split: boolean, reason: string, windows: number }}
 */
export function shouldSplit(windows) {
  const total = Array.isArray(windows) ? windows.length : 0
  if (total < SPLIT_MIN) return { split: false, reason: `只有 ${total} 个窗口，未到 ${SPLIT_MIN}`, windows: total }
  return { split: true, reason: `${total} 个窗口，可以切（留 ${keepWindowsFor(total)}）`, windows: total }
}

/**
 * 切点：第 `(real - keep + 1)` 个检查点「保留尾巴」的起点，再退到整轮起点。
 *
 * @param {object[]} events - 原始事件。
 * @param {number} [keep] - 保留窗口数。
 * @returns {{ cutSeq: number|null, realWindows: number }}
 */
export function splitPoint(events, keep = KEEP_WINDOWS_EVEN) {
  const windows = windowsOf(events)
  const real = windows.filter((window) => window.checkpointSeq !== null)
  if (real.length <= keep) return { cutSeq: null, realWindows: real.length }
  const firstKept = real.length - keep + 1
  const boundary = checkpointTailStart(events, real[firstKept - 1].checkpointSeq)
  return { cutSeq: snapToTurnStart(events, boundary), realWindows: real.length }
}

/**
 * 把一份日志切成「当前 2 窗」+ 若干「每 2 窗一份」的历史切片。
 *
 * 顺序是「先写历史、再提交」：历史多写一份没有害处（下次会覆盖同编号），
 * 而提交之后才发现历史没写出来就真的丢了内容。
 *
 * @param {string} logFile - 会话日志路径。
 * @param {object} [options] - 透传给 `stageTrim` 的选项。
 * @returns {Promise<object>} 裁剪摘要，附带写出的历史切片。
 */
export async function applyWindowSplit(logFile, options = {}) {
  const original = await readLogAsync(logFile, options.sourceVersion)
  const windows = windowsOf(original.events)
  // 判定与切分都用「界面窗口」的口径：带检查点的那些窗。
  const realWindows = windows.filter((window) => window.checkpointSeq !== null).length
  const decision = shouldSplit(Array.from({ length: realWindows }, () => ({ checkpointSeq: null })))
  // 与旧路径同样的分类：这两种都是「判定不裁」，不是故障。
  if (decision.split === false) throw new Error(`不需要裁：${decision.reason}`)
  const keep = keepWindowsFor(realWindows)
  const point = splitPoint(original.events, keep)
  if (point.cutSeq === null) throw new Error(`不需要裁：只剩 ${point.realWindows} 个带检查点的窗口`)

  const verifyStaging = async (staging) => {
    const { verifyLog } = await import('./dsh-log-trim.verify-session-log.mjs')
    const check = await verifyLog(staging)
    if (check.ok !== true) {
      const bad = (check.checks ?? []).filter((item) => !item.ok).map((item) => `${item.name} ${item.detail}`).join('；')
      throw new Error(`裁剪结果没通过宿主校验，未写入：${bad}`)
    }
  }

  let staged = null
  let builtReshape = null
  try {
    staged = await stageTrim(logFile, keep, { ...options, sourceVersion: original.sourceVersion, requireWindowCut: true })
    await verifyStaging(staged.staging)
  } catch (error) {
    if (staged !== null) {
      fs.rmSync(staged.staging, { force: true })
      throw error
    }
    // Only a missing cut is eligible for opt-in reconstruction. Never retry a
    // failed validator, lock, model-view check or I/O error with synthetic rows.
    if (options.rebuildFallback !== true || error?.code !== 'NO_WINDOW_CUT') throw error

    // 旧路径切不动这份日志：换「结构重建」—— 见 window-reshape.js。
    builtReshape = buildReshapeTrim(original.events, keep)
    if (builtReshape === null) throw error
    assertNoGoalEventsDropped(original.events, builtReshape.events)
    const before = derivedHistory(original.events)
    const after = derivedHistory(builtReshape.events)
    if (before.length !== after.length || before.some((entry, i) => entry !== after[i])) throw new Error('重建会改变模型视图，未写入')
    const stamp = new Date().toISOString().replace(/[:.]/g, '-')
    const staging = `${logFile}.staging-${stamp}`
    const backup = `${logFile}.precompact-${stamp}`
    await fs.promises.writeFile(staging, await encodeLogAsync(original.header, builtReshape.events), { flag: 'wx' })
    try {
      await verifyStaging(staging)
    } catch (verifyError) {
      fs.rmSync(staging, { force: true })
      throw verifyError
    }
    const afterBytes = fs.statSync(staging).size
    staged = {
      sourceVersion: original.sourceVersion,
      staging,
      backup,
      summary: {
        backup,
        before: { events: original.events.length, bytes: original.compressedBytes, windows: realWindows },
        after: { events: builtReshape.events.length, bytes: afterBytes },
        dropped: original.events.length - builtReshape.events.length,
        refsFixed: 0,
        titlesDropped: 0,
        compactionDropped: 0,
        stream: { stripped: 0, bytesSaved: 0, keepTurns: null },
        transcript: { before: null, after: null },
        model: { before: null, after: null },
        reshape: true,
      },
    }
  }

  try {
    checkLogVersion(logFile, staged.sourceVersion)
  } catch (error) {
    fs.rmSync(staged.staging, { force: true })
    throw error
  }
  // 被切掉的窗口是 1..(N - keep)，每 2 窗一片。窗口 1 从日志第一条事件起算，
  // 所以第一片天然含会话开头的设置事件。
  const existing = listHistorySlices(logFile)
  const previous = existing.length === 0 ? null : await readSliceMeta(existing[existing.length - 1].path)
  // 绝对窗口号接着上一片往下编号；读不到元信息就按「每片 2 窗」推算。
  const baseWindow = previous !== null && Array.isArray(previous.windows)
    ? Number(previous.windows[1]) + 1
    : existing.length * SPLIT_STEP + 1
  const plan = planHistorySlices(windows, {
    keep,
    baseWindow,
    startIndex: existing.length + 1,
  })
  const slices = []
  for (const slice of plan) {
    const sliceEvents = original.events.filter((event) => {
      const seq = Number(event.seq)
      return Number.isSafeInteger(seq) && seq >= slice.fromSeq
        && (slice.toSeq === null || seq < slice.toSeq)
    })
    slices.push(await writeHistorySlice(logFile, slice.index, sliceEvents, {
      sessionId: path.basename(path.dirname(logFile)),
      windows: [slice.firstWindow, slice.lastWindow],
      fromSeq: slice.fromSeq,
      toSeq: slice.toSeq === null ? null : slice.toSeq - 1,
    }))
  }

  const summary = await commitTrim(staged, logFile)
  // 切完必须**实测**产物窗口数：切点会退到轮次边界，理论上"留 2 窗"和实际
  // 留下的窗口数可能差一窗。计数表用这个值，才不会永远以为自己到阈值了。
  let windowsAfter = null
  try {
    windowsAfter = windowsOf((await readLogAsync(logFile)).events)
      .filter((window) => window.checkpointSeq !== null).length
  } catch {
    windowsAfter = null
  }
  return {
    ...summary,
    windows: realWindows,
    windowsAfter,
    kept: keep,
    cutSeq: builtReshape === null ? point.cutSeq : builtReshape.cutSeq,
    reshape: builtReshape !== null,
    history: {
      slices: slices.map((slice, position) => ({
        index: slice.index,
        path: path.basename(slice.path),
        windows: [plan[position].firstWindow, plan[position].lastWindow],
        events: slice.events,
      })),
      appended: slices.reduce((sum, slice) => sum + slice.events, 0),
    },
  }
}
