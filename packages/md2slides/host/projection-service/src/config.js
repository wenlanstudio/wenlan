"use strict"

/**
 * 运行配置：投影服务只听内网、凭共享密钥访问，不感知租户。
 * 契约见 md2slides/docs/ENGINE-API.md §1/§2。
 *
 * 服务与引擎同仓同包：md2slides 根目录由本文件的位置推出，不靠环境变量指向某个
 * 工作树——文映更新时服务随之一起发布，两者不会错位。
 */

const path = require("node:path")

/** md2slides 包根目录（本文件位于 host/projection-service/src/） */
const MD2SLIDES_ROOT = path.resolve(__dirname, "../../..")

/** 文览仓 packages 目录（浏览器版构建产物与 deck 资产都在它下面） */
const WENLAN_PACKAGES_ROOT = path.resolve(MD2SLIDES_ROOT, "..")

function readConfig(env = process.env) {
  return {
    host: env.ENGINE_HOST || "127.0.0.1",
    port: Number(env.ENGINE_PORT || 49090),
    token: env.ENGINE_TOKEN || "wenshu-engine-local-token",
    md2slidesRoot: MD2SLIDES_ROOT,
    maxBodyBytes: Number(env.ENGINE_MAX_BODY_BYTES || 2 * 1024 * 1024),
    engineVersion: require("../package.json").version,
    contract: "1",
    capabilities: ["parse", "render", "derive"],
    // 能力清单的唯一来源是渲染模块的投影注册表，不在配置里抄一份以防漂移
    projections: require("./render").SUPPORTED_PROJECTIONS,
    // 页面资源服务（W3a）：另一个监听器，不带密钥、不暴露投影接口
    webHost: env.ENGINE_WEB_HOST || "127.0.0.1",
    webPort: Number(env.ENGINE_WEB_PORT || 49091),
    webRoot: env.WENLAN_WEB_DIST || path.join(WENLAN_PACKAGES_ROOT, "web/dist"),
    deckRoot: env.WENLAN_DECK_ASSETS
      || path.join(WENLAN_PACKAGES_ROOT, "desktop/resources/md2slides"),
  }
}

module.exports = { readConfig, MD2SLIDES_ROOT, WENLAN_PACKAGES_ROOT }

