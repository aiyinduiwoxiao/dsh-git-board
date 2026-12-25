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

import { execFile } from 'node:child_process'
import { lstat, readdir, stat } from 'node:fs/promises'
import { basename, join, resolve } from 'node:path'

/** Directory recursively scanned by the dashboard. */
export const DEFAULT_SCAN_ROOT = '/home/aaa/coding'

/** Number of commits shown and sent for each repository. */
export const RECENT_COMMIT_LIMIT = 5

const GIT_TIMEOUT_MS = 15_000
const GIT_MAX_BUFFER = 32 * 1024 * 1024
const REPOSITORY_CONCURRENCY = 4

/**
 * Git runs without optional locks and with prompts disabled. Inherited GIT_*
 * variables are removed so the repository path alone decides what is read.
 */
const GIT_ENV = (() => {
  const env = { ...process.env }
  for (const name of [
    'GIT_DIR',
    'GIT_WORK_TREE',
    'GIT_INDEX_FILE',
    'GIT_COMMON_DIR',
    'GIT_OBJECT_DIRECTORY',
    'GIT_ALTERNATE_OBJECT_DIRECTORIES',
    'GIT_NAMESPACE',
    'GIT_PREFIX',
    'GIT_QUARANTINE_PATH',
  ]) delete env[name]
  env.GIT_OPTIONAL_LOCKS = '0'
  env.GIT_TERMINAL_PROMPT = '0'
  env.GIT_PAGER = 'cat'
  env.LC_ALL = 'C'
  env.LANG = 'C'
  return env
})()

/**
 * Run one read-only Git command and report its exit state without throwing for
 * ordinary non-zero exits.
 * @param {string} repositoryPath - repository work-tree path.
 * @param {readonly string[]} args - Git arguments after `-C <path>`.
 * @param {AbortSignal | undefined} signal - caller cancellation.
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>} captured result.
 */
function runGit(repositoryPath, args, signal) {
  return new Promise((resolveResult) => {
    execFile('git', ['-C', repositoryPath, ...args], {
      encoding: 'utf8',
      env: GIT_ENV,
      maxBuffer: GIT_MAX_BUFFER,
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      ...(signal === undefined ? {} : { signal }),
    }, (error, stdout, stderr) => {
      if (error === null) {
        resolveResult({ code: 0, stdout: stdout ?? '', stderr: stderr ?? '' })
        return
      }
      const code = typeof error.code === 'number' ? error.code : -1
      resolveResult({
        code,
        stdout: stdout ?? '',
        stderr: stderr || error.message || String(error),
      })
    })
  })
}

/**
 * @param {unknown} value - arbitrary thrown value.
 * @returns {boolean} whether it represents an abort.
 */
function isAbortError(value) {
  return value instanceof Error && (value.name === 'AbortError' || value.name === 'TimeoutError')
}

/**
 * A stable one-line error description for repository rows.
 * @param {string} text - Git stderr or exception message.
 * @param {string} fallback - description used when text is empty.
 * @returns {string} bounded error text.
 */
function firstLine(text, fallback) {
  const line = String(text ?? '').trim().split(/\r?\n/, 1)[0]?.trim() ?? ''
  if (line === '') return fallback
  return line.length > 300 ? `${line.slice(0, 300)}…` : line
}

/**
 * Build the empty record used before and when a repository cannot be read.
 * @param {string} repositoryPath - absolute work-tree path.
 * @returns {object} an empty dashboard row.
 */
function emptyRepository(repositoryPath) {
  return {
    path: repositoryPath,
    name: basename(repositoryPath) || repositoryPath,
    branch: null,
    head: null,
    detached: false,
    unborn: false,
    upstream: null,
    ahead: null,
    behind: null,
    trackingError: null,
    changes: {
      clean: true,
      fileCount: 0,
      stagedCount: 0,
      unstagedCount: 0,
      untrackedCount: 0,
      conflictedCount: 0,
      files: [],
      error: null,
    },
    commits: [],
    commitsError: null,
    lastModifiedAt: null,
    error: null,
  }
}

/**
 * Parse `git status --porcelain=v1 -z` into changed-file records.
 * @param {string} output - NUL-separated status output.
 * @returns {Array<object>} changed files in Git's emitted order.
 */
export function parseStatus(output) {
  const tokens = String(output ?? '').split('\0')
  const files = []
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    index += 1
    if (token.length < 4) continue
    const indexStatus = token[0]
    const worktreeStatus = token[1]
    if (token[2] !== ' ') continue
    const path = token.slice(3)
    const renamed = indexStatus === 'R' || indexStatus === 'C'
      || worktreeStatus === 'R' || worktreeStatus === 'C'
    const originalPath = renamed ? tokens[index++] ?? null : null
    const untracked = indexStatus === '?' && worktreeStatus === '?'
    const conflicted = indexStatus === 'U' || worktreeStatus === 'U'
      || (indexStatus === 'A' && worktreeStatus === 'A')
      || (indexStatus === 'D' && worktreeStatus === 'D')
    files.push({
      path,
      originalPath,
      indexStatus,
      worktreeStatus,
      untracked,
      conflicted,
      staged: !untracked && !conflicted && indexStatus !== ' ' && indexStatus !== '?',
      unstaged: !untracked && !conflicted && worktreeStatus !== ' ' && worktreeStatus !== '?',
    })
  }
  return files
}

/**
 * Summarize a changed-file list for the dashboard row.
 * @param {readonly object[]} files - parsed changed files.
 * @returns {object} counts shared by UI and prompt text.
 */
function summarizeChanges(files) {
  let stagedCount = 0
  let unstagedCount = 0
  let untrackedCount = 0
  let conflictedCount = 0
  for (const file of files) {
    if (file.staged) stagedCount += 1
    if (file.unstaged) unstagedCount += 1
    if (file.untracked) untrackedCount += 1
    if (file.conflicted) conflictedCount += 1
  }
  return {
    clean: files.length === 0,
    fileCount: files.length,
    stagedCount,
    unstagedCount,
    untrackedCount,
    conflictedCount,
  }
}

/**
 * Parse the NUL-separated commit format emitted by `git log`.
 * @param {string} output - one commit per line.
 * @param {number} limit - maximum rows to keep.
 * @returns {Array<object>} recent commits.
 */
export function parseCommits(output, limit) {
  const commits = []
  for (const line of String(output ?? '').split('\n')) {
    if (line === '') continue
    const [hash, short, subject, author, authoredAt, committedAt] = line.split('\0')
    if (!hash || !short) continue
    commits.push({
      hash,
      short,
      subject: subject ?? '',
      author: author ?? '',
      authoredAt: authoredAt ?? null,
      committedAt: committedAt ?? null,
    })
    if (commits.length >= limit) break
  }
  return commits
}

/**
 * Recursively find work trees under one root. Symlinks are not followed and
 * `.git` internals are never traversed. Other directories, including
 * node_modules, are part of the requested recursive scope.
 * @param {string} root - directory to scan.
 * @param {{ signal?: AbortSignal }} options - caller cancellation.
 * @returns {Promise<string[]>} sorted absolute work-tree paths.
 */
export async function findRepositories(root, options = {}) {
  const { signal } = options
  const start = resolve(root)
  const repositories = []
  const pending = [start]
  while (pending.length > 0) {
    signal?.throwIfAborted()
    const directory = pending.pop()
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch (error) {
      if (directory === start) {
        throw new Error(`scan root is unreadable: ${start}: ${String(error?.message ?? error)}`)
      }
      continue
    }
    let hasGit = false
    for (const entry of entries) {
      if (entry.name === '.git' && (entry.isDirectory() || entry.isFile())) {
        hasGit = true
        break
      }
    }
    if (hasGit) repositories.push(directory)
    for (const entry of entries) {
      if (entry.name === '.git' || !entry.isDirectory()) continue
      pending.push(join(directory, entry.name))
    }
  }
  repositories.sort((left, right) => left.localeCompare(right, 'en'))
  return repositories
}

/**
 * Determine the latest modification time from the last commit, the repository
 * directory, and the files currently reported as changed.
 * @param {string} repositoryPath - work tree.
 * @param {readonly object[]} files - changed-file records.
 * @param {string | null} lastCommitAt - most recent commit timestamp.
 * @returns {Promise<string | null>} ISO timestamp.
 */
async function latestModification(repositoryPath, files, lastCommitAt) {
  let latest = 0
  const commitTime = lastCommitAt === null ? Number.NaN : Date.parse(lastCommitAt)
  if (Number.isFinite(commitTime)) latest = commitTime
  try {
    const info = await lstat(repositoryPath)
    if (Number.isFinite(info.mtimeMs)) latest = Math.max(latest, info.mtimeMs)
  } catch {
    // The directory was discoverable a moment ago; another read error is not a reason to fail the row.
  }
  for (const file of files) {
    try {
      const info = await lstat(join(repositoryPath, file.path))
      if (Number.isFinite(info.mtimeMs)) latest = Math.max(latest, info.mtimeMs)
    } catch {
      // Deleted and unreadable paths have no mtime to contribute.
    }
  }
  return latest > 0 ? new Date(latest).toISOString() : null
}

/**
 * Inspect one discovered work tree through read-only Git commands.
 * @param {string} repositoryPath - absolute work-tree path.
 * @param {{ recentCommitLimit?: number, signal?: AbortSignal }} options - scan options.
 * @returns {Promise<object>} one dashboard row.
 */
export async function scanRepository(repositoryPath, options = {}) {
  const { recentCommitLimit = RECENT_COMMIT_LIMIT, signal } = options
  const path = resolve(repositoryPath)
  const repository = emptyRepository(path)

  const [branchResult, headResult, upstreamResult, statusResult, logResult] = await Promise.all([
    runGit(path, ['symbolic-ref', '--quiet', '--short', 'HEAD'], signal),
    runGit(path, ['rev-parse', '--short', 'HEAD'], signal),
    runGit(path, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], signal),
    runGit(path, ['status', '--porcelain=v1', '-z', '--untracked-files=all'], signal),
    runGit(path, ['log', `-n`, String(recentCommitLimit), '--format=%H%x00%h%x00%s%x00%an%x00%aI%x00%cI'], signal),
  ])

  repository.branch = branchResult.code === 0 ? branchResult.stdout.trim() || null : null
  repository.head = headResult.code === 0 ? headResult.stdout.trim() || null : null
  repository.unborn = repository.head === null
  repository.detached = repository.branch === null && repository.head !== null

  const upstream = upstreamResult.code === 0 ? upstreamResult.stdout.trim() : ''
  if (upstream !== '') {
    repository.upstream = upstream
    const countsResult = await runGit(
      path,
      ['rev-list', '--left-right', '--count', '@{u}...HEAD'],
      signal,
    )
    if (countsResult.code === 0) {
      const [behind, ahead] = countsResult.stdout.trim().split(/\s+/)
      if (behind !== undefined && ahead !== undefined
        && Number.isFinite(Number(behind)) && Number.isFinite(Number(ahead))) {
        repository.behind = Number(behind)
        repository.ahead = Number(ahead)
      } else {
        repository.trackingError = firstLine(countsResult.stdout, 'git rev-list returned no counts')
      }
    } else {
      repository.trackingError = firstLine(countsResult.stderr, 'git rev-list failed')
    }
  }

  if (statusResult.code === 0) {
    const files = parseStatus(statusResult.stdout)
    repository.changes = {
      ...summarizeChanges(files),
      files,
      error: null,
    }
  } else {
    repository.changes.error = firstLine(statusResult.stderr, 'git status failed')
  }

  if (logResult.code === 0) {
    repository.commits = parseCommits(logResult.stdout, recentCommitLimit)
  } else if (/does not have any commits yet|does not have any commits/i.test(logResult.stderr)) {
    repository.commits = []
  } else {
    repository.commitsError = firstLine(logResult.stderr, 'git log failed')
  }

  const lastCommitAt = repository.commits.length > 0
    ? repository.commits[0].committedAt
    : null
  repository.lastModifiedAt = await latestModification(path, repository.changes.files, lastCommitAt)
  return repository
}

/**
 * Run one limited worker pool.
 * @param {readonly string[]} items - input paths.
 * @param {number} limit - maximum concurrent workers.
 * @param {(item: string, index: number) => Promise<object>} worker - row producer.
 * @param {AbortSignal | undefined} signal - caller cancellation.
 * @returns {Promise<object[]>} results in input order.
 */
async function mapLimit(items, limit, worker, signal) {
  const results = new Array(items.length)
  let next = 0
  const workers = Array.from(
    { length: Math.min(limit, items.length) },
    async () => {
      for (;;) {
        signal?.throwIfAborted()
        const index = next
        next += 1
        if (index >= items.length) return
        results[index] = await worker(items[index], index)
      }
    },
  )
  await Promise.all(workers)
  return results
}

/**
 * Default repository order: changed work trees first, then clean repositories
 * that are not confirmed pushed (including those with no upstream, an
 * unusable comparison, or no commits yet), then clean repositories whose
 * commits are pushed, and unreadable repositories last.
 * @param {object} repository - dashboard row.
 * @returns {number} sort rank.
 */
function repositoryStatusRank(repository) {
  if (repository.error || repository.changes.error) return 3
  if (!repository.changes.clean) return 0
  if (typeof repository.upstream === 'string' && repository.upstream !== ''
    && typeof repository.ahead === 'number' && repository.ahead === 0) {
    return 2
  }
  return 1
}

/**
 * Compare two dashboard rows for the default order. Within a status group,
 * newer last modification comes first, then the path breaks ties.
 * @param {object} left - dashboard row.
 * @param {object} right - dashboard row.
 * @returns {number} comparison result.
 */
function compareRepositories(left, right) {
  const rank = repositoryStatusRank(left) - repositoryStatusRank(right)
  if (rank !== 0) return rank
  const leftTime = left.lastModifiedAt === null ? 0 : Date.parse(left.lastModifiedAt) || 0
  const rightTime = right.lastModifiedAt === null ? 0 : Date.parse(right.lastModifiedAt) || 0
  if (rightTime !== leftTime) return rightTime - leftTime
  return left.path.localeCompare(right.path, 'zh-Hans-CN')
}

/**
 * Recursively scan a directory and inspect every Git work tree beneath it.
 * @param {{ root?: string, recentCommitLimit?: number, signal?: AbortSignal }} options - scan options.
 * @returns {Promise<object>} complete dashboard snapshot.
 */
export async function scanRepositories(options = {}) {
  const {
    root = DEFAULT_SCAN_ROOT,
    recentCommitLimit = RECENT_COMMIT_LIMIT,
    signal,
  } = options
  const absoluteRoot = resolve(root)
  let rootInfo
  try {
    rootInfo = await stat(absoluteRoot)
  } catch (error) {
    throw new Error(`scan root is unavailable: ${absoluteRoot}: ${String(error?.message ?? error)}`)
  }
  if (!rootInfo.isDirectory()) {
    throw new Error(`scan root is not a directory: ${absoluteRoot}`)
  }

  const paths = await findRepositories(absoluteRoot, { signal })
  const repositories = await mapLimit(paths, REPOSITORY_CONCURRENCY, async (repositoryPath) => {
    signal?.throwIfAborted()
    try {
      return await scanRepository(repositoryPath, { recentCommitLimit, signal })
    } catch (error) {
      if (isAbortError(error) || signal?.aborted) throw error
      const repository = emptyRepository(resolve(repositoryPath))
      repository.error = firstLine(error instanceof Error ? error.message : String(error), 'repository scan failed')
      return repository
    }
  }, signal)

  signal?.throwIfAborted()
  repositories.sort(compareRepositories)

  return {
    root: absoluteRoot,
    checkedAt: new Date().toISOString(),
    repositoryCount: repositories.length,
    repositories,
  }
}
