import fs from 'fs'
import { dialog, type BrowserWindow } from 'electron'
import { t } from '../i18n'
import { openFileOrFolder } from '../menu/actions/file'
import { samplesFile } from '../samples'

/**
 * 帮助入口：在文览里打开 samples 学习路径的第一份文档。
 *
 * 为什么不再用独立帮助窗：旧的静态页由各仓 docs 同步成快照，四份规范散在
 * 三处、还会漂移。现在 `samples/` 是唯一源——用户端读到的是随包 copy 的
 * 只读副本，AI 端生成的 AGENTS.md 就是同一份总册，两边同源。
 *
 * 用 openFileOrFolder 而不是 shell.openPath：这样文档开在文览自己的 tab 里，
 * 用户可以切六视图、点 ▶ 跑代码，是"体验"不只是"阅读"。
 */
export const openHelpDocs = (win: BrowserWindow | null | undefined): void => {
  const readme = samplesFile('README.md')
  if (!fs.existsSync(readme)) {
    dialog.showErrorBox(
      t('menu.help.samplesGuide'),
      `示例文档缺失：${readme}\n\n请重新安装文览。`
    )
    return
  }
  if (win) openFileOrFolder(win, readme)
}
