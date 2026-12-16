// dsh-log-trim host half (dsh-log-trim.window-reshape.js), VENDORED by tools/vendor.mjs - DO NOT EDIT.
//
// Source: ../dsh-log-trim/lib/window-reshape.js  (v0.8.7, sha256 2db1eb76fae07b20)
// Regenerate with `npm run vendor`; test/sync.test.js fails when this is stale.
//
// src/shell.js imports the copy named after the component, which is why the
// studio installs with no runtime dependency on the component package.
/**
 * 窗口对切的「结构重建」路径。
 *
 * `keepLastWindows` 走的是一套「选事件集 + renumber 重排」的旧办法；遇到层层嵌套的
 * checkpoint 链（每个 checkpoint 的 replace 起点就是上一个 checkpoint）时，那条路
 * 走不通：删掉一个 checkpoint 会让它压着的历史重新露到表面上。这里换一种做法。
 *
 * 思路：
 *   1. 从一条 **turn/start** 处切：切点之后的事件全部留下，切点之前只补「仍然被
 *      引用」的 replace 端点（递归闭包）——它们是遮蔽链的锚点，少了遮蔽就失效。
 *   2. 补齐结构依赖：继承标记、tool/call 及其广告商、保留 checkpoint 的压缩组。
 *   3. 把「窗口」数量降到要保留的数目：多出来的旧 checkpoint 只**去掉窗口身份**
 *      （`source.kind` 从 compact-checkpoint 改成 user），它的 replace 原样保留 ——
 *      表面语义一点不变，但它不再算一个窗口。
 *   4. 保序重编号（不重排），再把切点之前那批锚点搬进后缀里第一个打开的 step，
 *      并把它们的 turn/step 号码对齐 —— 它们原本那一轮的括号已经随前缀删掉了。
 *   5. 逐条比对模型可见的对话（顺序、内容）必须与原日志完全一致。
 */

import { foldSurface, renumber, windowsOf } from './dsh-log-trim.vendor.compact-session.mjs'

const isCheckpoint = (event) => event.type === 'user/message' && event.data?.source?.kind === 'compact-checkpoint'

/**
 * 模型可见内容的指纹：对话按顺序逐条列，系统提示词单独成组（`renumber` 允许
 * 把它们挪位置；内容多重集不能少）。
 *
 * 与宿主侧 `viewParts` 的口径一致。
 */
export function viewSignature(events) {
  const bySeq = new Map(events.map((event) => [event.seq, event]))
  const visible = foldSurface(events).visible
  const dialog = []
  const system = []
  for (const seq of visible) {
    const event = bySeq.get(seq)
    const signature = event === undefined
      ? 'missing:' + seq
      : event.type + '\u0000' + JSON.stringify(event.data?.message ?? null)
    if (event !== undefined && (event.type === 'system/message' || event.type === 'developer/message')) system.push(signature)
    else dialog.push(signature)
  }
  return { dialog, system }
}

/** 两个视图是否一致：对话必须逐条同位置；系统提示词的多重集不能少。 */
export function sameView(left, right) {
  if (left.dialog.length !== right.dialog.length) return false
  for (let index = 0; index < left.dialog.length; index += 1) {
    if (left.dialog[index] !== right.dialog[index]) return false
  }
  if (right.system.length < left.system.length) return false
  const remaining = [...right.system].sort()
  for (const signature of [...left.system].sort()) {
    const at = remaining.indexOf(signature)
    if (at < 0) return false
    remaining.splice(at, 1)
  }
  return true
}

/** 候选切点：那些「开头是窗口」的 turn —— 里面有 system/message 或 compaction/start。 */
export function candidateCuts(events) {
  const starts = events.filter((event) => event.type === 'turn/start').map((event) => event.seq)
  const cuts = []
  for (let index = 0; index < starts.length; index += 1) {
    const from = starts[index]
    const to = index + 1 < starts.length ? starts[index + 1] : Number.POSITIVE_INFINITY
    let interesting = false
    for (const event of events) {
      if (event.seq < from) continue
      if (event.seq >= to) break
      if (event.type === 'system/message' || event.type === 'compaction/start') { interesting = true; break }
    }
    if (interesting) cuts.push(from)
  }
  // 从最靠后的开始试：切得多、留得少，优先。
  return cuts.sort((a, b) => b - a)
}

/**
 * 以一个 turn/start 为切点试组装一份日志。
 *
 * @returns {{ events: object[], cutSeq: number, demoted: number } | null}
 */
export function cutAt(events, cut, keep) {
  const bySeq = new Map(events.map((event) => [event.seq, event]))
  const keepSet = new Set()
  for (const event of events) if (event.seq >= cut) keepSet.add(event.seq)
  // replace 端点闭包：端点不在保留集，那条 replace 就只能降级 append，被它遮蔽的
  // 内容就会重新露到表面（模型可见内容变化）。
  for (let round = 0; round < 16; round += 1) {
    let added = false
    for (const event of events) {
      if (keepSet.has(event.seq) === false) continue
      const op = event.surfaceOp
      if (op === null || op === undefined || typeof op !== 'object') continue
      for (const endpoint of [Number(op.startSeq), Number(op.endSeq)]) {
        if (Number.isSafeInteger(endpoint) && keepSet.has(endpoint) === false && bySeq.has(endpoint)) {
          keepSet.add(endpoint)
          added = true
        }
      }
    }
    if (added === false) break
  }
  // 继承标记：宿主对 seeded 会话的硬要求。
  const seed = events.filter((event) => event.type === 'session/end-seed' && event.data?.inherited === true).pop()
  if (seed !== undefined) keepSet.add(seed.seq)
  // tool/result 必须有配对的 tool/call，且那条 call 必须先被某条 assistant/message 广告过。
  for (let round = 0; round < 4; round += 1) {
    let added = false
    for (const event of events) {
      if (keepSet.has(event.seq) === false || event.type !== 'tool/result') continue
      const callId = event.data?.toolCallId ?? event.data?.message?.toolCallId
      if (typeof callId !== 'string') continue
      const call = events.find((candidate) => candidate.type === 'tool/call'
        && (candidate.data?.callId === callId || candidate.data?.id === callId || candidate.data?.toolCallId === callId))
      if (call === undefined || keepSet.has(call.seq)) continue
      keepSet.add(call.seq)
      added = true
      const owner = events.find((candidate) => candidate.type === 'assistant/message'
        && Array.isArray(candidate.data?.message?.content)
        && candidate.data.message.content.some((block) => block?.type === 'tool-call' && block.id === callId))
      if (owner !== undefined) keepSet.add(owner.seq)
    }
    if (added === false) break
  }
  // 保留为 checkpoint 的载体必须有完整的压缩组（start/summary/end）。
  for (const event of events) {
    if (keepSet.has(event.seq) === false || isCheckpoint(event) === false) continue
    const id = event.data.source.compactionId
    if (typeof id !== 'string') continue
    for (const member of events) if (member.data?.compactionId === id) keepSet.add(member.seq)
  }
  // inbox 投影：`agent/inbox/spliced` 是按长度重放的状态机，留下半截就会越界。
  // 原日志最终 inbox 为空时全删等价；非空时保留原样（交给原路径）。
  {
    const state = { 'next-turn': [], 'next-step': [] }
    let ok = true
    const splices = events.filter((event) => event.type === 'agent/inbox/spliced')
    for (const event of splices) {
      const splice = event.data ?? {}
      const list = state[splice.target]
      if (list === undefined) { ok = false; break }
      const at = Math.min(Number.isSafeInteger(splice.start) ? splice.start : 0, list.length)
      const removed = Math.min(Number.isSafeInteger(splice.removedCount) ? splice.removedCount : 0, list.length - at)
      state[splice.target] = list.toSpliced(at, removed, ...(Array.isArray(splice.inserted) ? splice.inserted : []))
    }
    const empty = ok && state['next-turn'].length === 0 && state['next-step'].length === 0
    if (empty) for (const event of splices) keepSet.delete(event.seq)
  }

  let kept = events.filter((event) => keepSet.has(event.seq)).map((event) => structuredClone(event))
  const checkpoints = kept.filter(isCheckpoint)
  const demote = checkpoints.length - keep
  if (demote < 0) return null
  // 只去掉「窗口身份」：replace 原样保留，表面语义不变。
  for (const checkpoint of checkpoints.slice(0, demote)) {
    const source = { ...checkpoint.data.source }
    delete source.compactionId
    checkpoint.data = { ...checkpoint.data, source: { ...source, kind: 'user' } }
  }

  let renamed = renumber(kept, { keepOrder: true }).events
  // 切点之前的锚点没有自己的 turn/step 括号：把它们搬进后缀里第一个打开的 step 并
  // 对齐 turn/step 号码。它们都是表面/记账事件，搬动不改相对顺序。
  const turnAt = renamed.findIndex((event) => event.type === 'turn/start')
  if (turnAt > 0) {
    const anchors = renamed.slice(0, turnAt)
    const rest = renamed.slice(turnAt)
    const stepAt = rest.findIndex((event) => event.type === 'step/start')
    const turn = rest[0]?.data?.turn
    const step = stepAt >= 0 ? rest[stepAt].data?.step : undefined
    const adjusted = anchors.map((event) => (event.data === undefined || event.data === null ? event : {
      ...event,
      data: {
        ...event.data,
        ...(Number.isSafeInteger(event.data.turn) ? { turn } : {}),
        ...(Number.isSafeInteger(event.data.step) && step !== undefined ? { step } : {}),
      },
    }))
    renamed = stepAt < 0 ? [...rest, ...adjusted] : [...rest.slice(0, stepAt + 1), ...adjusted, ...rest.slice(stepAt + 1)]
    renamed = renumber(renamed, { keepOrder: true }).events
  }
  return { events: renamed, cutSeq: cut, demoted: demote }
}

/**
 * 在候选切点上找一份「视图不变、窗口数为 keep」的重建结果。
 *
 * @param {object[]} events - 原始事件。
 * @param {number} keep - 要保留的窗口数。
 * @returns {{ events: object[], cutSeq: number, demoted: number } | null}
 */
export function buildReshapeTrim(events, keep) {
  const real = windowsOf(events).filter((window) => window.checkpointSeq !== null).length
  if (real <= keep) return null
  const wanted = viewSignature(events)
  for (const cut of candidateCuts(events)) {
    const built = cutAt(events, cut, keep)
    if (built === null) continue
    if (sameView(wanted, viewSignature(built.events)) === false) continue
    const after = windowsOf(built.events).filter((window) => window.checkpointSeq !== null).length
    if (after !== keep) continue
    return built
  }
  return null
}
