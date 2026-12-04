import path from 'path'
import { app } from 'electron'

/**
 * samples 文档库的根目录。
 *
 * 打包版：electron-builder extraResources 把仓库根 `samples/` 原样拷进
 * `<resources>/samples/`（只读副本，不在 ~/.wenlan/——用户改得到的东西
 * 不能当 AI 的客观规范源）。dev / preview / e2e 下没有该副本，回落到
 * app 目录上两级的源码仓 `samples/`（app 目录是 packages/desktop）。
 *
 * 三处消费同一份：帮助菜单打开的示例文档、AI 生成的 AGENTS.md/CLAUDE.md、
 * 以及用户自己在文件树里点开的讲义。
 */
export const getSamplesDir = (): string => {
  const base = app.isPackaged ? process.resourcesPath : app.getAppPath()
  return app.isPackaged
    ? path.join(base, 'samples')
    : path.join(base, '..', '..', 'samples')
}

/** 仓库根 samples/ 下的某个文件，按运行环境解析到打包副本或源码。 */
export const samplesFile = (...segments: string[]): string =>
  path.join(getSamplesDir(), ...segments)
