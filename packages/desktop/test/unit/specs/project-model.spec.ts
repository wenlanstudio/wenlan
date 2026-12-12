/**
 * 工程模型 v1.0 定向单测（docs/design/project-model.md）。
 * 覆盖 marker v1/v2、只有 course 锚定、registry 登记/注销、嵌套禁止与解除保留文件。
 */
import { describe, it, expect } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import {
  deinitCourseProject,
  ensureProjectIdentity,
  getProjectInfo,
  initCourseProject,
  isForbiddenSpecRoot,
  listRegisteredProjects,
  readProjectManifest,
  resolveRootForAi,
  writeProjectManifest
} from '../../../src/main/project'

const temp = (prefix: string): string => fs.mkdtempSync(path.join(os.tmpdir(), prefix))
const userData = path.join(os.tmpdir(), 'wenlan-project-model-userdata')

describe('project model v2', () => {
  it('reads v1 marker as generic and upgrades to v2 on write', () => {
    const root = temp('pm-v1-')
    fs.mkdirSync(path.join(root, '.wenlan'), { recursive: true })
    fs.writeFileSync(
      path.join(root, '.wenlan', 'project.json'),
      JSON.stringify({ version: 1, kind: 'wenlan-project' })
    )
    expect(readProjectManifest(root)).toMatchObject({ version: 2, kind: 'generic' })
    writeProjectManifest(root, { kind: 'generic', specTemplate: 1 })
    const raw = JSON.parse(fs.readFileSync(path.join(root, '.wenlan', 'project.json'), 'utf8'))
    expect(raw).toMatchObject({ version: 2, kind: 'generic' })
    expect(raw.id).toBeTruthy()
  })

  it('only course markers anchor nested directories', () => {
    const root = temp('pm-root-')
    const nested = path.join(root, 'doc', 'chapter')
    fs.mkdirSync(nested, { recursive: true })
    writeProjectManifest(root, { kind: 'generic', specTemplate: 1 })
    expect(resolveRootForAi(nested)).toBe(nested)

    writeProjectManifest(root, {
      kind: 'course',
      specTemplate: 1,
      course: { code: 'bigdata' }
    })
    expect(resolveRootForAi(nested)).toBe(root)
    expect(getProjectInfo(nested)).toMatchObject({ isCourse: true, root })
  })

  it('initializes a course project, registers it and keeps files on deinit', () => {
    const home = temp('pm-home-')
    const root = temp('pm-course-')
    const result = initCourseProject(root, home, {
      name: '大数据',
      courseCode: 'bigdata',
      courseId: 12,
      tenantId: 1
    })
    expect(result.ok).toBe(true)
    expect(fs.existsSync(path.join(root, 'doc'))).toBe(true)
    expect(fs.existsSync(path.join(root, 'code'))).toBe(true)
    expect(listRegisteredProjects(home)).toMatchObject([
      { root, name: '大数据', courseCode: 'bigdata', courseId: 12 }
    ])

    fs.writeFileSync(path.join(root, 'doc', 'note.md'), 'keep me')
    const removed = deinitCourseProject(root, home)
    expect(removed.ok).toBe(true)
    expect(fs.existsSync(path.join(root, '.wenlan', 'project.json'))).toBe(false)
    expect(fs.readFileSync(path.join(root, 'doc', 'note.md'), 'utf8')).toBe('keep me')
    expect(listRegisteredProjects(home)).toEqual([])
  })

  it('refuses nested course projects', () => {
    const home = temp('pm-home-nested-')
    const root = temp('pm-parent-')
    expect(initCourseProject(root, home).ok).toBe(true)
    const child = path.join(root, 'child')
    fs.mkdirSync(child, { recursive: true })
    const result = initCourseProject(child, home)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('Nested')
  })

  it('records course owner and filters the local registry by identity', () => {
    const home = temp('pm-home-owner-')
    const root = temp('pm-owner-')
    const result = initCourseProject(root, home, {
      name: '归属工程',
      courseCode: 'owner-demo',
      ownerTenant: 7,
      ownerUid: 659
    })
    expect(result.ok).toBe(true)
    expect(readProjectManifest(root)).toMatchObject({ ownerTenant: 7, ownerUid: 659 })
    expect(listRegisteredProjects(home, { tenantId: 7, userId: 659 })).toMatchObject([
      { root, name: '归属工程', ownerTenant: 7, ownerUid: 659 }
    ])
    expect(listRegisteredProjects(home, { tenantId: 1, userId: 659 })).toEqual([])

    // 存量无归属工程：由当前身份首次重新登记时补齐，绝不覆盖已有归属。
    const legacyRoot = temp('pm-owner-legacy-')
    initCourseProject(legacyRoot, home)
    initCourseProject(legacyRoot, home, { ownerTenant: 7, ownerUid: 659 })
    expect(readProjectManifest(legacyRoot)).toMatchObject({ ownerTenant: 7, ownerUid: 659 })
    initCourseProject(legacyRoot, home, { ownerTenant: 1, ownerUid: 1 })
    expect(readProjectManifest(legacyRoot)).toMatchObject({ ownerTenant: 7, ownerUid: 659 })
  })

  it('forbids writing spec files at volume roots and generated folders', () => {
    expect(isForbiddenSpecRoot(path.parse(os.tmpdir()).root, userData)).toBe(true)
    expect(isForbiddenSpecRoot(path.join(os.tmpdir(), 'node_modules'), userData)).toBe(true)
    expect(isForbiddenSpecRoot(userData, userData)).toBe(true)
    expect(isForbiddenSpecRoot(temp('pm-ok-'), userData)).toBe(false)
  })

  it('status-bar become-project writes identity once and never downgrades course', () => {
    const root = temp('pm-become-')
    fs.mkdirSync(path.join(root, 'doc'), { recursive: true })

    // 普通工程：就地建档 generic；已有身份幂等（id 不变）。
    const first = ensureProjectIdentity(root, userData)
    expect(first.ok).toBe(true)
    expect(readProjectManifest(root)).toMatchObject({ version: 2, kind: 'generic' })
    const id = readProjectManifest(root)!.id
    expect(ensureProjectIdentity(root, userData)).toMatchObject({ ok: true, root })
    expect(readProjectManifest(root)!.id).toBe(id)

    // 课程工程：become 不得把 kind 拉低成 generic。
    writeProjectManifest(root, { kind: 'course', specTemplate: 1, course: { code: 'bigdata' } })
    expect(ensureProjectIdentity(root, userData)).toMatchObject({ ok: true, root })
    expect(readProjectManifest(root)!.kind).toBe('course')

    // 禁写根拒绝。
    const refused = ensureProjectIdentity(path.join(os.tmpdir(), 'node_modules', 'x'), userData)
    expect(refused.ok).toBe(false)
    expect(refused.message).toContain('not allowed')
  })
})
