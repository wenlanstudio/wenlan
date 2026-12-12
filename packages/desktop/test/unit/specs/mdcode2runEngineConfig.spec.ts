import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  detectHadoopHome,
  detectMavenHome,
  engineConfigPath,
  loadEngineProfile,
  mrJdkHome,
  mrMavenHome,
  reloadEngineConfigs,
  resolveEngineConfig,
  saveEngineProfile
} from '../../../src/main/mdcode2run/registry'

/**
 * 引擎层配置文件（~/.wenlan/mdcode2run.json 或 MD2R_CONFIG_FILE）——
 * Hive 的 SSH_HOST / CLIENT 这类机器参数只能从这里进引擎，讲义 front-matter 无权指定。
 * 钉死：路径解析、坏文件不阻断启动、文件配置与 Python 自动探测按族合并。
 */

let dir: string

const writeConfig = (content: string): string => {
  const file = path.join(dir, 'mdcode2run.json')
  fs.writeFileSync(file, content, 'utf8')
  return file
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'md2r-config-spec-'))
})

afterEach(() => {
  vi.unstubAllEnvs()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('mdcode2run 引擎配置文件', () => {
  it('默认路径是用户目录下的 .wenlan/mdcode2run.json', () => {
    vi.stubEnv('MD2R_CONFIG_FILE', '')
    expect(engineConfigPath()).toBe(path.join(os.homedir(), '.wenlan', 'mdcode2run.json'))
  })

  it('MD2R_CONFIG_FILE 可覆盖路径', () => {
    vi.stubEnv('MD2R_CONFIG_FILE', path.join(dir, 'custom.json'))
    expect(engineConfigPath()).toBe(path.join(dir, 'custom.json'))
  })

  it('读取 hive SSH 配置，原样交给引擎层', () => {
    const file = writeConfig(
      JSON.stringify({
        hive: {
          SSH_HOST: 'node0',
          SSH_USER: 'zhangsan',
          CLIENT: '/opt/bigdata/hive/default/bin/beeline',
          DATABASE: 'zjsm',
          TIMEOUT: 60000
        }
      })
    )
    vi.stubEnv('MD2R_CONFIG_FILE', file)
    expect(loadEngineProfile().hive).toMatchObject({
      SSH_HOST: 'node0',
      CLIENT: '/opt/bigdata/hive/default/bin/beeline',
      DATABASE: 'zjsm'
    })
    expect(resolveEngineConfig().hive.SSH_HOST).toBe('node0')
  })

  it('文件不存在时返回空配置，不抛错', () => {
    vi.stubEnv('MD2R_CONFIG_FILE', path.join(dir, 'missing.json'))
    expect(loadEngineProfile()).toEqual({})
  })

  it('坏 JSON / 非对象只告警并返回空配置', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubEnv('MD2R_CONFIG_FILE', writeConfig('{ not json'))
    expect(loadEngineProfile()).toEqual({})
    vi.stubEnv('MD2R_CONFIG_FILE', writeConfig('[1,2,3]'))
    expect(loadEngineProfile()).toEqual({})
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('同族配置按键合并，文件覆盖探测值但不丢其它键', () => {
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ python: { TIMEOUT: 9000 }, hive: { SSH_HOST: 'node0' } }))
    )
    const merged = resolveEngineConfig()
    expect(merged.python.TIMEOUT).toBe(9000)
    expect(merged.hive.SSH_HOST).toBe('node0')
    // Python 解释器由 detectPython 自动探测；有结果时不应被文件配置抹掉
    if (merged.python.PYTHON_PATH) expect(typeof merged.python.PYTHON_PATH).toBe('string')
  })

  // mr 执行器（runDocument）的 JDK 与 java 块共用 java.JAVA_HOME 一处；
  // Hadoop 走系统 HADOOP_HOME、winutils 并入 Hadoop bin，均不再从配置读。
  it('mr JDK 复用 java.JAVA_HOME，空串/非字符串按缺省', () => {
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ java: { JAVA_HOME: 'D:/jdk17' }, mr: { hadoopHome: 'D:/ignored' } }))
    )
    expect(mrJdkHome()).toBe('D:/jdk17')
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ java: { JAVA_HOME: '   ' } }))
    )
    expect(mrJdkHome()).toBeUndefined()
    vi.stubEnv('MD2R_CONFIG_FILE', writeConfig(JSON.stringify({ hive: {} })))
    expect(mrJdkHome()).toBeUndefined()
  })

  it('mr Maven 路径从 maven.MAVEN_HOME 读，空串/非字符串按缺省回落引擎', () => {
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ maven: { MAVEN_HOME: 'D:/apache-maven-3.9.9' } }))
    )
    expect(mrMavenHome()).toBe('D:/apache-maven-3.9.9')
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ maven: { MAVEN_HOME: '   ' } }))
    )
    expect(mrMavenHome()).toBeUndefined()
    vi.stubEnv('MD2R_CONFIG_FILE', writeConfig(JSON.stringify({ java: {} })))
    expect(mrMavenHome()).toBeUndefined()
  })

  // B1：面板清空输入框 / 黄条「删除该段」靠 null 删除语义，旧版 merge 做不到。
  it('null 删单键与整族，面板不认识的外族原样保留', () => {
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(
        JSON.stringify({
          hive: { HOST: 'node0', PASSWORD: '123456' },
          mr: { jdkHome: 'D:/old' },
          secrets: { CLUSTER_HOST: 'node0' }
        })
      )
    )
    expect(saveEngineProfile({ hive: { PASSWORD: null }, mr: null }).ok).toBe(true)
    const after = loadEngineProfile()
    expect(after.hive).toEqual({ HOST: 'node0' })
    expect(after.mr).toBeUndefined()
    expect(after.secrets).toEqual({ CLUSTER_HOST: 'node0' })
  })

  it('删掉一族最后一个键时整族移除，不留空壳', () => {
    vi.stubEnv(
      'MD2R_CONFIG_FILE',
      writeConfig(JSON.stringify({ mysql: { PASSWORD: '123456' } }))
    )
    expect(saveEngineProfile({ mysql: { PASSWORD: null } }).ok).toBe(true)
    expect(loadEngineProfile().mysql).toBeUndefined()
  })

  it('数值键写回仍是 number，非数值输入退回字符串', () => {
    vi.stubEnv('MD2R_CONFIG_FILE', writeConfig(JSON.stringify({ mysql: {} })))
    expect(saveEngineProfile({ mysql: { PORT: 3307 } }).ok).toBe(true)
    expect(loadEngineProfile().mysql.PORT).toBe(3307)
  })

  it('导出重建入口供保存后调用（此处不实际 dispose，避免干扰其它用例的引擎实例）', () => {
    expect(typeof reloadEngineConfigs).toBe('function')
  })

  describe('设置页可回填的机器路径探测', () => {
    const mvnScript = process.platform === 'win32' ? 'mvn.cmd' : 'mvn'

    const makeMavenHome = (name: string): string => {
      const home = path.join(dir, name)
      fs.mkdirSync(path.join(home, 'bin'), { recursive: true })
      fs.writeFileSync(path.join(home, 'bin', mvnScript), '')
      return home
    }

    it('MAVEN_HOME：显式候选有效时回填根目录，bin 目录则回填其父目录', () => {
      const home = makeMavenHome('maven-home')
      vi.stubEnv('MDX_MAVEN_HOME', home)
      vi.stubEnv('MAVEN_HOME', '')
      expect(detectMavenHome()).toBe(home)

      vi.stubEnv('MDX_MAVEN_HOME', path.join(home, 'bin'))
      expect(detectMavenHome()).toBe(home)
    })

    it('MAVEN_HOME：没配环境变量时从 PATH 找 mvn，显式坏路径按引擎语义直接失败', () => {
      const home = makeMavenHome('maven-path')
      const bin = path.join(home, 'bin')
      vi.stubEnv('MDX_MAVEN_HOME', '')
      vi.stubEnv('MAVEN_HOME', '')
      vi.stubEnv('PATH', bin)
      expect(detectMavenHome()).toBe(home)

      vi.stubEnv('MDX_MAVEN_HOME', path.join(dir, 'not-maven'))
      expect(detectMavenHome()).toBe('')
    })

    it('HADOOP_HOME：只认完整发行版，坏候选继续找下一个', () => {
      const hadoop = path.join(dir, 'hadoop')
      fs.mkdirSync(path.join(hadoop, 'share', 'hadoop', 'common'), { recursive: true })
      vi.stubEnv('MDX_HADOOP_HOME', path.join(dir, 'not-hadoop'))
      vi.stubEnv('HADOOP_HOME', hadoop)
      expect(detectHadoopHome()).toBe(hadoop)

      vi.stubEnv('HADOOP_HOME', '')
      expect(detectHadoopHome()).toBe('')
    })
  })
})
