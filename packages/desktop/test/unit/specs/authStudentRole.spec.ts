import { beforeEach, describe, expect, it } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import type { AuthState } from '@shared/types/auth'
import { useAuthStore } from '../../../src/renderer/src/store/auth'

/**
 * B 方案（2026-11-14）单交互面：isStudent 只认服务端角色。
 *
 * 前置 = 文枢 `d751e33` 开号绑定 `wenshu-student` 标记角色 + 存量回填。
 * 护栏：① 无角色不是学生；② 带标记角色是学生；③ hash 不再参与判定——
 * 旧实现里教师打开 `/teaching` 启动壳会被 hash 回退误判成学生，导致
 * 发布/发题/成绩入口全灭。学生态不再由窗口类型决定。
 */
const stateWith = (roles: string[]): AuthState => ({
  loggedIn: true,
  tenantId: 1,
  user: null,
  roles
})

describe('auth store · isStudent 纯角色化（B 方案）', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    window.location.hash = '#/editor'
  })

  it('无学生角色时不判学生', () => {
    const store = useAuthStore()
    store.apply(stateWith([]))
    expect(store.isStudent).toBe(false)
  })

  it('文枢 wenshu-student 标记角色判学生', () => {
    const store = useAuthStore()
    store.apply(stateWith(['wenshu-student']))
    expect(store.isStudent).toBe(true)
  })

  it('角色标识大小写不敏感', () => {
    const store = useAuthStore()
    store.apply(stateWith(['WENSHU-STUDENT']))
    expect(store.isStudent).toBe(true)
  })

  it('教师打开 /teaching 启动壳不再被误判成学生', () => {
    window.location.hash = '#/teaching'
    const store = useAuthStore()
    store.apply(stateWith(['teacher', 'admin']))
    expect(store.isStudent).toBe(false)
  })

  it('hash 为 /teaching 且 roles 为空时也不兜底判学生', () => {
    window.location.hash = '#/teaching'
    const store = useAuthStore()
    store.apply(stateWith([]))
    expect(store.isStudent).toBe(false)
  })

  it('登录态/角色变化后实时重算', () => {
    const store = useAuthStore()
    store.apply(stateWith([]))
    expect(store.isStudent).toBe(false)
    store.apply(stateWith(['wenshu-student']))
    expect(store.isStudent).toBe(true)
    store.apply({ loggedIn: false, tenantId: null, user: null, roles: [] })
    expect(store.isStudent).toBe(false)
  })
})

/**
 * 2026-12-13 租户终态：1=超管/管理, 2=常规用户, 3=学校师生。
 * 常规用户自助注册落 tenant=2、无角色；旧口径 loggedIn && !isStudent 会把他
 * 误判成教育用户，导致教学 tab/课程工程/发布入口全对他可见。修为按 tenantId 判定。
 */
describe('auth store · 教育账号按 tenantId 判定', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
  })

  it('常规用户（tenant=2，无角色）不是教育账号', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith([]), tenantId: 2 })
    expect(store.isEducationAccount).toBe(false)
    expect(store.isEducationUser).toBe(false)
  })

  it('认证教师（tenant=3，wenshu-teacher 角色）是教育账号且是教育用户', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith(['wenshu-teacher']), tenantId: 3 })
    expect(store.isEducationAccount).toBe(true)
    expect(store.isEducationUser).toBe(true)
  })

  it('历史教师（tenant=3，super_admin 角色）仍是教育用户', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith(['super_admin']), tenantId: 3 })
    expect(store.isEducationUser).toBe(true)
  })

  it('tenant=3 非学生但无教师角色 → 不算教师侧（防误入账号获得教师入口）', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith(['common']), tenantId: 3 })
    expect(store.isEducationAccount).toBe(true)
    expect(store.isEducationUser).toBe(false)
  })

  it('学校学生（tenant=3，带学生角色）是教育账号但不是教育用户（教师侧）', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith(['wenshu-student']), tenantId: 3 })
    expect(store.isEducationAccount).toBe(true) // 学生能看到「我的课程」tab
    expect(store.isEducationUser).toBe(false)   // 但不开放课程工程/发布入口
  })

  it('超管（tenant=1）算教育账号，拥有教师侧入口', () => {
    const store = useAuthStore()
    store.apply({ ...stateWith(['super_admin']), tenantId: 1 })
    expect(store.isEducationAccount).toBe(true)
    expect(store.isEducationUser).toBe(true)
  })

  it('未登录时两者皆 false', () => {
    const store = useAuthStore()
    store.apply({ loggedIn: false, tenantId: 3, user: null, roles: [] })
    expect(store.isEducationAccount).toBe(false)
    expect(store.isEducationUser).toBe(false)
  })
})
