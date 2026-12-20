"use strict"

/**
 * blockSource.js — chart/wavedrom 块体的宽松 JSON 解析，与 wenlan muya 的
 * src/utils/diagram/blockSource.ts 同源（deck 出图与编辑器预览同规格）。
 *
 * 块体是 JS 片段而不是 JSON：注释、`config = { ... }` 赋值、单引号、尾逗号。
 * 直接 JSON.parse 必挂；这里把表层写法改写成合法 JSON。逐字符扫描而不是
 * 正则一把梭：URL（http://…）里既有 `//` 又有像注释结尾的字符。
 *
 * 第三方插件的 `// ==BlockCodeConfig==` 头（@width/@height/@align/…）刻意
 * 不支持——那不是 Typora 官方语法，产品里已整体移除。渲染器各自管尺寸，
 * 本模块只解析值。计算值/展开/函数一律不收，与编辑器 CSP 下无 eval 一致。
 */

/** 掉一个行首的 `x = `，剩下就是值本身。 */
const stripAssignment = src =>
    src.replace(/^\s*(?:(?:const|let|var)\s+[\w$]+|[\w$]+(?:\.[\w$]+)*)\s*=(?!=)/, "").trim()

/** 引号串跳多远（含转义）。 */
function skipString(src, start) {
    const quote = src[start]
    let i = start + 1
    while (i < src.length) {
        if (src[i] === "\\") {
            i += 2
            continue
        }
        if (src[i] === quote)
            return i + 1
        i++
    }
    return src.length
}

/** 无引号属性名能用的字符段。 */
const IDENTIFIER = /^[A-Z_$][\w$]*/i

/**
 * 把单引号 JS 字符串字面量（含外层引号）改写成同一取值的 JSON 双引号字面量。
 * JS 允许 JSON 不收的转义（`\'`、`\v`、`\xHH`、`\u{...}`、反斜杠随缘续字），
 * 所以先把串解码成实际取值，再交给 `JSON.stringify` 重编码——引号、反斜杠、
 * 控制字符一并收拾。解不动的转义原样退回，让块照旧死在 `JSON.parse` 上，
 * 而不是悄悄改掉块的含义。
 */
/** JSON 本来就认识的转义，键是 JS 写在 `\` 后面的那个字母。 */
const SIMPLE_ESCAPES = {
  n: "\n",
  t: "\t",
  r: "\r",
  b: "\b",
  f: "\f",
  v: "\v",
  0: "\0",
}

function jsonFromSingleQuoted(run) {
    let value = ""
    // 外层引号是 run[0] 和 run[run.length - 1]；在它们之间走。
    let i = 1
    while (i < run.length - 1) {
        const ch = run[i]

        if (ch !== "\\") {
            value += ch
            i++
            continue
        }

        const next = run[i + 1]
        if (next === undefined)
            return run

        if (next in SIMPLE_ESCAPES) {
            value += SIMPLE_ESCAPES[next]
            i += 2
            continue
        }

        switch (next) {
            case "x": {
                const hex = run.slice(i + 2, i + 4)
                if (!/^[0-9a-f]{2}$/i.test(hex))
                    return run
                value += String.fromCharCode(Number.parseInt(hex, 16))
                i += 4
                break
            }

            case "u": {
                if (run[i + 2] === "{") {
                    const end = run.indexOf("}", i + 3)
                    const hex = end === -1 ? "" : run.slice(i + 3, end)
                    if (!/^[0-9a-f]+$/i.test(hex))
                        return run
                    const codePoint = Number.parseInt(hex, 16)
                    if (codePoint > 0x10ffff)
                        return run
                    value += String.fromCodePoint(codePoint)
                    i = end + 1
                }
                else {
                    const hex = run.slice(i + 2, i + 6)
                    if (!/^[0-9a-f]{4}$/i.test(hex))
                        return run
                    value += String.fromCharCode(Number.parseInt(hex, 16))
                    i += 6
                }
                break
            }

            case "\n":
            case "\r":
                // 反斜杠接真换行 = 续行，把跨行拼起来。
                i += next === "\r" && run[i + 2] === "\n" ? 3 : 2
                break

            default:
                // `\'`、`\"`、`\\` 以及一切恒等转义，留转义的那个字符本身。
                value += next
                i += 2
        }
    }

    return JSON.stringify(value)
}

/** 扫描所在的容器栈，逗号才知道自己在分隔键还是值。 */
function trackStructure(ch, state, out) {
    switch (ch) {
        case "{":
            state.stack.push("object")
            state.expectKey = true
            state.comma = -1
            break

        case "[":
            state.stack.push("array")
            state.expectKey = false
            state.comma = -1
            break

        case "}":
        case "]":
            // 逗号后面没跟元素——尾逗号，JSON 不收。删掉。
            if (state.comma !== -1) {
                out.splice(state.comma, 1)
                state.comma = -1
            }
            state.stack.pop()
            state.expectKey = false
            break

        case ":":
            state.expectKey = false
            state.comma = -1
            break

        case ",":
            state.comma = out.length - 1
            state.expectKey = state.stack[state.stack.length - 1] === "object"
            break

        default:
            if (!/\s/.test(ch))
                state.comma = -1
    }
}

/**
 * 把 JS 对象字面量里合法而 JSON 不收的写法改写成 JSON：注释、尾逗号、无引号键、
 * 单引号字符串。
 */
function relaxJson(src) {
    const out = []
    const state = { stack: [], comma: -1, expectKey: false }
    let i = 0

    while (i < src.length) {
        const ch = src[i]

        if (ch === '"' || ch === "'") {
            const end = skipString(src, i)
            out.push(ch === '"' ? src.slice(i, end) : jsonFromSingleQuoted(src.slice(i, end)))
            i = end
            state.comma = -1
            continue
        }

        if (ch === "/" && src[i + 1] === "/") {
            while (i < src.length && src[i] !== "\n")
                i++
            continue
        }

        if (ch === "/" && src[i + 1] === "*") {
            const end = src.indexOf("*/", i + 2)
            i = end === -1 ? src.length : end + 2
            continue
        }

        const name = state.expectKey ? IDENTIFIER.exec(src.slice(i))?.[0] : undefined
        if (name) {
            out.push(`"${name}"`)
            i += name.length
            state.expectKey = false
            state.comma = -1
            continue
        }

        out.push(ch)
        i++
        trackStructure(ch, state, out)
    }

    return out.join("")
}

/**
 * 读一个图表块的对象字面量。注释与赋值交给 relaxJson/stripAssignment 化掉，
 * 结果只有值。
 *
 * @throws SyntaxError 块里没有对象时抛出——调用方把错误报给作者。
 */
const parseJsonBlock = code => JSON.parse(stripAssignment(relaxJson(String(code ?? "").trim())))

module.exports = { parseJsonBlock, stripAssignment, relaxJson }
