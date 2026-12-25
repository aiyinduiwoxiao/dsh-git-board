/*
 * Git看板
 * Copyright (C) 2026 刘俊彦（字镇朴）
 *
 * 本文件是「Git看板」的一部分。
 *
 * 本程序是自由软件：你可以按照自由软件基金会发布的 GNU Affero 通用公共许可证
 * （第 3 版或你选择的任何更高版本）的条款重新分发和/或修改它。
 *
 * 本程序的分发是希望它有用，但不提供任何担保；甚至不包括对适销性或特定用途
 * 适用性的默示担保。详情请参阅 GNU Affero 通用公共许可证。
 *
 * 你应该已经随本程序收到一份 GNU Affero 通用公共许可证的副本。如果没有，
 * 请参阅 <https://www.gnu.org/licenses/>。
 *
 * SPDX-License-Identifier: AGPL-3.0-or-later
 */

import { stat } from 'node:fs/promises'
import { isAbsolute, resolve } from 'node:path'
import Schema from '@deepseek-ai/schemastery'
import { DEFAULT_SCAN_ROOT, scanRepositories } from './scan.js'

/** Authenticated browser-to-Host channel owned by this plugin. */
const CHANNEL = '/local-git-board'

/** Saved scan root; the default stays scan.js's root. */
export const Config = Schema.object({
  scanRoot: Schema.string()
    .default(DEFAULT_SCAN_ROOT)
    .description('递归扫描 Git 仓库的根目录（绝对路径）')
    .volatile(),
})

/**
 * Build one structured Connection RPC failure.
 * @param {string} code - stable failure code.
 * @param {string} message - human-readable explanation.
 * @returns {{ ok: false, error: { code: string, message: string, details: object } }} failure result.
 */
function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * Validate that an endpoint carries no parameters.
 * @param {unknown} payload - request payload.
 * @param {string} endpoint - endpoint name for the diagnostic.
 * @returns {string | null} validation failure, or null when accepted.
 */
function validateEmptyPayload(payload, endpoint) {
  if (payload === undefined || payload === null) return null
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return `${endpoint} accepts no parameters`
  }
  return Object.keys(payload).length === 0 ? null : `${endpoint} accepts no parameters`
}

/**
 * Validate the shape of a setRoot request.
 * @param {unknown} payload - request payload.
 * @returns {string | null} validation failure, or null when accepted.
 */
function validateRootPayload(payload) {
  if (payload === undefined || payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'setRoot expects one root path'
  }
  const keys = Object.keys(payload)
  if (keys.length !== 1 || keys[0] !== 'root' || typeof payload.root !== 'string') {
    return 'setRoot expects one root path'
  }
  return null
}

/**
 * Normalize a requested absolute scan root.
 * @param {string} value - requested path.
 * @returns {string} normalized absolute path.
 */
function normalizeRequestedRoot(value) {
  const text = value.trim()
  if (text === '') throw new Error('the scan root must not be empty')
  if (!isAbsolute(text)) throw new Error(`the scan root must be an absolute path: ${text}`)
  return resolve(text)
}

/**
 * Ensure an absolute scan root exists and is a directory.
 * @param {string} root - absolute path.
 * @returns {Promise<string>} the same path.
 */
async function requireDirectory(root) {
  let info
  try {
    info = await stat(root)
  } catch (error) {
    throw new Error(`the scan root is unavailable: ${root}: ${error instanceof Error ? error.message : String(error)}`)
  }
  if (!info.isDirectory()) throw new Error(`the scan root is not a directory: ${root}`)
  return root
}

/**
 * Read one configured root and persist another through the profile config editor.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {{ scanRoot?: { get?: () => unknown } } | undefined} config - validated plugin config.
 * @returns {{ current: () => string, save: (root: string) => Promise<void> }} root accessors.
 */
function createRootAccessor(ctx, config) {
  const field = config && config.scanRoot
  function current() {
    const value = field && typeof field.get === 'function' ? field.get() : undefined
    const text = typeof value === 'string' ? value.trim() : ''
    return text === '' ? DEFAULT_SCAN_ROOT : text
  }
  async function save(next) {
    const editor = ctx.get('configEditor')
    const entry = ctx.fiber && ctx.fiber.entry
    if (editor === undefined || entry === undefined) {
      throw new Error('configuration cannot be saved in this profile')
    }
    await editor.edit(entry, (current) => ({ ...(current ?? {}), scanRoot: next }))
  }
  return { current, save }
}

/**
 * Validate a configured root as an absolute path before scanning.
 * @param {string} root - current configured root.
 * @returns {string} normalized absolute path.
 */
function validateConfiguredRoot(root) {
  if (!isAbsolute(root)) {
    throw new Error(`the configured scan root must be an absolute path: ${root}`)
  }
  return resolve(root)
}

/**
 * Serve this plugin's Host operations: a read-only scan, the current settings,
 * and saving a scan root. Only the owner peer may call any of them.
 * @param {string} endpoint - requested endpoint.
 * @param {unknown} payload - request payload.
 * @param {AbortSignal | undefined} signal - request cancellation.
 * @param {{ principal?: { kind?: string } } | undefined} peer - authenticated caller.
 * @param {{ currentRoot: () => string, saveRoot: (root: string) => Promise<void> }} runtime - root accessors.
 * @returns {Promise<object>} RPC result.
 */
async function handle(endpoint, payload, signal, peer, runtime) {
  if (!peer || !peer.principal || peer.principal.kind !== 'owner') {
    return failure(
      'local-git-board/forbidden',
      'local repository scanning is available only to the owner peer',
    )
  }
  if (endpoint === 'scan') {
    const invalid = validateEmptyPayload(payload, 'scan')
    if (invalid !== null) return failure('local-git-board/invalid-request', invalid)
    let root
    try {
      root = validateConfiguredRoot(runtime.currentRoot())
    } catch (error) {
      return failure('local-git-board/invalid-root', error instanceof Error ? error.message : String(error))
    }
    try {
      const value = await scanRepositories({ root, signal })
      return { ok: true, value }
    } catch (error) {
      return failure(
        error?.name === 'AbortError' || error?.name === 'TimeoutError'
          ? 'local-git-board/aborted'
          : 'local-git-board/scan-failed',
        error instanceof Error ? error.message : String(error),
      )
    }
  }
  if (endpoint === 'getSettings') {
    const invalid = validateEmptyPayload(payload, 'getSettings')
    if (invalid !== null) return failure('local-git-board/invalid-request', invalid)
    return {
      ok: true,
      value: { root: runtime.currentRoot(), defaultRoot: DEFAULT_SCAN_ROOT },
    }
  }
  if (endpoint === 'setRoot') {
    const invalid = validateRootPayload(payload)
    if (invalid !== null) return failure('local-git-board/invalid-request', invalid)
    let root
    try {
      root = normalizeRequestedRoot(payload.root)
      await requireDirectory(root)
    } catch (error) {
      return failure('local-git-board/invalid-root', error instanceof Error ? error.message : String(error))
    }
    try {
      if (root !== runtime.currentRoot()) await runtime.saveRoot(root)
    } catch (error) {
      return failure('local-git-board/config-failed', error instanceof Error ? error.message : String(error))
    }
    return { ok: true, value: { root, defaultRoot: DEFAULT_SCAN_ROOT } }
  }
  return failure('local-git-board/unknown-endpoint', `unknown endpoint: ${String(endpoint)}`)
}

/**
 * Host half of the dashboard bundle: register the authenticated RPC channel.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 * @param {{ scanRoot?: { get?: () => unknown } } | undefined} config - validated plugin config.
 */
export function apply(ctx, config) {
  const roots = createRootAccessor(ctx, config)
  ctx.effect(() => {
    const dispose = ctx.connection.rpc.handle(CHANNEL, (endpoint, payload, signal, peer) =>
      handle(endpoint, payload, signal, peer, {
        currentRoot: roots.current,
        saveRoot: roots.save,
      }))
    return () => dispose()
  }, 'local-git-board: RPC channel')
}

/** Required Host services. */
export const inject = ['connection', 'webServer']
