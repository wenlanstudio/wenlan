/**
 * job 原型（DESIGN.md §5）：异步长任务——启动即返回，日志持续外发，可终止。
 *
 * 与 exec（跑到完）的本质区别：作业的常态是"不退出"（flume agent、kafka consumer、
 * Spark streaming）或"退出得很慢"（模型训练）。所以这里没有超时、不积累输出
 * （日志只转发给 onChunk，渲染层自己限流——跑了八小时的作业不该占八小时的内存），
 * 退出信息经 done 交给调用方。
 *
 * 本机（startJob）：`bash -c`，复用 shell runner 的 localShellSpec。Windows 终止：
 * child.kill() 只杀 bash 包装进程，sleep 之类的子孙进程会继续持有 stdio 管道，
 * close 迟迟不来（"假终止"）——所以走 `taskkill /T /F` 按 PID 杀整棵树。
 *
 * 远端（startRemoteJob，```bash job 块带 `[user@host …]$` 提示符或 MODE=remote）：
 * 每作业一条专用 ssh2 连接（不进会话——会话空闲回收会孤儿化长作业），conn.exec 一条
 * 编排命令，`setsid bash -lc` 让作业 bash 成为新会话组长（pgid == pid）且带登录 PATH，
 * 脚本 base64
 * 单行内联（免疫引号/换行）。首行 `__MDXJOB__<token> <pid>` 自报进程组，末行
 * `__MDXEXIT__<token><code>` 自报权威退出码（兜 setsid 分叉边角），通道 close 再兜底。
 *
 * 终止是真杀树，不是断连接（断连接=假终止，那是 v1 拒绝远端作业的原因）：对 pgid
 * 开第二条 exec `kill -TERM -- -<pgid>`（子孙同组一起收），5s 未结算升级 `kill -KILL`
 * （升级前 `ps -o pgid= -p` 核实该 pid 仍是组长，防 pid 复用误杀）；pid 未捕获的竞态
 * 窗口用 `pkill -TERM -f <token>` 兜底（外层 bash -c 与内层 bash 的命令行都含 token）；
 * stop 后 10s 仍无终局就强制按 killed:true 结算，UI 不挂死。连接意外断开时作业已
 * setsid 脱离会话、可能仍在远端跑——真实服务器的常态，done 以 killed:false + error
 * 如实回报。远端需 util-linux setsid（CentOS / Ubuntu 自带）。
 */
const { spawn } = require("child_process")
const crypto = require("crypto")
const { localShellSpec, sudoFeed } = require("./shell")
const { connectRemote, loadSsh2 } = require("./ssh-conn")

let nextId = 1

const DEFAULT_CONNECT_TIMEOUT = 15000
/** stop() 的 TERM → KILL 升级间隔。 */
const KILL_ESCALATE_MS = 5000
/** stop() 后远端迟迟不回终局的最长等待，到点强制按 killed 结算。 */
const STOP_FORCE_SETTLE_MS = 10000

/**
 * 启动一个作业。
 * @param {{ script: string, config?: object, cwd?: string, onLog?: (c:{stream:"stdout"|"stderr", text:string}) => void }} args
 * @returns {{ ok: true, kind: "job", text: string, job: { id, stop, done }}}
 *   done: Promise<{ code, signal, killed, durationMs }> —— 进程退出时兑现；
 *   stop(): 终止作业（done 以 killed:true 兑现）。
 * @throws 本机找不到 bash 时
 */
const startJob = ({ script, config = {}, cwd, onLog }) => {
  const spec = localShellSpec(config)
  if (spec.error) throw new Error(spec.error)
  const startedAt = Date.now()
  const id = nextId++
  const child = spawn(spec.exe, spec.argv(script), { cwd: cwd || process.cwd(), windowsHide: true })
  child.stdout.setEncoding("utf8")
  child.stderr.setEncoding("utf8")
  child.stdout.on("data", chunk => onLog?.({ stream: "stdout", text: chunk }))
  child.stderr.on("data", chunk => onLog?.({ stream: "stderr", text: chunk }))
  let killed = false
  let settled = false
  let doneResolve
  const done = new Promise(resolve => { doneResolve = resolve })
  child.on("error", err => {
    if (settled) return
    settled = true
    doneResolve({ code: -1, signal: null, killed, durationMs: Date.now() - startedAt, error: String(err?.message ?? err) })
  })
  child.on("close", (code, signal) => {
    if (settled) return
    settled = true
    doneResolve({ code: code ?? (signal ? -1 : 0), signal, killed, durationMs: Date.now() - startedAt })
  })
  return {
    ok: true,
    kind: "job",
    text: `作业 #${id} 已启动（${spec.label}）`,
    job: {
      id,
      pid: child.pid,
      /** 终止作业；done 以 killed:true 兑现。重复调用无害。 */
      stop() {
        killed = true
        if (process.platform === "win32" && child.pid) {
          // 杀整棵树（见头注释）；作业已退出时 taskkill 报错无害
          try { spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { windowsHide: true }) } catch { /* gone */ }
        } else {
          try { child.kill() } catch { /* gone */ }
        }
      },
      done,
    },
  }
}

/**
 * 远端作业的编排命令与哨兵识别（导出供测试纯函数段）。
 * sudo: { password, user } | null —— 非 null 时先做 sudoFeed 改写（远端非 root 无 tty）。
 */
const remoteJobProtocol = (script, token, { sudo = null } = {}) => {
  const body = sudo ? sudoFeed(script, sudo.password, sudo.user) : script
  const b64 = Buffer.from(String(body ?? ""), "utf8").toString("base64")
  const inner = `echo "__MDXJOB__${token} $$"; eval "$(printf %s ${b64} | base64 -d)"; printf "__MDXEXIT__${token}%s\\n" "$?"`
  // -l（登录 shell）必须有：conn.exec 的 PATH 只有 /usr/local/bin:/usr/bin:/bin，
  // 教学虚机的 zkCli.sh / flume-ng / spark-submit 全在 /etc/profile.d 配的 PATH 里，
  // 非登录 bash 直接 command not found（2026-12-09 node1 实测：zkCli.sh 找不到还
  // 连带 SIGPIPE 让作业报 exit=141）。登录 shell 会 source profile，与环境一致；
  // profile 打印的横幅噪音只是原样进日志，不影响哨兵识别（token 随机，撞不上）。
  return {
    cmd: `setsid bash -lc '${inner}'`,
    jobRe: new RegExp(`^__MDXJOB__${token} (\\d+)\\s*$`),
    exitRe: new RegExp(`^__MDXEXIT__${token}(-?\\d+)\\s*$`),
  }
}

/**
 * 启动一个远端作业（异步——返回前先建连；与 startJob 同形返回，宿主零改动）。
 * @param {{ script: string, target: { user, host, port, password }, config?: object,
 *           onLog?: (c:{stream:"stdout"|"stderr", text:string}) => void }} args
 * @returns Promise<同 startJob>；建连/通道失败 resolve 为执行失败而不 throw——冒泡出去
 *   会被宿主当成意外主进程错误（与 languages/shell.js 一次性路径同一口径）。
 */
const startRemoteJob = async ({ script, target, config = {}, onLog }) => {
  const startedAt = Date.now()
  const id = nextId++
  const where = `远端 ${target.user}@${target.host}`
  const ssh2 = loadSsh2()
  if (!ssh2) {
    return { ok: false, kind: "none", stdout: "", text: "", error: "SSH 库未安装：请在 mdcode2run 目录下执行 `npm install ssh2`" }
  }
  const connectTimeout = Number(config.CONNECT_TIMEOUT ?? DEFAULT_CONNECT_TIMEOUT) || DEFAULT_CONNECT_TIMEOUT
  let conn
  try {
    conn = await connectRemote(ssh2, target, connectTimeout)
  } catch (error) {
    return { ok: false, kind: "none", stdout: "", text: "", error: `${where} · 连接失败：${error?.message ?? error}` }
  }

  // 编排命令由我们独占拼接：脚本 b64 只含 [A-Za-z0-9+/=]，单引号包裹安全；token 是随机
  // hex（crypto.randomBytes(8)，会话协议同款），用户脚本撞不出来。sudo 改写在远端仍然
  // 必要（非 root 登录没有 tty，一次性 runner 同款）。
  const token = crypto.randomBytes(8).toString("hex")
  const { cmd, jobRe, exitRe } = remoteJobProtocol(script, token, {
    sudo: (config.SUDO_PASSWORD_FEED ?? true) ? { password: target.password, user: target.user } : null,
  })

  let killed = false
  let settled = false
  let pgid = 0
  let exitCode = null
  let escalateTimer = null
  let forceTimer = null
  let doneResolve
  const done = new Promise(resolve => { doneResolve = resolve })

  const settle = (outcome = {}) => {
    if (settled) return
    settled = true
    clearTimeout(escalateTimer)
    clearTimeout(forceTimer)
    try { conn.end() } catch { /* gone */ }
    const result = { code: outcome.code ?? -1, signal: outcome.signal ?? null, killed, durationMs: Date.now() - startedAt }
    if (outcome.error) result.error = outcome.error
    doneResolve(result)
  }

  // 连接在我们结算之前断开：作业已 setsid 脱离会话，可能仍在远端运行，如实告知
  conn.on("close", () => {
    if (settled) return
    settle({ error: killed
      ? "终止指令已发出但连接断开、远端未回终局——进程组应已终止（可在远端 ps 核实）"
      : "SSH 连接断开：远端作业已 setsid 脱离会话，可能仍在运行（可用 ps -ef | grep 核实）",
    })
  })
  conn.on("error", err => {
    if (settled) return
    settle({ error: `SSH 连接错误：${err?.message ?? err}` })
  })

  let stream
  try {
    stream = await new Promise((resolve, reject) => {
      conn.exec(cmd, { pty: false }, (err, s) => (err ? reject(err) : resolve(s)))
    })
  } catch (error) {
    try { conn.end() } catch { /* gone */ }
    return { ok: false, kind: "none", stdout: "", text: "", error: `${where} · 无法启动远端作业：${error?.message ?? error}` }
  }

  // 行缓冲：哨兵行被协议消费（不外发），其余行原样走 onLog（exec 无 pty，无回显噪音）
  stream.setEncoding("utf8")
  let lineBuf = ""
  stream.on("data", chunk => {
    lineBuf += chunk
    let idx
    while ((idx = lineBuf.indexOf("\n")) >= 0) {
      const line = lineBuf.slice(0, idx).replace(/\r$/, "")
      lineBuf = lineBuf.slice(idx + 1)
      const jm = jobRe.exec(line)
      if (jm) {
        pgid = Number(jm[1])
        handle.pid = pgid
        continue
      }
      const xm = exitRe.exec(line)
      if (xm) {
        exitCode = Number(xm[1])
        continue
      }
      onLog?.({ stream: "stdout", text: line + "\n" })
    }
  })
  stream.stderr.setEncoding("utf8")
  stream.stderr.on("data", chunk => onLog?.({ stream: "stderr", text: chunk }))
  stream.on("close", (code, signal) => {
    if (lineBuf) { onLog?.({ stream: "stdout", text: lineBuf }); lineBuf = "" }
    if (exitCode === null) exitCode = code ?? (signal ? -1 : 0)
    settle({ code: exitCode })
  })

  // 第二条通道只做控制指令（kill / pkill / ps），顺带把 stdout 带回来（升级前核实组长用）
  const execOnce = (cmd2, timeoutMs = 5000) => new Promise((resolve, reject) => {
    conn.exec(cmd2, { pty: false }, (err, s) => {
      if (err) return reject(err)
      let out = ""
      s.setEncoding("utf8")
      s.on("data", c => { out += c })
      const timer = setTimeout(() => {
        try { s.close() } catch { /* stuck */ }
        reject(new Error("远端指令超时"))
      }, timeoutMs)
      s.on("close", () => { clearTimeout(timer); resolve(out) })
      s.on("error", e => { clearTimeout(timer); reject(e) })
    })
  })

  const killGroup = async sig => {
    const killCmd = pgid
      ? `kill -${sig} -- -${pgid} 2>/dev/null`
      : `pkill -${sig} -f '${token}' 2>/dev/null`
    try { await execOnce(killCmd) } catch { /* 连接已死/超时——强制结算兜底 */ }
  }

  const handle = {
    id,
    pid: undefined,   // __MDXJOB__ 哨兵到达后回填（宿主不用 pid，仅供诊断）
    /** 终止作业：真杀远端进程树（TERM → 5s → KILL）；done 以 killed:true 兑现。重复调用无害。 */
    stop() {
      if (killed) return
      killed = true
      killGroup("TERM")
      escalateTimer = setTimeout(() => {
        if (settled || !pgid) return
        ;(async () => {
          try {
            const out = (await execOnce(`ps -o pgid= -p ${pgid} 2>/dev/null`, 3000)).trim()
            if (!settled && out === String(pgid)) await execOnce(`kill -KILL -- -${pgid} 2>/dev/null`, 3000)
          } catch { /* 连接已死 */ }
        })()
      }, KILL_ESCALATE_MS)
      forceTimer = setTimeout(() => settle({ code: -1 }), STOP_FORCE_SETTLE_MS)
    },
    done,
  }

  return {
    ok: true,
    kind: "job",
    text: `作业 #${id} 已启动（${where}）`,
    job: handle,
  }
}

module.exports = { startJob, startRemoteJob, remoteJobProtocol }
