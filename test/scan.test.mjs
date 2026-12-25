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

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import {
  parseCommits,
  parseStatus,
  scanRepositories,
} from '../scan.js'

const execFileAsync = promisify(execFile)
const GIT_AUTHOR = {
  name: 'Dashboard Test',
  email: 'dashboard-test@example.invalid',
}

async function git(cwd, args) {
  const { stdout, stderr } = await execFileAsync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    maxBuffer: 8 * 1024 * 1024,
  })
  return { stdout, stderr }
}

async function commit(cwd, message) {
  await git(cwd, [
    '-c', `user.name=${GIT_AUTHOR.name}`,
    '-c', `user.email=${GIT_AUTHOR.email}`,
    '-c', 'commit.gpgsign=false',
    'commit', '-m', message,
  ])
}

async function initRepo(directory, branch = 'main') {
  await mkdir(directory, { recursive: true })
  await git(directory, ['init', '-b', branch])
  await writeFile(join(directory, 'tracked.txt'), 'initial\n')
  await mkdir(join(directory, 'subdir'), { recursive: true })
  await writeFile(join(directory, 'subdir', 'nested.txt'), 'nested\n')
  await git(directory, ['add', '.'])
  await commit(directory, 'initial commit')
}

test('parseStatus keeps rename pairing, staged/unstaged state, and untracked files', () => {
  const output = [
    ' M tracked.txt',
    'A  staged.txt',
    'R  renamed.txt',
    'old.txt',
    '?? new file.txt',
    'UU conflict.txt',
    '',
  ].join('\0')
  const files = parseStatus(output)
  assert.equal(files.length, 5)

  const tracked = files.find(file => file.path === 'tracked.txt')
  assert.equal(tracked.indexStatus, ' ')
  assert.equal(tracked.worktreeStatus, 'M')
  assert.equal(tracked.staged, false)
  assert.equal(tracked.unstaged, true)

  const staged = files.find(file => file.path === 'staged.txt')
  assert.equal(staged.indexStatus, 'A')
  assert.equal(staged.worktreeStatus, ' ')
  assert.equal(staged.staged, true)
  assert.equal(staged.unstaged, false)

  const renamed = files.find(file => file.path === 'renamed.txt')
  assert.equal(renamed.originalPath, 'old.txt')
  assert.equal(renamed.indexStatus, 'R')
  assert.equal(renamed.staged, true)

  const untracked = files.find(file => file.path === 'new file.txt')
  assert.equal(untracked.untracked, true)
  assert.equal(untracked.staged, false)
  assert.equal(untracked.unstaged, false)

  const conflicted = files.find(file => file.path === 'conflict.txt')
  assert.equal(conflicted.conflicted, true)
  assert.equal(conflicted.staged, false)
  assert.equal(conflicted.unstaged, false)
})

test('parseCommits keeps NUL-separated fields and honors its limit', () => {
  const output = [
    ['a'.repeat(40), 'aaaaaaa', 'first', 'Author', '2026-01-01T00:00:00+08:00', '2026-01-01T00:00:00+08:00'].join('\0'),
    ['b'.repeat(40), 'bbbbbbb', 'second', 'Author', '2026-01-02T00:00:00+08:00', '2026-01-02T00:00:00+08:00'].join('\0'),
    '',
  ].join('\n')
  const commits = parseCommits(output, 1)
  assert.equal(commits.length, 1)
  assert.equal(commits[0].short, 'aaaaaaa')
  assert.equal(commits[0].subject, 'first')
  assert.equal(commits[0].authoredAt, '2026-01-01T00:00:00+08:00')
})

test('scanRepositories discovers nested, node_modules, worktree, empty, detached, and broken entries', async (t) => {
  const container = await mkdtemp(join(tmpdir(), 'local-git-board-test-'))
  t.after(async () => {
    await rm(container, { recursive: true, force: true })
  })
  const root = join(container, 'coding')
  await mkdir(root, { recursive: true })

  const repoA = join(root, 'repo-a')
  await initRepo(repoA)
  await writeFile(join(repoA, 'old.txt'), 'old\n')
  await git(repoA, ['add', 'old.txt'])
  await commit(repoA, 'add old file')

  const bare = join(container, 'remote.git')
  await mkdir(bare, { recursive: true })
  await git(bare, ['init', '--bare', '-b', 'main'])
  await git(repoA, ['remote', 'add', 'origin', bare])
  await git(repoA, ['push', '-u', 'origin', 'main'])

  const clone = join(container, 'clone')
  await git(container, ['clone', bare, clone])
  await writeFile(join(clone, 'remote-only.txt'), 'remote\n')
  await git(clone, ['add', 'remote-only.txt'])
  await commit(clone, 'remote commit')
  await git(clone, ['push'])
  await git(repoA, ['fetch', 'origin'])

  await writeFile(join(repoA, 'local-only.txt'), 'local\n')
  await git(repoA, ['add', 'local-only.txt'])
  await commit(repoA, 'local commit')
  await writeFile(join(repoA, 'tracked.txt'), 'changed\n')
  await writeFile(join(repoA, 'staged.txt'), 'staged\n')
  await git(repoA, ['add', 'staged.txt'])
  await git(repoA, ['mv', 'old.txt', 'renamed.txt'])
  await writeFile(join(repoA, 'new.txt'), 'untracked\n')

  const pushedRepo = join(root, 'pushed-repo')
  await git(container, ['clone', bare, pushedRepo])
  const committedRepo = join(root, 'committed-repo')
  await git(container, ['clone', bare, committedRepo])
  await writeFile(join(committedRepo, 'ahead.txt'), 'ahead\n')
  await git(committedRepo, ['add', 'ahead.txt'])
  await commit(committedRepo, 'unpushed commit')

  const outer = join(root, 'outer-repo')
  await initRepo(outer)
  const nested = join(outer, 'nested-repo')
  await initRepo(nested)
  await git(outer, ['worktree', 'add', join(root, 'worktree-repo'), '-b', 'worktree-branch'])

  const empty = join(root, 'empty-repo')
  await mkdir(empty)
  await git(empty, ['init', '-b', 'trunk'])

  const detached = join(root, 'detached-repo')
  await initRepo(detached)
  await writeFile(join(detached, 'second.txt'), 'second\n')
  await git(detached, ['add', 'second.txt'])
  await commit(detached, 'second commit')
  await git(detached, ['checkout', '--detach', 'HEAD~1'])

  const dependency = join(root, 'node_modules', 'dependency-repo')
  await initRepo(dependency)

  const broken = join(root, 'broken-repo')
  await mkdir(join(broken, '.git'), { recursive: true })

  await symlink(repoA, join(root, 'link-to-repo'), 'dir')

  const result = await scanRepositories({ root, recentCommitLimit: 3 })
  const byRelativePath = new Map(result.repositories.map(repo => [relative(root, repo.path), repo]))
  assert.equal(result.root, root)
  assert.ok(Number.isFinite(Date.parse(result.checkedAt)))
  assert.equal(result.repositoryCount, 10)
  assert.deepEqual(
    [...byRelativePath.keys()].sort(),
    [
      'broken-repo',
      'committed-repo',
      'detached-repo',
      'empty-repo',
      'node_modules/dependency-repo',
      'outer-repo',
      'outer-repo/nested-repo',
      'pushed-repo',
      'repo-a',
      'worktree-repo',
    ].sort(),
  )

  const mainRepo = byRelativePath.get('repo-a')
  assert.equal(mainRepo.branch, 'main')
  assert.equal(mainRepo.detached, false)
  assert.equal(mainRepo.unborn, false)
  assert.equal(mainRepo.upstream, 'origin/main')
  assert.equal(mainRepo.ahead, 1)
  assert.equal(mainRepo.behind, 1)
  assert.equal(mainRepo.changes.clean, false)
  assert.equal(mainRepo.changes.fileCount, 4)
  assert.equal(mainRepo.changes.stagedCount, 2)
  assert.equal(mainRepo.changes.unstagedCount, 1)
  assert.equal(mainRepo.changes.untrackedCount, 1)
  assert.equal(mainRepo.changes.conflictedCount, 0)
  assert.equal(mainRepo.commits.length, 3)
  assert.equal(mainRepo.commits[0].subject, 'local commit')
  assert.equal(typeof mainRepo.lastModifiedAt, 'string')
  assert.ok(Number.isFinite(Date.parse(mainRepo.lastModifiedAt)))
  assert.equal(mainRepo.commitsError, null)

  const renamed = mainRepo.changes.files.find(file => file.path === 'renamed.txt')
  assert.equal(renamed.originalPath, 'old.txt')
  const staged = mainRepo.changes.files.find(file => file.path === 'staged.txt')
  assert.equal(staged.indexStatus, 'A')
  const untracked = mainRepo.changes.files.find(file => file.path === 'new.txt')
  assert.equal(untracked.untracked, true)

  const pushedRepoResult = byRelativePath.get('pushed-repo')
  assert.equal(pushedRepoResult.changes.clean, true)
  assert.equal(pushedRepoResult.upstream, 'origin/main')
  assert.equal(pushedRepoResult.ahead, 0)
  assert.equal(pushedRepoResult.behind, 0)

  const committedRepoResult = byRelativePath.get('committed-repo')
  assert.equal(committedRepoResult.changes.clean, true)
  assert.equal(committedRepoResult.upstream, 'origin/main')
  assert.equal(committedRepoResult.ahead, 1)

  const outerRepo = byRelativePath.get('outer-repo')
  // Git reports a nested repository as one untracked directory in its parent.
  assert.equal(outerRepo.changes.clean, false)
  assert.equal(outerRepo.changes.untrackedCount, 1)
  const nestedRepo = byRelativePath.get('outer-repo/nested-repo')
  assert.equal(nestedRepo.branch, 'main')
  assert.equal(nestedRepo.changes.clean, true)

  const worktreeRepo = byRelativePath.get('worktree-repo')
  assert.equal(worktreeRepo.branch, 'worktree-branch')
  assert.equal(worktreeRepo.detached, false)
  assert.equal(worktreeRepo.changes.clean, true)

  const emptyRepo = byRelativePath.get('empty-repo')
  assert.equal(emptyRepo.branch, 'trunk')
  assert.equal(emptyRepo.unborn, true)
  assert.equal(emptyRepo.head, null)
  assert.equal(emptyRepo.commits.length, 0)
  assert.equal(emptyRepo.changes.clean, true)

  const detachedRepo = byRelativePath.get('detached-repo')
  assert.equal(detachedRepo.branch, null)
  assert.equal(detachedRepo.detached, true)
  assert.equal(detachedRepo.unborn, false)
  assert.equal(typeof detachedRepo.head, 'string')

  const dependencyRepo = byRelativePath.get('node_modules/dependency-repo')
  assert.equal(dependencyRepo.branch, 'main')
  assert.equal(dependencyRepo.changes.clean, true)

  const brokenRepo = byRelativePath.get('broken-repo')
  assert.equal(typeof brokenRepo.changes.error, 'string')
  assert.equal(brokenRepo.changes.clean, true)

  assert.equal(byRelativePath.has('link-to-repo'), false)
  assert.equal(byRelativePath.has('../remote.git'), false)
  assert.equal(byRelativePath.has('../clone'), false)

  const statusRank = repo => (
    repo.error || repo.changes.error ? 3
      : repo.changes.clean ? (repo.upstream && repo.ahead === 0 ? 2 : 1) : 0
  )
  assert.ok(result.repositories.some(repo => statusRank(repo) === 0))
  assert.ok(result.repositories.some(repo => statusRank(repo) === 1))
  assert.ok(result.repositories.some(repo => statusRank(repo) === 2))
  assert.equal(statusRank(result.repositories[result.repositories.length - 1]), 3)
  for (let index = 0; index + 1 < result.repositories.length; index += 1) {
    const current = result.repositories[index]
    const next = result.repositories[index + 1]
    assert.ok(
      statusRank(current) <= statusRank(next),
      'changed work trees sort first, then committed but unpushed, pushed, and unreadable repositories',
    )
    if (statusRank(current) === statusRank(next)) {
      const currentTime = current.lastModifiedAt === null ? 0 : Date.parse(current.lastModifiedAt)
      const nextTime = next.lastModifiedAt === null ? 0 : Date.parse(next.lastModifiedAt)
      assert.ok(
        currentTime >= nextTime,
        'repositories in the same status group are sorted by last modification',
      )
    }
  }
  assert.equal(result.repositories[0].changes.clean, false)
  assert.equal(result.repositories[result.repositories.length - 1].path, broken)
})

test('scanRepositories rejects a missing root and an aborted signal', async (t) => {
  const container = await mkdtemp(join(tmpdir(), 'local-git-board-root-'))
  t.after(async () => {
    await rm(container, { recursive: true, force: true })
  })
  await assert.rejects(
    scanRepositories({ root: join(container, 'missing') }),
    /scan root is unavailable/,
  )
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    scanRepositories({ root: container, signal: controller.signal }),
    error => error.name === 'AbortError',
  )
})
