/** Crossref check result shared by the settings pane and the main process. */
export interface CrossrefCheckInfo {
  /** Binary that would run, or null when none could be found. */
  command: string | null
  crossrefVersion: string | null
  builtWithPandoc: string | null
  /** Whether the crossref build matches the pandoc that would run. */
  matched: boolean
  pandocVersion: string | null
  /** Install guidance, only when the binary is missing or mismatched. */
  guide: string
}
