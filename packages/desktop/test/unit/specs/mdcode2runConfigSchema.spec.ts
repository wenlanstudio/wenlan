import { describe, expect, it } from 'vitest'

import {
  CONFIG_FAMILY_ORDER,
  ENGINE_CONFIG_SCHEMA,
  describeEngineConfig
} from '../../../src/shared/mdcode2runConfig'

/**
 * B1 配置回显：面板要让用户一眼看出「写了什么、引擎认了什么」。
 * 钉死：未知族 / 未知键 / 废弃段都会被点名，secrets 不报未知键。
 */

describe('mdcode2run 配置摘要', () => {
  it('已加载族按键数回显，顺序与面板一致', () => {
    const summary = describeEngineConfig({
      mysql: { HOST: '127.0.0.1', PORT: 3306, USER: 'root' },
      java: { JAVA_HOME: 'D:/jdk17' },
      shell: { MODE: 'remote' }
    })
    expect(summary.loaded.map((item) => item.family)).toEqual([
      'java', 'shell', 'mysql'
    ])
    expect(summary.loaded.find((item) => item.family === 'mysql')?.count).toBe(3)
    expect(summary.loaded.every((item) => CONFIG_FAMILY_ORDER.includes(item.family))).toBe(true)
    expect(summary.issues).toEqual([])
  })

  it('mr 整段标废弃，未知族与未知键分别点名', () => {
    const summary = describeEngineConfig({
      hive: { HOST: 'node0', BOGUS: 'x' },
      mr: { jdkHome: 'D:/jdk8', hadoopHome: 'D:/hadoop' },
      custom: { A: 1 }
    })
    expect(summary.issues).toEqual([
      { kind: 'unknownKey', family: 'hive', key: 'BOGUS' },
      { kind: 'deprecatedFamily', family: 'mr', count: 2 },
      { kind: 'unknownFamily', family: 'custom', count: 1 }
    ])
  })

  it('maven.GROUPS 整段被认，组内自定义组名不算未知键', () => {
    const summary = describeEngineConfig({
      maven: { MAVEN_HOME: 'D:/maven', GROUPS: { hive: 'org.apache.hive:hive-jdbc:3.1.3' } }
    })
    expect(summary.loaded.find((item) => item.family === 'maven')?.count).toBe(2)
    expect(summary.issues).toEqual([])
    expect(ENGINE_CONFIG_SCHEMA.maven).toContain('GROUPS')
  })

  it('secrets 任意占位符名都不算未知键', () => {
    const summary = describeEngineConfig({
      secrets: { CLUSTER_HOST: 'node0', ANY_NEW_NAME: 'x' }
    })
    expect(summary.loaded).toEqual([{ family: 'secrets', count: 2 }])
    expect(summary.issues).toEqual([])
  })

  it('空配置没有回显也没有告警', () => {
    expect(describeEngineConfig({})).toEqual({ loaded: [], issues: [] })
  })

  it('键表覆盖引擎会读的关键参数，面板字段全在键表里', () => {
    expect(ENGINE_CONFIG_SCHEMA.hive).toContain('SSH_BIN')
    expect(ENGINE_CONFIG_SCHEMA.maven).toContain('MAVEN_HOME')
    expect(ENGINE_CONFIG_SCHEMA.shell).toContain('MODE')
    expect(ENGINE_CONFIG_SCHEMA.mysql).toContain('CLIENT')
    expect(ENGINE_CONFIG_SCHEMA.shell).not.toContain('SSH_BIN')
  })
})
