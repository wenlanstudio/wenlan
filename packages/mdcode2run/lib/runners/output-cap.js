"use strict"
/**
 * 统一的输出上限口径（2026-12-10）。
 *
 * 默认不截断：程序真实打印什么就回传什么（与 shell/powershell runner 的
 * DEFAULT_MAX_CHARS = Infinity 同口径，也与 IDEA 的「引擎侧不预截断」一致）。
 * 仅当用户在引擎配置里显式设了 MAX_OUTPUT_CHARS 才收窄——此时保尾：
 * 尾部才是程序真正的输出/结果，头部常被环境日志（class.path、连接横幅）占满，
 * 保头会把结果挤掉（ZooKeeper 的 CONNECTED 就是这么丢的）。
 */

const DEFAULT_MAX_CHARS = Number.POSITIVE_INFINITY

/** 从配置/opts 解析上限；缺省或非法一律不截断。 */
const resolveMaxChars = (opts = {}) => {
  const raw = opts.maxChars ?? opts.config?.MAX_OUTPUT_CHARS
  if (raw == null || raw === "") return DEFAULT_MAX_CHARS
  const n = Number(raw)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : DEFAULT_MAX_CHARS
}

/** 纯保尾（不加标记）：用于流式累积，避免每来一个 chunk 就多一个标记。 */
const tailKeep = (text, maxChars) => {
  const value = String(text ?? "")
  if (!Number.isFinite(maxChars) || maxChars <= 0 || value.length <= maxChars) return value
  return value.slice(-maxChars)
}

/** 保尾截断 + 单次标注：仅在最终回传结果的边界调用一次。 */
const capTail = (text, maxChars) => {
  const value = String(text ?? "")
  if (!Number.isFinite(maxChars) || maxChars <= 0 || value.length <= maxChars) return value
  return tailKeep(value, maxChars) + "\n...（已截断，保留尾部）"
}

module.exports = { DEFAULT_MAX_CHARS, resolveMaxChars, capTail, tailKeep }
