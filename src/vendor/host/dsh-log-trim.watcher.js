// dsh-log-trim host half (dsh-log-trim.watcher.js), VENDORED by tools/vendor.mjs - DO NOT EDIT.
//
// Source: ../dsh-log-trim/lib/watcher.js  (v0.8.8, sha256 065dda0e6b4ac331)
// Regenerate with `npm run vendor`; test/sync.test.js fails when this is stale.
//
// src/shell.js imports the copy named after the component, which is why the
// studio installs with no runtime dependency on the component package.
/**
 * 事件驱动的窗口计数：靠「压缩发生」这一个信号推进，不解压全文。
 *
 * 宿主没有压缩事件可订阅，但压缩会往日志里写 `compaction/start`、
 * `compaction/summary`、`compaction/end`。日志是多帧 zstd，所以只解**最后一帧**
 * 就能知道刚刚压没压过；一帧最多 256 条事件，几毫秒的事。
 *
 * 计数规则：
 *   - 每个 `compactionId` 只算一次窗口；
 *   - 减掉会话开头那个没有检查点的设置窗，就是「界面窗口数」；
 *   - 切完之后不推算，直接读产物数一遍（`applyWindowSplit` 返回的 `windowsAfter`）。
 */

import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'

/** zstd 帧魔数。 */
const FRAME_MAGIC = Buffer.from([0x28, 0xb5, 0x2f, 0xfd])
/** 读文件尾部多少字节去找最后一帧。 */
const TAIL_BYTES = 1 << 19
/** 压缩相关的记账事件。 */
const COMPACTION_TYPES = new Set(['compaction/start', 'compaction/summary', 'compaction/end'])

/**
 * 从一段日志字节里解出**最后一帧**的事件。
 *
 * 只认最靠后的那个帧魔数；解不出来（正在写、帧不完整）就返回 null。
 *
 * @param {Buffer} buf - 文件尾部的一段字节。
 * @returns {object[]|null} 最后一帧的事件；拿不到时 null。
 */
export function lastFrameEvents(buf) {
  if (buf === null || buf === undefined || buf.length < 8) return null
  let at = -1
  for (let i = buf.length - 4; i >= 0; i -= 1) {
    if (buf[i] === FRAME_MAGIC[0] && buf[i + 1] === FRAME_MAGIC[1] && buf[i + 2] === FRAME_MAGIC[2] && buf[i + 3] === FRAME_MAGIC[3]) {
      at = i
      break
    }
  }
  if (at < 0) return null
  let chunk = null
  try {
    chunk = zlib.zstdDecompressSync(buf.subarray(at))
  } catch {
    return null
  }
  const events = []
  for (const line of chunk.toString('utf8').split('\n')) {
    if (line.trim() === '') continue
    try {
      events.push(JSON.parse(line))
    } catch {
      // 尾巴上可能是不完整的一行，跳过。
    }
  }
  return events
}

/**
 * 读一份日志文件的最后一帧。
 *
 * @param {string} logFile - 日志路径。
 * @param {number} [tailBytes] - 读多少尾部字节。
 * @returns {Promise<object[]|null>} 最后一帧的事件。
 */
export async function readLastFrame(logFile, tailBytes = TAIL_BYTES) {
  let stat
  try {
    stat = await fs.promises.stat(logFile)
  } catch {
    return null
  }
  const size = Math.min(tailBytes, stat.size)
  const handle = await fs.promises.open(logFile, 'r')
  try {
    const buf = Buffer.alloc(size)
    await handle.read(buf, 0, size, stat.size - size)
    return lastFrameEvents(buf)
  } finally {
    await handle.close()
  }
}

/**
 * 这一帧里出现了哪些**没见过的**压缩记录。
 *
 * @param {object[]|null} events - 最后一帧的事件。
 * @param {Set<string>} seen - 已经计过数的压缩 id。
 * @returns {{ fresh: string[], hasCompaction: boolean }} 新压缩 id 与是否见到压缩记录。
 */
export function newCompactions(events, seen) {
  if (!Array.isArray(events)) return { fresh: [], hasCompaction: false }
  const fresh = []
  let hasCompaction = false
  for (const event of events) {
    if (COMPACTION_TYPES.has(event.type) === false) continue
    hasCompaction = true
    // 只认 end：start / summary 是同一个压缩的其它记账行，提前计入会把一次压缩
    // 数成三窗。
    if (event.type !== 'compaction/end') continue
    const id = event.data?.compactionId
    if (typeof id !== 'string' || seen.has(id)) continue
    seen.add(id)
    fresh.push(id)
  }
  return { fresh, hasCompaction }
}

// Recursive watches also report .archive/session.v4.jsonl.zstd. Only a live
// session directly inside a workspace is eligible, including on deferred retry.
export function isWatchedLog(root, logFile) {
  if (!root || !logFile) return false
  const relative = path.relative(root, logFile)
  const parts = relative.split(path.sep)
  return !path.isAbsolute(relative) && parts.length === 3 && parts[0] !== '..' && parts[0] !== '.archive' &&
    /^session-[A-Za-z0-9][A-Za-z0-9._-]*$/.test(parts[1]) && parts[2] === 'session.v4.jsonl.zstd'
}

/**
 * 盯着会话目录，日志一变就把路径交给回调（自带防抖与自我写入过滤）。
 *
 * @param {string} sessionsRoot - 会话根目录。
 * @param {(logFile: string) => void} onTouch - 变化回调。
 * @param {{ debounceMs?: number, logger?: object }} [options] - 防抖与日志。
 * @returns {() => void} 停止监听的函数。
 */
export function watchSessions(sessionsRoot, onTouch, options = {}) {
  const debounceMs = options.debounceMs ?? 1500
  const timers = new Map()
  const logger = options.logger ?? {}

  const fire = (logFile) => {
    try {
      onTouch(logFile)
    } catch (error) {
      if (typeof logger.warn === 'function') logger.warn(`[dsh-log-trim] 变化处理失败：${error instanceof Error ? error.message : String(error)}`)
    }
  }

  const touch = (logFile) => {
    const existing = timers.get(logFile)
    if (existing !== undefined) clearTimeout(existing)
    timers.set(logFile, setTimeout(() => {
      timers.delete(logFile)
      fire(logFile)
    }, debounceMs))
  }

  let watcher = null
  try {
    watcher = fs.watch(sessionsRoot, { recursive: true }, (eventName, filename) => {
      if (filename === null || filename === undefined) return
      const file = path.resolve(sessionsRoot, String(filename))
      if (isWatchedLog(sessionsRoot, file)) touch(file)
    })
  } catch (error) {
    if (typeof logger.warn === 'function') logger.warn(`[dsh-log-trim] 无法监听会话目录：${error instanceof Error ? error.message : String(error)}`)
    return () => {}
  }

  return () => {
    for (const timer of timers.values()) clearTimeout(timer)
    timers.clear()
    try {
      watcher.close()
    } catch {
      // 关掉就行。
    }
  }
}
