import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AuthState } from '@shared/types/auth'

/**
 * 「发布到文枢」是教师侧能力：学生、常规用户（tenant=2）、以及学校租户里
 * 没有显式教师角色的账号都不该在菜单里看到它。判据统一走 auth.isEducationUser，
 * 本测试锁的是三个接线处（侧栏右键菜单 / 顶部教学菜单），防止后续再加入口时漏接。
 */
const { popupSpy, menuAuth, openPublishSpy } = vi.hoisted(() => ({
  popupSpy: vi.fn(),
  menuAuth: { teacher: false },
  openPublishSpy: vi.fn()
}))

vi.mock('../../../src/renderer/src/contextMenu/popupMenu', () => ({
  popupContextMenu: popupSpy
}))
// 侧栏菜单工厂会连带拉起 project store（依赖 window.path），这里只测接线门控。
vi.mock('../../../src/renderer/src/contextMenu/sideBar/actions', () => ({
  newFile: vi.fn(),
  newFileFromTemplate: vi.fn(),
  newDirectory: vi.fn(),
  copy: vi.fn(),
  cut: vi.fn(),
  paste: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  copyPath: vi.fn(),
  showInFolder: vi.fn()
}))
vi.mock('../../../src/renderer/src/store/teaching', () => ({
  useTeachingStore: () => ({ openPublish: openPublishSpy })
}))
vi.mock('../../../src/renderer/src/i18n', () => ({ t: (key: string) => key }))
vi.mock('../../../src/main/auth', () => ({
  isEducationUser: () => menuAuth.teacher
}))
vi.mock('../../../src/main/i18n', () => ({ t: (key: string) => key }))
vi.mock('../../../src/main/teaching/projectsRoot', () => ({
  chooseProjectsRootForWindow: vi.fn(),
  openProjectsRootForWindow: vi.fn()
}))

import { showContextMenu } from '../../../src/renderer/src/contextMenu/sideBar'
import { useAuthStore } from '../../../src/renderer/src/store/auth'
import teachingMenu from '../../../src/main/menu/templates/teaching'

const authState = (roles: string[], tenantId: number | null): AuthState => ({
  loggedIn: true,
  tenantId,
  user: null,
  roles
})

const nonTeachers: Array<[string, string[], number]> = [
  ['学校学生', ['wenshu-student'], 3],
  ['常规用户', [], 2],
  ['学校租户无教师角色', ['common'], 3]
]

const teachers: Array<[string, string[], number]> = [
  ['认证教师', ['wenshu-teacher'], 3],
  ['历史教师 / 超管', ['super_admin'], 1]
]

const hasPublishItem = (): boolean => {
  const items = popupSpy.mock.calls[0][0] as Array<{ id?: string }>
  return items.some((item) => item.id === 'publishToWenshuMenuItem')
}

describe('侧栏右键菜单 · 发布到文枢仅教师可见', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  it.each(nonTeachers)('%s 不出现发布项', (_label, roles, tenantId) => {
    useAuthStore().apply(authState(roles, tenantId))
    showContextMenu({ clientX: 0, clientY: 0 }, false)
    expect(hasPublishItem()).toBe(false)
  })

  it.each(teachers)('%s 出现发布项', (_label, roles, tenantId) => {
    useAuthStore().apply(authState(roles, tenantId))
    showContextMenu({ clientX: 0, clientY: 0 }, false)
    expect(hasPublishItem()).toBe(true)
  })
})

describe('右键「发布到文枢」· 目标由命中文件决定', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    setActivePinia(createPinia())
  })

  const clickPublish = (paths?: string[]): void => {
    useAuthStore().apply(authState(['wenshu-teacher'], 3))
    showContextMenu({ clientX: 0, clientY: 0 }, false, paths)
    const items = popupSpy.mock.calls[0][0] as Array<{
      id?: string
      click?: () => void
    }>
    items.find((item) => item.id === 'publishToWenshuMenuItem')?.click?.()
  }

  it('命中单个文件时传 pathname，不再发布当前打开的文件', () => {
    clickPublish(['D:/course/doc/2-1-setup.md'])
    expect(openPublishSpy).toHaveBeenCalledWith({ pathname: 'D:/course/doc/2-1-setup.md' })
  })

  it('多选命中时传整个 pathnames 集合', () => {
    clickPublish(['D:/course/doc/a.md', 'D:/course/doc/b.md'])
    expect(openPublishSpy).toHaveBeenCalledWith({
      pathnames: ['D:/course/doc/a.md', 'D:/course/doc/b.md']
    })
  })

  it('无命中路径时保持旧行为（由对话框回落当前文件）', () => {
    clickPublish()
    expect(openPublishSpy).toHaveBeenCalledWith()
  })
})

describe('顶部「教学」菜单 · 仅教师可见', () => {
  it.each(nonTeachers)('%s 菜单整体隐藏', (_label) => {
    menuAuth.teacher = false
    expect(teachingMenu().visible).toBe(false)
  })

  it.each(teachers)('%s 菜单可见', (_label) => {
    menuAuth.teacher = true
    expect(teachingMenu().visible).toBe(true)
  })
})
