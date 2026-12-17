/**
 * mdcode2run 引擎层配置的客户端镜像（B1）。
 *
 * 引擎目前没有导出 CONFIG_SCHEMA，宿主侧需要一份「哪些族 / 哪些键真的会被读」
 * 的权威表：设置面板据此生成表单、并对落盘原文做未知 / 废弃检查，避免
 * 「配错了」和「没配」长得一样。B3 由引擎导出 schema 后，本文件整体替换。
 *
 * 键表来源：mdcode2run `lib/languages/*.js` / `lib/runners/*.js` 里实际读取的
 * `config.<KEY>`。纯数据 + 纯函数，零 electron / 零 I/O，可直接单测。
 */

import type {
  Md2rConfigIssue,
  Md2rConfigSummary,
  Md2rEngineConfig
} from './types/mdcode2run'

/** 各族会被语言模块 / runner 消费的全部键。secrets 例外：任意占位符名都合法。 */
export const ENGINE_CONFIG_SCHEMA: Record<string, readonly string[]> = {
  java: ['JAVA_HOME', 'CLASS_PATH', 'LANGS', 'TIMEOUT', 'MAX_OUTPUT_CHARS'],
  maven: ['MAVEN_HOME', 'GROUPS'],
  hadoop: ['HADOOP_HOME'],
  python: ['PYTHON_PATH', 'LANGS', 'DPI', 'TIMEOUT', 'MAX_OUTPUT_CHARS'],
  shell: [
    'MODE', 'RUNTIME', 'HOST', 'PORT', 'USER', 'PASSWORD', 'LOCAL_SHELL', 'WSL_EXE',
    'WSL_DISTRO', 'STRIP_PROMPTS', 'SESSION', 'TIMEOUT', 'LOCAL_TIMEOUT',
    'CONNECT_TIMEOUT', 'MAX_OUTPUT_CHARS', 'SUDO_PASSWORD_FEED', 'LANGS',
    'REMOTE_ALLOW_PATHS', 'ALLOW_REMOTE_PATHS'
  ],
  powershell: ['EXE', 'TIMEOUT', 'STRIP_PROMPTS', 'SESSION', 'MAX_OUTPUT_CHARS', 'LANGS'],
  mysql: ['CLIENT', 'HOST', 'PORT', 'USER', 'PASSWORD', 'DATABASE', 'CHARSET', 'TIMEOUT', 'LANGS', 'MAX_OUTPUT_CHARS'],
  hive: [
    'SSH_HOST', 'SSH_USER', 'SSH_PORT', 'SSH_BIN', 'SSH_OPTIONS', 'CLIENT', 'HOST',
    'PORT', 'DATABASE', 'USER', 'PASSWORD', 'JDBC_URL', 'AUTH', 'TRANSPORT',
    'HTTP_PATH', 'PROTOCOL', 'TIMEOUT', 'SESSION', 'LANGS', 'MAX_OUTPUT_CHARS'
  ],
  // preset ${NAME} 的真值字典：键名由课程装订决定，不固定。
  secrets: []
}

/** 已移除的旧配置段：单 JDK / 单 Hadoop 模型后 mr 段整体不再被引擎读取。 */
export const DEPRECATED_FAMILIES: readonly string[] = ['mr']

/** 回显顺序（与面板分组一致，未被面板管理的族也列出来让用户看得见）。 */
export const CONFIG_FAMILY_ORDER: readonly string[] = [
  'java', 'maven', 'hadoop', 'python', 'shell', 'hive', 'mysql', 'powershell', 'secrets'
]

/**
 * 只描述落盘原文，不含自动探测打底——用户要看见的是「我写了什么、引擎认了什么」。
 * secrets 段不展开键名（可能含密码），只计键数。
 */
export const describeEngineConfig = (saved: Md2rEngineConfig): Md2rConfigSummary => {
  const families = Object.keys(saved ?? {})
  const loaded: { family: string; count: number }[] = []
  const issues: Md2rConfigIssue[] = []

  for (const family of CONFIG_FAMILY_ORDER) {
    const value = saved[family]
    if (value && typeof value === 'object') {
      loaded.push({ family, count: Object.keys(value).length })
      if (family !== 'secrets') {
        const known = ENGINE_CONFIG_SCHEMA[family] ?? []
        for (const key of Object.keys(value)) {
          if (!known.includes(key)) issues.push({ kind: 'unknownKey', family, key })
        }
      }
    }
  }

  for (const family of families) {
    if (CONFIG_FAMILY_ORDER.includes(family)) continue
    const count = saved[family] && typeof saved[family] === 'object'
      ? Object.keys(saved[family]).length
      : 0
    issues.push({
      kind: DEPRECATED_FAMILIES.includes(family) ? 'deprecatedFamily' : 'unknownFamily',
      family,
      count
    })
  }

  return { loaded, issues }
}

// ── 面板字段（B1：只暴露常用键；高级键留 B2 的 JSON 原文区）──────────────

export type ConfigFieldType = 'text' | 'password' | 'number' | 'select'

export interface ConfigField {
  key: string
  type?: ConfigFieldType
  options?: readonly string[]
  /** 复用现有 i18n 文案键（可选）：字段下方的小字说明。 */
  notesKey?: string
  placeholderKey?: string
}

export interface ConfigFieldGroup {
  family: string
  /** 同 section 的族渲染进同一个分组框（运行环境 = java + python）。 */
  section: string
  titleKey: string
  notesKey: string
  fields: readonly ConfigField[]
}

/** MODE 的实际取值见 mdcode2run/lib/runners/shell.js::resolveTarget。 */
export const SHELL_MODE_OPTIONS = ['auto', 'local', 'remote'] as const

export const PANEL_FIELD_GROUPS: readonly ConfigFieldGroup[] = [
  {
    family: 'java',
    section: 'runtime',
    titleKey: 'codeExec.runtime.title',
    notesKey: 'codeExec.notes',
    fields: [
      {
        key: 'JAVA_HOME',
        notesKey: 'codeExec.runtime.jdkHomeNotes',
        placeholderKey: 'codeExec.runtime.jdkHomePlaceholder'
      }
    ]
  },
  {
    family: 'maven',
    section: 'runtime',
    titleKey: 'codeExec.runtime.title',
    notesKey: 'codeExec.notes',
    fields: [
      {
        key: 'MAVEN_HOME',
        notesKey: 'codeExec.runtime.mavenHomeNotes',
        placeholderKey: 'codeExec.runtime.mavenHomePlaceholder'
      }
    ]
  },
  {
    family: 'hadoop',
    section: 'runtime',
    titleKey: 'codeExec.runtime.title',
    notesKey: 'codeExec.notes',
    fields: [
      {
        key: 'HADOOP_HOME',
        notesKey: 'codeExec.runtime.hadoopHomeNotes',
        placeholderKey: 'codeExec.runtime.hadoopHomePlaceholder'
      }
    ]
  },
  {
    family: 'python',
    section: 'runtime',
    titleKey: 'codeExec.runtime.title',
    notesKey: 'codeExec.notes',
    fields: [
      {
        key: 'PYTHON_PATH',
        notesKey: 'codeExec.runtime.pythonPathNotes',
        placeholderKey: 'codeExec.runtime.pythonPathPlaceholder'
      }
    ]
  },
  {
    family: 'shell',
    section: 'shell',
    titleKey: 'codeExec.groups.shell',
    notesKey: 'codeExec.groups.shellNotes',
    fields: [
      { key: 'MODE', type: 'select', options: SHELL_MODE_OPTIONS },
      { key: 'HOST' },
      { key: 'PORT', type: 'number' },
      { key: 'USER' },
      { key: 'PASSWORD', type: 'password' }
    ]
  },
  {
    family: 'hive',
    section: 'hive',
    titleKey: 'codeExec.groups.hive',
    notesKey: 'codeExec.groups.hiveNotes',
    fields: [
      { key: 'SSH_HOST' },
      { key: 'SSH_USER' },
      { key: 'SSH_BIN' },
      { key: 'CLIENT' },
      { key: 'HOST' },
      { key: 'PORT', type: 'number' },
      { key: 'DATABASE' },
      { key: 'USER' },
      { key: 'TIMEOUT', type: 'number' }
    ]
  },
  {
    family: 'mysql',
    section: 'mysql',
    titleKey: 'codeExec.groups.mysql',
    notesKey: 'codeExec.groups.mysqlNotes',
    fields: [
      { key: 'HOST' },
      { key: 'PORT', type: 'number' },
      { key: 'USER' },
      { key: 'PASSWORD', type: 'password' },
      { key: 'DATABASE' },
      { key: 'CLIENT' }
    ]
  }
]

/** 面板管理到的全部族（保存时只 diff 这些族，绝不抹掉 secrets / 外族手写键）。 */
export const PANEL_FAMILIES: readonly string[] = PANEL_FIELD_GROUPS.map((g) => g.family)
