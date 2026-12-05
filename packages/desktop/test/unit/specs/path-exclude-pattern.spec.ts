import { describe, it, expect } from 'vitest'
import {
  checkPathExcludePattern,
  isDriveRoot,
  withRequiredTreeExcludes
} from 'common/filesystem/paths'

// The sidebar watcher calls this from chokidar's `ignored` predicate. A throw
// there aborts the initial traversal and leaves the project tree empty
// (GH#5159), so "does not throw" is as much a requirement as the match result.
describe('checkPathExcludePattern', () => {
  it('excludes nothing when no pattern is configured', () => {
    expect(checkPathExcludePattern('/home/user/notes/README.md', [])).toBe(false)
  })

  it('keeps paths that no pattern matches', () => {
    expect(checkPathExcludePattern('/home/user/notes/README.md', ['*.tmp', 'drafts'])).toBe(false)
  })

  it('excludes paths a pattern matches', () => {
    expect(checkPathExcludePattern('/home/user/notes/scratch.tmp', ['*.tmp'])).toBe(true)
  })

  it('matches a slashless pattern against the basename', () => {
    expect(checkPathExcludePattern('/home/user/notes/drafts', ['drafts'])).toBe(true)
  })

  it('matches patterns that span directories', () => {
    expect(checkPathExcludePattern('/home/user/notes/drafts/post.md', ['**/drafts/**'])).toBe(true)
  })

  // chokidar reports directory nodes without a trailing separator, so the
  // default `**/.git/**` alone left an empty `.git` folder in the sidebar.
  it('also matches the directory node when a pattern ends in /**', () => {
    for (const dir of ['.git', '.idea', '.wenlan', 'node_modules']) {
      const pattern = `**/${dir}/**`
      expect(checkPathExcludePattern(`D:/proj/${dir}`, [pattern]), pattern).toBe(true)
      expect(checkPathExcludePattern(`D:/proj/${dir}/child`, [pattern]), pattern).toBe(true)
    }
  })

  it('keeps ordinary directories and markdown files visible', () => {
    const patterns = ['**/.git/**', '**/.wenlan/**', '**/.idea/**']
    expect(checkPathExcludePattern('D:/proj/doc/a.md', patterns)).toBe(false)
    expect(checkPathExcludePattern('D:/proj/.github/workflows/ci.yml', patterns)).toBe(false)
  })

  it('ignores an empty pathname', () => {
    expect(checkPathExcludePattern('', ['*.tmp'])).toBe(false)
  })
})

describe('withRequiredTreeExcludes', () => {
  it('appends missing required patterns without dropping user entries', () => {
    const stored = ['**/node_modules/**', '**/my-notes/**']
    const merged = withRequiredTreeExcludes(stored)
    expect(merged).toEqual([...stored, '**/.wenlan/**'])
    expect(stored).toEqual(['**/node_modules/**', '**/my-notes/**']) // no mutation
  })

  it('is idempotent for already-updated lists', () => {
    const merged = withRequiredTreeExcludes(['**/.wenlan/**', '**/dist/**'])
    expect(merged).toEqual(['**/.wenlan/**', '**/dist/**'])
  })
})

describe('isDriveRoot', () => {
  it('detects Windows drive roots with either separator', () => {
    expect(isDriveRoot('D:\\')).toBe(true)
    expect(isDriveRoot('D:/')).toBe(true)
    expect(isDriveRoot('C:')).toBe(true)
    expect(isDriveRoot(' d:\\ ')).toBe(true)
  })

  it('detects POSIX and UNC share roots', () => {
    expect(isDriveRoot('/')).toBe(true)
    expect(isDriveRoot('\\\\server\\share')).toBe(true)
    expect(isDriveRoot('//server/share/')).toBe(true)
  })

  it('does not reject normal directories below a root', () => {
    expect(isDriveRoot('D:\\Projects')).toBe(false)
    expect(isDriveRoot('C:\\Users\\me')).toBe(false)
    expect(isDriveRoot('/home/user/notes')).toBe(false)
    expect(isDriveRoot('\\\\server\\share\\project')).toBe(false)
  })

  it('does not reject empty input', () => {
    expect(isDriveRoot('')).toBe(false)
    expect(isDriveRoot('   ')).toBe(false)
  })
})
