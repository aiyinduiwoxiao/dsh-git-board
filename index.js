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

import { scanRepositories } from './scan.js'

/** Authenticated browser-to-Host channel owned by this plugin. */
const CHANNEL = '/local-git-board'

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
 * Validate that the scan request carries no parameters.
 * @param {unknown} payload - request payload.
 * @returns {string | null} validation failure, or null when accepted.
 */
function validateScanPayload(payload) {
  if (payload === undefined || payload === null) return null
  if (typeof payload !== 'object' || Array.isArray(payload)) {
    return 'scan accepts no parameters'
  }
  return Object.keys(payload).length === 0 ? null : 'scan accepts no parameters'
}

/**
 * Serve the dashboard's only Host operation: a read-only recursive scan.
 * @param {string} endpoint - requested endpoint.
 * @param {unknown} payload - request payload.
 * @param {AbortSignal | undefined} signal - request cancellation.
 * @param {{ principal?: { kind?: string } } | undefined} peer - authenticated caller.
 * @returns {Promise<object>} RPC result.
 */
async function handle(endpoint, payload, signal, peer) {
  if (!peer || !peer.principal || peer.principal.kind !== 'owner') {
    return failure(
      'local-git-board/forbidden',
      'local repository scanning is available only to the owner peer',
    )
  }
  if (endpoint !== 'scan') {
    return failure('local-git-board/unknown-endpoint', `unknown endpoint: ${String(endpoint)}`)
  }
  const invalid = validateScanPayload(payload)
  if (invalid !== null) {
    return failure('local-git-board/invalid-request', invalid)
  }
  try {
    const value = await scanRepositories({ signal })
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

/**
 * Host half of the dashboard bundle: register the read-only RPC channel.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Host plugin context.
 */
export function apply(ctx) {
  ctx.effect(() => {
    const dispose = ctx.connection.rpc.handle(CHANNEL, handle)
    return () => dispose()
  }, 'local-git-board: RPC channel')
}

/** Required Host services. */
export const inject = ['connection', 'webServer']
