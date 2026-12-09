"use strict"
/**
 * 远端 job（runners/job.js startRemoteJob）验收。
 * 纯函数段零网络：remoteJobProtocol 的编排命令形状与哨兵识别。
 * 真机段门控 MDX_SSH_HOST（user@host 形式，需本机免密，shell-session.test.js 同款；
 * MDX_SSH_PASSWORD 可选，提供则作为免密失败后的密码回退）。
 * `node job-remote.test.js`
 */
const assert = require("assert")
const { startRemoteJob, remoteJobProtocol } = require("../lib/runners/job")

const failures = []
const pending = []
const test = (name, fn) => pending.push(
  Promise.resolve().then(fn)
    .then(() => console.log(`  ✓ ${name}`))
    .catch(e => { failures.push(name); console.error(`  ✗ ${name}\n    ${e?.message ?? e}`) })
)

const TOKEN = "aaaaaaaaaaaaaaaa"
/** 从编排命令里抠出 b64 脚本体并解码。 */
const decodedBody = cmd => {
  const b64 = /printf %s ([A-Za-z0-9+/=]+)/.exec(cmd)[1]
  return Buffer.from(b64, "base64").toString("utf8")
}

const main = async () => {
  // ── 纯函数段（零网络）──

  test("编排命令：setsid + b64 内联 + 自报 pid/退出码哨兵", () => {
    const { cmd, jobRe, exitRe } = remoteJobProtocol("echo hi\nsleep 5", TOKEN, {})
    assert.ok(cmd.startsWith("setsid bash -lc '"), `应以 setsid 登录 shell 包裹：${cmd}`)
    assert.ok(cmd.includes(`echo "__MDXJOB__${TOKEN} $$"`), `应自报 pid：${cmd}`)
    assert.ok(cmd.includes(`printf "__MDXEXIT__${TOKEN}%s\\n" "$?"`), `应自报退出码：${cmd}`)
    assert.ok(!cmd.includes("echo hi"), `脚本体应只以 b64 内联（免疫引号/换行）：${cmd}`)
    assert.ok(jobRe.test(`__MDXJOB__${TOKEN} 4321`), "pid 哨兵应被识别")
    assert.ok(!jobRe.test("__MDXJOB__0123456789abcdef 4321"), "token 不匹配不消费")
    assert.ok(exitRe.test(`__MDXEXIT__${TOKEN}7`), "退出码哨兵应被识别")
    assert.strictEqual(exitRe.exec(`__MDXEXIT__${TOKEN}143`)[1], "143", "退出码应为 token 后的整数")
    assert.ok(!exitRe.test(`__MDXEXIT__${TOKEN}`), "缺退出码不消费")
  })

  test("哨兵不吞用户输出：行中或 token 不同的同形行当普通输出", () => {
    const { jobRe, exitRe } = remoteJobProtocol("x", TOKEN, {})
    assert.ok(!jobRe.test(`hello __MDXJOB__${TOKEN} 1`), "行中出现的哨兵不消费（放行为输出）")
    assert.ok(!jobRe.test(`__MDXJOB__bbbbbbbbbbbbbbbb 1`))
    assert.ok(!exitRe.test(`__MDXEXIT__bbbbbbbbbbbbbbbb0`))
  })

  test("sudo 改写进 b64（远端非 root 无 tty 的必要变通）", () => {
    const { cmd } = remoteJobProtocol("sudo systemctl status foo", TOKEN, {
      sudo: { password: "pw123", user: "zhangsan" },
    })
    assert.ok(
      decodedBody(cmd).includes("printf '%s\\n' 'pw123' | sudo -S -p '' systemctl status foo"),
      decodedBody(cmd),
    )
  })

  test("sudo 关闭时脚本原样内联", () => {
    const { cmd } = remoteJobProtocol("sudo reboot", TOKEN, {})
    assert.strictEqual(decodedBody(cmd), "sudo reboot")
  })

  // ── 真机段（MDX_SSH_HOST=user@host，需免密或 MDX_SSH_PASSWORD）──

  const sshTarget = process.env.MDX_SSH_HOST
  if (sshTarget) {
    const [user, host] = sshTarget.split("@")
    const mkTarget = () => ({ user, host, port: 22, password: process.env.MDX_SSH_PASSWORD ?? "" })
    const settleMs = ms => new Promise(res => setTimeout(res, ms))

    test(`远端 job：自然退出，日志流可见、哨兵不外发、退出码 0（${sshTarget}）`, async () => {
      const logs = []
      const r = await startRemoteJob({
        script: "echo job-remote-started; sleep 1; echo job-remote-done",
        target: mkTarget(),
        onLog: c => logs.push(c.text),
      })
      assert.strictEqual(r.ok, true, r.error)
      assert.match(r.text, /已启动（远端 /, `where 应标明远端：${r.text}`)
      const outcome = await r.job.done
      const all = logs.join("")
      assert.ok(all.includes("job-remote-started"), `日志应含首行：${JSON.stringify(all)}`)
      assert.ok(all.includes("job-remote-done"), `日志应含末行：${JSON.stringify(all)}`)
      assert.ok(!/__MDXJOB__|__MDXEXIT__/.test(all), `协议哨兵不应外发：${JSON.stringify(all)}`)
      assert.strictEqual(outcome.code, 0, `自然退出码应为 0：${JSON.stringify(outcome)}`)
      assert.strictEqual(outcome.killed, false, JSON.stringify(outcome))
    })

    test("远端 job：stop 真杀树——远早于 sleep 结束、无残留进程、无后续输出", async () => {
      const logs = []
      const r = await startRemoteJob({
        script: "echo killing-target; sleep 30; echo never-reached",
        target: mkTarget(),
        onLog: c => logs.push(c.text),
      })
      assert.strictEqual(r.ok, true, r.error)
      for (let i = 0; i < 50 && !r.job.pid; i++) await settleMs(100)   // 等 pid 哨兵回填
      assert.ok(r.job.pid, `应捕获远端 pid（pgid）`)
      r.job.stop()
      const outcome = await r.job.done
      assert.strictEqual(outcome.killed, true, JSON.stringify(outcome))
      assert.ok(outcome.durationMs < 25000, `应远早于 sleep 30 结束：${outcome.durationMs}ms`)
      assert.ok(!logs.join("").includes("never-reached"), "杀掉后不应再有输出")
      // 真终止核实：远端不应再有该 pid（组杀到位、无孤儿）——借第二条远端 job 查
      const check = []
      const r2 = await startRemoteJob({
        script: `sleep 0.3; if ps -p ${r.job.pid} > /dev/null 2>&1; then echo STILL-ALIVE; else echo GONE; fi`,
        target: mkTarget(),
        onLog: c => check.push(c.text),
      })
      await r2.job.done
      assert.ok(check.join("").includes("GONE"), `远端进程应已死：${check.join("")}`)
    })

    test("远端 job：重复 stop 无害", async () => {
      const r = await startRemoteJob({ script: "sleep 30", target: mkTarget() })
      r.job.stop()
      r.job.stop()
      const outcome = await r.job.done
      assert.strictEqual(outcome.killed, true, JSON.stringify(outcome))
    })

    test("远端 job：坏主机 resolve 为执行失败而非 throw", async () => {
      const r = await startRemoteJob({
        script: "echo x",
        target: { user: "nobody", host: "mdx-no-such-host.invalid", port: 22, password: "" },
      })
      assert.strictEqual(r.ok, false)
      assert.match(r.error, /连接失败/, r.error)
    })
  } else {
    console.log("  ⊘ 远端 job 真机段跳过（设 MDX_SSH_HOST=user@host 后再跑）")
  }
}

main()
Promise.all(pending).then(() => {
  if (failures.length) {
    console.error(`\n${failures.length} 项失败`)
    process.exit(1)
  }
  console.log("\n全部通过")
})
