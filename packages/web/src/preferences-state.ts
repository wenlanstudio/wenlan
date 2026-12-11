/**
 * 设置浮层的开合状态。
 *
 * 单独成文件：桥接与外壳要同步判断它（快捷键抢键），而设置浮层模块会连带加载
 * 渲染层源码——那必须等桥接把 window.electron / path 等全局装好之后才能加载。
 */
let open = false

export const isPreferencesOpen = (): boolean => open

export const setPreferencesOpen = (value: boolean): void => {
  open = value
}
