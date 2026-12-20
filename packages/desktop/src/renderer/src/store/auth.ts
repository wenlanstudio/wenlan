import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { AuthState } from '@shared/types/auth'

/**
 * 常规租户编号（2026-12-13 终态：1=超管/管理, 2=常规用户, 3=学校师生）。
 * 常规用户自助注册落此租户、无角色；与师生/超管按租户彻底分离。
 */
export const REGULAR_TENANT_ID = 2

/**
 * 教学客户端登录态（renderer 侧，Pinia）。
 *
 * 数据源是 main 进程单例：getState 拿初始快照，onStateChanged 订阅后续变化
 * （登录/登出/刷新都会 broadcast）。token 不在本 store 里，只在 main。
 */
export const useAuthStore = defineStore('auth', () => {
  const state = ref<AuthState>({ loggedIn: false, tenantId: null, user: null, roles: [] })
  const ready = ref(false)

  /**
   * 学生态判据：只认服务端下发的角色（文枢 `wenshu-student` 标记角色，
   * 2026-11-14 `d751e33` 起开号即绑定、存量账号已回填）。
   *
   * B 方案（单交互面）之前这里还拿 `#/teaching` hash 作回退——名单开通的
   * 学生账号未必配角色。该回退会让教师打开教学窗时被误判成学生，也把身份
   * 语义绑死在窗口类型上。角色下发齐备后回退删除：同一个窗里靠 RBAC 裁剪，
   * 不再按窗口类型猜身份。只影响 UI 裁剪与只读锁，不改登录态与 token。
   */
  const isStudent = computed(() => {
    const roles = state.value.roles ?? []
    return roles.some((role) => role.toLowerCase().includes('student'))
  })

  /**
   * 教育账号 = 已登录且不属于常规租户。师生（tenant=3）与超管（tenant=1）都算，
   * 能看到教学入口；常规用户（tenant=2）不可见。与 main 侧 AuthManager#inferKind 同口径。
   */
  const isEducationAccount = computed(() =>
    state.value.loggedIn && state.value.tenantId != null && state.value.tenantId !== REGULAR_TENANT_ID
  )

  /**
   * 显式教师角色（D14）：认证教师持 wenshu-teacher；历史 teacher2 用 super_admin。
   * 两者都算教师侧，避免把误入学校租户的非学生账号当教师。
   */
  const hasTeacherRole = computed(() => {
    const roles = state.value.roles ?? []
    return roles.some((role) => {
      const r = role.toLowerCase()
      return r === 'wenshu-teacher' || r === 'super_admin'
    })
  })

  /** 教育用户（教师侧）= 教育账号 && 非学生 && 有显式教师角色；课程工程/发布/课堂入口用。 */
  const isEducationUser = computed(
    () => isEducationAccount.value && !isStudent.value && hasTeacherRole.value
  )

  async function init(): Promise<void> {
    state.value = await window.auth.getState()
    ready.value = true
  }

  function apply(next: AuthState): void {
    state.value = next
    ready.value = true
  }

  // 应用壳与账号栏都会调用：只挂一次 IPC 监听。
  let listening = false
  function listen(): void {
    if (listening) return
    listening = true
    window.auth.onStateChanged((next) => {
      // 被动登出兜底（cloud-docs-local §4.3）：token 被服务端吊销等场景下，
      // 云端 tab 已无可用保存通道，直接关掉——不留一个后续必然 401 的 tab。
      // 主动登出走 accountBar 的 prepareLogout 前置，此刻云端 tab 已清空。
      // cloudDocs 动态 import：它连带 editor store 重图（config.ts 顶层读
      // window.path），auth 的轻图消费者（教学窗/单测）不能被静态拖重。
      if (state.value.loggedIn && !next.loggedIn) {
        void import('@/services/cloudDocs').then(({ cloudDocsApi }) => {
          cloudDocsApi.closeAfterAuthLoss()
        })
      }
      state.value = next
      ready.value = true
    })
  }

  return { state, ready, isStudent, isEducationAccount, hasTeacherRole, isEducationUser, init, apply, listen }
})
