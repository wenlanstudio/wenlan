import type { CrossrefCheckInfo } from '@shared/types/crossref'

export interface CrossrefStatus {
  /** i18n key；空串表示还没探测，状态行不渲染。 */
  note: string
  /** t(note, { version, builtWith, pandoc }) 的参数。 */
  params: Record<string, string>
}

/**
 * 把一次性探测结果映射成状态行的 i18n key + 参数。纯函数，便于单测；
 * 组件只负责把 note 交给 t()，不自己拼版本判断。
 */
export const crossrefStatus = (check: CrossrefCheckInfo | null): CrossrefStatus => {
  if (!check) return { note: '', params: {} }
  if (!check.command) {
    return { note: 'preferences.general.crossref.notFound', params: {} }
  }
  if (!check.matched) {
    return {
      note: 'preferences.general.crossref.mismatch',
      params: {
        version: check.crossrefVersion ?? '?',
        builtWith: check.builtWithPandoc ?? '?',
        pandoc: check.pandocVersion ?? '?'
      }
    }
  }
  return {
    note: 'preferences.general.crossref.found',
    params: {
      version: check.crossrefVersion ?? '?',
      pandoc: check.pandocVersion ?? '?'
    }
  }
}
