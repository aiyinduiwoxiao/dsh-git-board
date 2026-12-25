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
(function () {
  'use strict'

  var PACKAGE_NAME = '@dsh-local/view-c2a24130-5b33-4b7a-b593-a69ffa893d44'
  var PANEL_ID = PACKAGE_NAME + ':local-git-board'
  var NS = 'localGitBoard'
  var CHANNEL = '/local-git-board'
  var DEFAULT_ROOT = '/home/aaa/coding'
  var STYLE_ATTRIBUTE = 'data-local-git-board-style'
  var FILTER_EVENT = 'dsh-local-git-board:filter'
  var ROOT_CHANGE_EVENT = 'dsh-local-git-board:root-changed'

  /**
   * Turn a thrown RPC or session failure into the text shown beside the action.
   * @param {unknown} error - rejected value.
   * @returns {string} readable failure text.
   */
  function errorMessage(error) {
    if (error === undefined || error === null) return ''
    if (typeof error === 'string') return error
    var source = error.rpcError || error
    var code = source && source.code ? String(source.code) : ''
    var message = source && source.message
      ? String(source.message)
      : (error.message ? String(error.message) : '')
    if (code && message) return code + ': ' + message
    if (message) return message
    if (code) return code
    return String(error)
  }

  /**
   * Turn one failed Remote result into an Error that also carries its code.
   * @param {unknown} result - Remote result envelope.
   * @param {string} fallback - fallback message.
   * @returns {Error} error carrying the Remote code and failure.
   */
  function remoteFailure(result, fallback) {
    var failure = result && result.error
    var message = failure && failure.message ? String(failure.message) : fallback
    var error = new Error(message)
    if (failure && failure.code) error.code = String(failure.code)
    error.rpcError = failure
    return error
  }

  /**
   * Call the plugin's authenticated Host channel and unwrap the Value.
   * @param {object} connection - Client connection service.
   * @param {string} endpoint - channel endpoint.
   * @param {unknown} payload - request payload.
   * @param {AbortSignal | undefined} signal - cancellation.
   * @returns {Promise<unknown>} decoded value.
   */
  function callHost(connection, endpoint, payload, signal) {
    if (!connection || !connection.rpc || typeof connection.rpc.call !== 'function') {
      return Promise.reject(new Error('connection RPC is unavailable'))
    }
    return Promise.resolve(connection.rpc.call(CHANNEL, endpoint, payload, signal)).then(function (result) {
      if (!result || result.ok !== true) {
        var failure = result && result.error
        var message = failure
          ? ((failure.code ? failure.code + ': ' : '') + (failure.message || ''))
          : 'RPC failed'
        throw new Error(message)
      }
      return result.value
    })
  }

  window.__ModuleLoader__.load({
    id: PACKAGE_NAME,
    factory: function (require) {
      var React = require('react')
      var h = React.createElement

      var workspaceFilterValue = null
      var workspaceFilterListeners = []

      function sameWorkspaceFilter(left, right) {
        if (left === right) return true
        if (!left || !right) return false
        return left.path === right.path && left.title === right.title
      }

      function repositoryWithinWorkspace(repositoryPath, workspacePath) {
        if (typeof repositoryPath !== 'string' || typeof workspacePath !== 'string' || workspacePath === '') {
          return false
        }
        var base = workspacePath.replace(/[\\/]+$/, '')
        if (base === '') {
          return repositoryPath.charAt(0) === '/' || repositoryPath.charAt(0) === '\\'
        }
        return repositoryPath === base
          || repositoryPath.indexOf(base + '/') === 0
          || repositoryPath.indexOf(base + '\\') === 0
      }

      var workspaceFilterStore = {
        getSnapshot: function () { return workspaceFilterValue },
        subscribe: function (listener) {
          workspaceFilterListeners.push(listener)
          return function () {
            var index = workspaceFilterListeners.indexOf(listener)
            if (index !== -1) workspaceFilterListeners.splice(index, 1)
          }
        },
        set: function (next) {
          var normalized = null
          if (next && typeof next.path === 'string' && next.path !== '') {
            normalized = {
              path: next.path,
              title: typeof next.title === 'string' ? next.title : '',
            }
          }
          if (sameWorkspaceFilter(workspaceFilterValue, normalized)) return
          workspaceFilterValue = normalized
          var listeners = workspaceFilterListeners.slice()
          for (var i = 0; i < listeners.length; i += 1) {
            try { listeners[i]() } catch (_error) { /* listener isolation */ }
          }
        },
      }

      var zh = {
        'panel.title': 'Git看板',
        'subtitle': '只读查看 {root} 下的 Git 仓库',
        'readonly': '只读',
        'back': '返回会话',
        'refresh': '刷新',
        'refreshing': '扫描中…',
        'currentTime': '当前时间',
        'lastCheck': '最近检查',
        'lastCheckNone': '尚未检查',
        'scanning': '扫描中…',
        'loading': '正在扫描 {root} 下的 Git 仓库…',
        'scanError': '扫描失败：{message}',
        'stale': '刷新失败：{message}。仍显示 {time} 的检查结果。',
        'retry': '重试',
        'summary.total': '共 {count} 个仓库',
        'summary.totalFiltered': '当前筛选内共 {count} 个仓库',
        'summary.dirty': '有改动（含未跟踪）的仓库 {count} 个',
        'summary.tracking': '有领先或落后 {count} 个',
        'summary.errors': '读取失败 {count} 个',
        'sortNote': '默认按状态排序：有改动（含未跟踪）的仓库在前，其后是尚未确认已推送的仓库（含未设置上游、无法比较或尚无提交），再后是已推送的仓库，仓库或工作区状态无法读取的排在最后；同组按最后改动时间从新到旧。',
        'group.changed': '有改动（含未跟踪）',
        'group.unpushed': '尚未确认已推送（含未设置上游、无法比较或尚无提交）',
        'group.pushed': '已推送',
        'group.error': '读取失败',
        'empty.title': '没有找到 Git 仓库',
        'empty.body': '在 {root} 下没有找到带 .git 的目录。添加仓库后点击「刷新」。',
        'empty.filteredTitle': '该工作区下没有 Git 仓库',
        'empty.filteredBody': '当前只查看 {workspace}。点击「显示全部」查看 {root} 下的全部仓库。',
        'filter.current': '筛选：{workspace}',
        'filter.clear': '显示全部',
        'settings.open': '目录设置',
        'settings.title': '扫描目录',
        'settings.close': '关闭',
        'settings.description': 'Git看板会递归扫描这个目录下的 Git 仓库；会话看板的工作区 Git 链接也使用同一个目录。',
        'settings.rootLabel': '目录',
        'settings.placeholder': '绝对路径，例如 /home/aaa/coding',
        'settings.choose': '选择目录…',
        'settings.choosing': '正在打开目录选择器…',
        'settings.defaultHint': '默认：{root}',
        'settings.reset': '恢复默认',
        'settings.cancel': '取消',
        'settings.save': '保存',
        'settings.saving': '正在保存…',
        'settings.required': '请输入目录的绝对路径。',
        'settings.loading': '正在读取目录设置…',
        'settings.loadError': '读取目录设置失败：{message}',
        'settings.retry': '重试',
        'settings.saveError': '保存目录设置失败：{message}',
        'settings.pickError': '打开目录选择器失败：{message}',
        'settings.pickerUnavailable': '当前环境不能打开系统目录选择器，请直接输入目录的绝对路径。',
        'repo.dirty': '{count} 个文件有改动',
        'repo.clean': '工作区干净',
        'repo.errorBadge': '读取失败',
        'repo.toggleLabel': '仓库 {name}（{path}）',
        'repo.branch': '当前分支',
        'repo.branchDetached': '游离 HEAD @ {head}',
        'repo.branchUnborn': '{branch}（尚无提交）',
        'repo.branchUnknown': '未知',
        'repo.noUpstream': '未设置上游',
        'repo.tracking': '领先 / 落后',
        'repo.trackingClean': '领先 {ahead}，落后 {behind}（与 {upstream} 同步）',
        'repo.trackingValue': '领先 {ahead}，落后 {behind}（{upstream}）',
        'repo.trackingUnavailable': '无法与 {upstream} 比较',
        'repo.lastModified': '最后改动',
        'repo.lastModifiedHint': '取最近提交、有改动的文件和仓库目录时间中最晚者。',
        'repo.changes': '改动（含未跟踪）',
        'repo.changesClean': '工作区干净',
        'repo.changesSummary': '共 {count} 个文件（暂存 {staged} · 未暂存 {unstaged} · 未跟踪 {untracked} · 冲突 {conflicted}）',
        'repo.changesError': '读取工作区状态失败：{message}',
        'repo.commits': '最近提交',
        'repo.commitsEmpty': '暂无提交',
        'repo.commitsError': '读取提交历史失败：{message}',
        'repo.errorTitle': '读取仓库失败',
        'file.untracked': '未跟踪',
        'file.indexStatus': '暂存：{status}',
        'file.worktreeStatus': '工作区：{status}',
        'file.conflicted': '合并冲突',
        'letter.M': '修改',
        'letter.A': '新增',
        'letter.D': '删除',
        'letter.R': '重命名',
        'letter.C': '复制',
        'letter.U': '冲突',
        'letter.T': '类型变更',
        'letter.?': '未跟踪',
        'letter.!': '忽略',
        'separator': '；',
        'time.locale': 'zh-CN',
        'readonlyNote': '只读：只执行 git status、git log、git rev-list 等查询，不 fetch、不 pull、不 push、不写入仓库；不跟随符号链接；领先/落后基于本地远程跟踪引用。',
      }

      var en = {
        'panel.title': 'Git board',
        'subtitle': 'Read-only view of Git repositories under {root}',
        'readonly': 'Read-only',
        'back': 'Back to conversation',
        'refresh': 'Refresh',
        'refreshing': 'Scanning…',
        'currentTime': 'Current time',
        'lastCheck': 'Last check',
        'lastCheckNone': 'Not checked yet',
        'scanning': 'Scanning…',
        'loading': 'Scanning Git repositories under {root}…',
        'scanError': 'Scan failed: {message}',
        'stale': 'Refresh failed: {message}. Showing results from {time}.',
        'retry': 'Retry',
        'summary.total': '{count} repositories',
        'summary.totalFiltered': '{count} repositories in the current filter',
        'summary.dirty': '{count} repositories with changes (including untracked)',
        'summary.tracking': '{count} ahead or behind',
        'summary.errors': '{count} unreadable',
        'sortNote': 'Sorted by state: repositories with changes (including untracked) first, then repositories not confirmed as pushed (including no upstream, an unusable comparison, or no commits yet), then pushed repositories, and repositories whose repository or working-tree state could not be read last; within each group, newest last modification first.',
        'group.changed': 'Changes (including untracked)',
        'group.unpushed': 'Not confirmed as pushed (including no upstream, an unusable comparison, or no commits yet)',
        'group.pushed': 'Pushed',
        'group.error': 'Unreadable',
        'empty.title': 'No Git repositories found',
        'empty.body': 'No directories with .git were found under {root}. Add a repository, then select Refresh.',
        'empty.filteredTitle': 'No Git repositories in this workspace',
        'empty.filteredBody': 'Showing only {workspace}. Select Show all to view every repository under {root}.',
        'filter.current': 'Filter: {workspace}',
        'filter.clear': 'Show all',
        'settings.open': 'Directory settings',
        'settings.title': 'Scan directory',
        'settings.close': 'Close',
        'settings.description': 'Git board recursively scans this directory for Git repositories. The workspace Git links in Session board use the same directory.',
        'settings.rootLabel': 'Directory',
        'settings.placeholder': 'Absolute path, for example /home/aaa/coding',
        'settings.choose': 'Choose directory…',
        'settings.choosing': 'Opening the directory picker…',
        'settings.defaultHint': 'Default: {root}',
        'settings.reset': 'Reset to default',
        'settings.cancel': 'Cancel',
        'settings.save': 'Save',
        'settings.saving': 'Saving…',
        'settings.required': 'Enter an absolute directory path.',
        'settings.loading': 'Reading the directory setting…',
        'settings.loadError': 'Could not read the directory setting: {message}',
        'settings.retry': 'Retry',
        'settings.saveError': 'Could not save the directory setting: {message}',
        'settings.pickError': 'Could not open the directory picker: {message}',
        'settings.pickerUnavailable': 'The system directory picker is not available in this environment. Enter an absolute directory path instead.',
        'repo.dirty': '{count} files with changes',
        'repo.clean': 'Clean working tree',
        'repo.errorBadge': 'Unreadable',
        'repo.toggleLabel': 'Repository {name} ({path})',
        'repo.branch': 'Current branch',
        'repo.branchDetached': 'Detached HEAD @ {head}',
        'repo.branchUnborn': '{branch} (no commits yet)',
        'repo.branchUnknown': 'Unknown',
        'repo.noUpstream': 'No upstream configured',
        'repo.tracking': 'Ahead / behind',
        'repo.trackingClean': 'Ahead {ahead}, behind {behind} (in sync with {upstream})',
        'repo.trackingValue': 'Ahead {ahead}, behind {behind} ({upstream})',
        'repo.trackingUnavailable': 'Cannot compare with {upstream}',
        'repo.lastModified': 'Last modified',
        'repo.lastModifiedHint': 'Latest of the last commit, mtimes of changed files, and the repository directory mtime.',
        'repo.changes': 'Changes (including untracked)',
        'repo.changesClean': 'Working tree is clean',
        'repo.changesSummary': '{count} files (staged {staged} · unstaged {unstaged} · untracked {untracked} · conflicted {conflicted})',
        'repo.changesError': 'Could not read working-tree status: {message}',
        'repo.commits': 'Recent commits',
        'repo.commitsEmpty': 'No commits yet',
        'repo.commitsError': 'Could not read commit history: {message}',
        'repo.errorTitle': 'Could not read this repository',
        'file.untracked': 'Untracked',
        'file.indexStatus': 'Staged: {status}',
        'file.worktreeStatus': 'Working tree: {status}',
        'file.conflicted': 'Merge conflict',
        'letter.M': 'Modified',
        'letter.A': 'Added',
        'letter.D': 'Deleted',
        'letter.R': 'Renamed',
        'letter.C': 'Copied',
        'letter.U': 'Conflicted',
        'letter.T': 'Type changed',
        'letter.?': 'Untracked',
        'letter.!': 'Ignored',
        'separator': '; ',
        'time.locale': 'en-US',
        'readonlyNote': 'Read-only: only git status, git log, and git rev-list queries run; nothing is fetched, pulled, pushed, or written. Symlinks are not followed, and ahead/behind counts use local remote-tracking refs.',
      }

      /**
       * Format one timestamp in the active UI locale.
       * @param {unknown} value - Date, timestamp, or ISO string.
       * @param {string} locale - locale identifier.
       * @param {boolean} withSeconds - include seconds.
       * @returns {string} localized date and time.
       */
      function formatDateTime(value, locale, withSeconds) {
        var date = value instanceof Date ? value : new Date(value)
        if (Number.isNaN(date.getTime())) return '—'
        var options = {
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }
        if (withSeconds) options.second = '2-digit'
        try {
          return new Intl.DateTimeFormat(locale || undefined, options).format(date)
        } catch (_error) {
          return date.toISOString()
        }
      }

      /**
       * @param {unknown} value - date-like value.
       * @returns {string | undefined} machine-readable timestamp.
       */
      function dateTimeValue(value) {
        var date = value instanceof Date ? value : new Date(value)
        return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
      }

      /**
       * @param {string} code - one Git status letter.
       * @param {Function} t - namespace translator.
       * @returns {string} localized status word.
       */
      function letterLabel(code, t) {
        var key = 'letter.' + code
        var label = t(key)
        return label === key ? code : label
      }

      /**
       * @param {object} repo - repository row.
       * @param {Function} t - namespace translator.
       * @returns {string} readable branch state.
       */
      function branchLabel(repo, t) {
        if (repo.branch) {
          return repo.unborn
            ? t('repo.branchUnborn', { branch: repo.branch })
            : repo.branch
        }
        if (repo.detached && repo.head) return t('repo.branchDetached', { head: repo.head })
        return t('repo.branchUnknown')
      }

      /**
       * @param {object} repo - repository row.
       * @param {Function} t - namespace translator.
       * @returns {string} upstream comparison.
       */
      function trackingLabel(repo, t) {
        if (!repo.upstream) return t('repo.noUpstream')
        if (repo.ahead === null || repo.ahead === undefined
          || repo.behind === null || repo.behind === undefined) {
          return t('repo.trackingUnavailable', { upstream: repo.upstream })
        }
        if (repo.ahead === 0 && repo.behind === 0) {
          return t('repo.trackingClean', {
            ahead: repo.ahead,
            behind: repo.behind,
            upstream: repo.upstream,
          })
        }
        return t('repo.trackingValue', {
          ahead: repo.ahead,
          behind: repo.behind,
          upstream: repo.upstream,
        })
      }

      /**
       * @param {object} repo - repository row.
       * @param {Function} t - namespace translator.
       * @returns {string} working-tree summary.
       */
      function changesSummary(repo, t) {
        if (repo.changes.error) {
          return t('repo.changesError', { message: repo.changes.error })
        }
        if (repo.changes.clean) return t('repo.changesClean')
        return t('repo.changesSummary', {
          count: repo.changes.fileCount,
          staged: repo.changes.stagedCount,
          unstaged: repo.changes.unstagedCount,
          untracked: repo.changes.untrackedCount,
          conflicted: repo.changes.conflictedCount,
        })
      }

      /**
       * @param {object} file - changed-file record.
       * @returns {string} visual tone for its two-letter code.
       */
      function fileKind(file) {
        if (file.untracked) return 'untracked'
        if (file.conflicted) return 'conflict'
        if (file.indexStatus !== ' ' && file.worktreeStatus !== ' ') return 'both'
        if (file.indexStatus !== ' ') return 'staged'
        return 'unstaged'
      }

      /**
       * @param {object} file - changed-file record.
       * @param {Function} t - namespace translator.
       * @returns {string} accessible status description.
       */
      function fileStatusDescription(file, t) {
        if (file.untracked) return t('file.untracked')
        if (file.conflicted) return t('file.conflicted')
        var parts = []
        if (file.indexStatus !== ' ') {
          parts.push(t('file.indexStatus', { status: letterLabel(file.indexStatus, t) }))
        }
        if (file.worktreeStatus !== ' ') {
          parts.push(t('file.worktreeStatus', { status: letterLabel(file.worktreeStatus, t) }))
        }
        return parts.join(t('separator'))
      }

      function ChevronLeftIcon(props) {
        var size = props.size || 14
        return h('svg', {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none',
          'aria-hidden': 'true', focusable: 'false',
        }, h('path', {
          d: 'M10 3.5L5.5 8L10 12.5', stroke: 'currentColor', strokeWidth: 1.5,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
      }

      function ChevronRightIcon() {
        return h('svg', {
          className: 'lgb-repo-chevron',
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          'aria-hidden': 'true', focusable: 'false',
        }, h('path', {
          d: 'M6 3.5L10.5 8L6 12.5', stroke: 'currentColor', strokeWidth: 1.5,
          strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
      }

      function RefreshIcon() {
        return h('svg', {
          width: 14, height: 14, viewBox: '0 0 16 16', fill: 'none',
          'aria-hidden': 'true', focusable: 'false',
        },
        h('path', {
          d: 'M12.8 6.2A5.2 5.2 0 1 0 12.7 9.4', stroke: 'currentColor',
          strokeWidth: 1.5, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M13.1 3.2V6.5H9.8', stroke: 'currentColor',
          strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round',
        }))
      }

      function BoardIcon(props) {
        var size = props.size || 18
        return h('svg', {
          width: size, height: size, viewBox: '0 0 36 36', fill: 'none',
          'aria-hidden': 'true', focusable: 'false',
        },
        h('path', {
          d: 'M10 8V28', stroke: 'currentColor', strokeWidth: 2.6, strokeLinecap: 'round',
        }),
        h('path', {
          d: 'M10 17C14.5 17 17 15.5 20 12', stroke: 'currentColor',
          strokeWidth: 2.6, strokeLinecap: 'round',
        }),
        h('circle', { cx: 10, cy: 7.8, r: 3.1, fill: 'currentColor' }),
        h('circle', { cx: 10, cy: 28.2, r: 3.1, fill: 'currentColor' }),
        h('circle', { cx: 21, cy: 11.6, r: 3.1, fill: 'currentColor' }),
        h('rect', { x: 22, y: 19.5, width: 9, height: 2.8, rx: 1.4, fill: 'currentColor', fillOpacity: 0.72 }),
        h('rect', { x: 22, y: 24.5, width: 6.5, height: 2.8, rx: 1.4, fill: 'currentColor', fillOpacity: 0.5 }))
      }

      function LiveClock(props) {
        var t = props.t
        var locale = t('time.locale')
        var nowState = React.useState(function () { return new Date() })
        var now = nowState[0]
        var setNow = nowState[1]
        React.useEffect(function () {
          var timer = setInterval(function () { setNow(new Date()) }, 1000)
          return function () { clearInterval(timer) }
        }, [])
        return h('time', {
          className: 'lgb-clock-value',
          dateTime: now.toISOString(),
        }, formatDateTime(now, locale, true))
      }

      /**
       * One repository row with its read-only status.
       * @param {object} props - repository, translator, and expansion controls.
       * @returns {object} React element.
       */
      function RepositoryCard(props) {
        var repo = props.repo
        var t = props.t
        var locale = t('time.locale')
        var expanded = props.expanded
        var onToggle = props.onToggle
        var id = React.useId()
        var bodyId = 'lgb-repo-' + id
        var headingId = 'lgb-repo-heading-' + id

        var hasError = Boolean(repo.error || repo.changes.error || repo.commitsError)
        var badgeTone = hasError ? 'error' : (repo.changes.fileCount > 0 ? 'warn' : 'success')
        var badgeText = hasError
          ? t('repo.errorBadge')
          : (repo.changes.fileCount > 0
            ? t('repo.dirty', { count: repo.changes.fileCount })
            : t('repo.clean'))

        function renderFiles() {
          if (repo.changes.files.length === 0) return null
          return h('ul', {
            className: 'lgb-files',
            tabIndex: 0,
            'aria-label': t('repo.changes'),
          }, repo.changes.files.map(function (file) {
            var description = fileStatusDescription(file, t)
            var code = file.indexStatus + file.worktreeStatus
            var key = [
              file.indexStatus,
              file.worktreeStatus,
              file.originalPath || '',
              file.path,
            ].join(':')
            return h('li', {
              key: key,
              className: 'lgb-file',
              'aria-label': description + ': ' + file.path,
            },
            h('code', {
              className: 'lgb-file-code',
              'data-kind': fileKind(file),
              title: description,
              'aria-hidden': 'true',
            }, code),
            h('span', { className: 'lgb-file-path', title: file.path },
              file.originalPath
                ? h(React.Fragment, null,
                  h('span', { className: 'lgb-file-original' }, file.originalPath),
                  ' → ',
                  file.path)
                : file.path))
          }))
        }

        var content = h(React.Fragment, null,
          h('div', { className: 'lgb-card-head' },
            h('div', { className: 'lgb-repo-main' },
              h('div', { className: 'lgb-repo-name-row' },
                h('span', { className: 'lgb-badge', 'data-tone': badgeTone },
                  h('span', { className: 'lgb-dot', 'aria-hidden': 'true' }),
                  badgeText)),
              h('p', { className: 'lgb-repo-path', title: repo.path }, repo.path))),

          repo.error
            ? h('div', { className: 'lgb-notice', 'data-tone': 'error', role: 'alert' },
              h('div', { className: 'lgb-notice-body' },
                h('strong', { className: 'lgb-notice-title' }, t('repo.errorTitle')),
                h('span', { className: 'lgb-notice-text' }, repo.error)))
            : null,

          repo.error ? null : h('div', { className: 'lgb-meta-grid' },
            h('div', { className: 'lgb-meta-item' },
              h('span', { className: 'lgb-meta-label' }, t('repo.branch')),
              h('span', { className: 'lgb-meta-value' }, branchLabel(repo, t))),
            h('div', { className: 'lgb-meta-item' },
              h('span', { className: 'lgb-meta-label' }, t('repo.tracking')),
              h('span', { className: 'lgb-meta-value' }, trackingLabel(repo, t))),
            h('div', { className: 'lgb-meta-item' },
              h('span', { className: 'lgb-meta-label' }, t('repo.lastModified')),
              h('span', {
                className: 'lgb-meta-value',
                title: t('repo.lastModifiedHint'),
              }, formatDateTime(repo.lastModifiedAt, locale, true)))),

          repo.error ? null : h(React.Fragment, null,
            h('section', { className: 'lgb-section', 'aria-label': t('repo.changes') },
              h('div', { className: 'lgb-section-head' },
                h('h3', { className: 'lgb-section-title' }, t('repo.changes')),
                h('span', { className: 'lgb-section-meta' }, changesSummary(repo, t))),
              renderFiles()),

            h('section', { className: 'lgb-section', 'aria-label': t('repo.commits') },
              h('div', { className: 'lgb-section-head' },
                h('h3', { className: 'lgb-section-title' }, t('repo.commits'))),
              repo.commitsError
                ? h('p', { className: 'lgb-empty' },
                  t('repo.commitsError', { message: repo.commitsError }))
                : repo.commits.length === 0
                  ? h('p', { className: 'lgb-empty' }, t('repo.commitsEmpty'))
                  : h('ul', { className: 'lgb-commits' }, repo.commits.map(function (commit) {
                    return h('li', { className: 'lgb-commit', key: commit.hash },
                      h('code', { className: 'lgb-hash', title: commit.hash }, commit.short),
                      h('div', { className: 'lgb-commit-body' },
                        h('div', { className: 'lgb-commit-subject' }, commit.subject),
                        h('div', { className: 'lgb-commit-meta' },
                          commit.author,
                          ' · ',
                          h('time', {
                            dateTime: dateTimeValue(commit.authoredAt),
                            title: commit.authoredAt || '',
                          }, formatDateTime(commit.authoredAt, locale, false)))))
                  })))))

        return h('article', {
          className: 'lgb-card',
          'data-expanded': expanded ? 'true' : 'false',
          'aria-labelledby': headingId,
        },
        h('h2', { className: 'lgb-repo-heading' },
          h('button', {
            id: headingId,
            type: 'button',
            className: 'lgb-repo-toggle',
            'aria-expanded': expanded,
            'aria-controls': expanded ? bodyId : undefined,
            'aria-label': t('repo.toggleLabel', {
              name: repo.name || repo.path,
              path: repo.path,
            }),
            title: repo.path,
            onClick: function () { onToggle(repo.path) },
          },
          h(ChevronRightIcon),
          h('span', { className: 'lgb-repo-name' }, repo.name || repo.path))),
        expanded ? h('div', { id: bodyId, className: 'lgb-card-body' }, content) : null)
      }

      /**
       * Default repository order: changed work trees first, then clean
       * repositories not confirmed pushed (including those with no upstream,
       * an unusable comparison, or no commits yet), then clean repositories
       * whose commits are pushed, and unreadable repositories last. Equal
       * ranks use the newest last-modification time first, then path.
       * @param {object} repo - repository row.
       * @returns {number} sort rank.
       */
      function repositoryStatusRank(repo) {
        if (repo.error || (repo.changes && repo.changes.error)) return 3
        if (repo.changes && repo.changes.clean === false) return 0
        if (repo.upstream && typeof repo.upstream === 'string'
          && typeof repo.ahead === 'number' && repo.ahead === 0) return 2
        return 1
      }

      /**
       * Locale key suffix for one readable status group.
       * @param {number} rank - sort rank.
       * @returns {string} locale key suffix.
       */
      function repositoryStatusGroupKey(rank) {
        if (rank === 0) return 'changed'
        if (rank === 1) return 'unpushed'
        if (rank === 2) return 'pushed'
        return 'error'
      }

      /**
       * @param {object} repo - repository row.
       * @returns {number} last-modification timestamp, or zero when unavailable.
       */
      function repositoryModifiedTime(repo) {
        var time = repo && repo.lastModifiedAt ? Date.parse(repo.lastModifiedAt) : Number.NaN
        return Number.isFinite(time) ? time : 0
      }

      /**
       * @param {object} left - repository row.
       * @param {object} right - repository row.
       * @returns {number} comparison result.
       */
      function compareRepositories(left, right) {
        var rank = repositoryStatusRank(left) - repositoryStatusRank(right)
        if (rank !== 0) return rank
        var time = repositoryModifiedTime(right) - repositoryModifiedTime(left)
        if (time !== 0) return time
        return String(left.path || '').localeCompare(String(right.path || ''), 'zh-Hans-CN')
      }

      /**
       * Main-area dashboard page.
       * @param {object} props - scanner, navigation, and localized copy.
       * @returns {object} React element.
       */
      function LocalGitBoardPage(props) {
        var t = props.t
        var scan = props.scan
        var goBack = props.goBack
        var getSettings = props.getSettings
        var setScanRoot = props.setScanRoot
        var chooseDirectory = props.chooseDirectory
        var locale = t('time.locale')
        var stateValue = React.useState({ phase: 'loading', data: null, error: null })
        var state = stateValue[0]
        var setState = stateValue[1]
        var expandedValue = React.useState({})
        var expandedPaths = expandedValue[0]
        var setExpandedPaths = expandedValue[1]
        var workspaceFilterState = React.useState(function () { return workspaceFilterStore.getSnapshot() })
        var workspaceFilter = workspaceFilterState[0]
        var setWorkspaceFilter = workspaceFilterState[1]
        var autoExpandedFilterRef = React.useRef(null)
        var controllerRef = React.useRef(null)
        var requestRef = React.useRef(0)
        var aliveRef = React.useRef(true)
        var knownRootValue = React.useState(null)
        var knownRoot = knownRootValue[0]
        var setKnownRoot = knownRootValue[1]
        var rootDialogValue = React.useState(false)
        var rootDialogOpen = rootDialogValue[0]
        var setRootDialogOpen = rootDialogValue[1]

        function runScan() {
          if (controllerRef.current) controllerRef.current.abort()
          var controller = new AbortController()
          controllerRef.current = controller
          var request = requestRef.current + 1
          requestRef.current = request
          setState(function (previous) {
            return {
              phase: previous.data ? 'refreshing' : 'loading',
              data: previous.data,
              error: null,
            }
          })
          Promise.resolve()
            .then(function () { return scan(controller.signal) })
            .then(function (value) {
              if (!aliveRef.current || request !== requestRef.current) return
              if (controllerRef.current === controller) controllerRef.current = null
              setState({ phase: 'ready', data: value, error: null })
            }, function (failure) {
              if (!aliveRef.current || request !== requestRef.current) return
              if (controllerRef.current === controller) controllerRef.current = null
              if (failure && (failure.name === 'AbortError' || failure.name === 'TimeoutError')) return
              setState(function (previous) {
                return {
                  phase: previous.data ? 'stale' : 'error',
                  data: previous.data,
                  error: errorMessage(failure),
                }
              })
            })
        }

        function toggleRepository(path) {
          setExpandedPaths(function (previous) {
            var next = Object.assign({}, previous)
            if (next[path] === true) delete next[path]
            else next[path] = true
            return next
          })
        }

        React.useEffect(function () {
          return workspaceFilterStore.subscribe(function () {
            setWorkspaceFilter(workspaceFilterStore.getSnapshot())
          })
        }, [])

        React.useEffect(function () {
          aliveRef.current = true
          runScan()
          return function () {
            aliveRef.current = false
            if (controllerRef.current) controllerRef.current.abort()
            controllerRef.current = null
          }
        }, [])

        React.useEffect(function () {
          var alive = true
          var controller = new AbortController()
          Promise.resolve()
            .then(function () { return getSettings(controller.signal) })
            .then(function (value) {
              if (!alive) return
              if (value && typeof value.root === 'string' && value.root !== '') {
                setKnownRoot(value.root)
              }
            }, function () { /* the scan root and the default remain available */ })
          return function () {
            alive = false
            controller.abort()
          }
        }, [])

        function openRootSettings() {
          setRootDialogOpen(true)
        }

        function closeRootSettings() {
          setRootDialogOpen(false)
        }

        function handleRootSaved(root) {
          setRootDialogOpen(false)
          if (typeof root === 'string' && root !== '') setKnownRoot(root)
          try {
            window.dispatchEvent(new window.CustomEvent(ROOT_CHANGE_EVENT, {
              detail: { root: typeof root === 'string' ? root : '' },
            }))
          } catch (_error) { /* notification for other plugins is optional */ }
          runScan()
        }

        var data = state.data
        var displayRoot = data && typeof data.root === 'string' && data.root !== ''
          ? data.root
          : (knownRoot || DEFAULT_ROOT)
        var allRepositories = data && Array.isArray(data.repositories)
          ? data.repositories.slice().sort(compareRepositories)
          : []
        var filteringWorkspace = !!(workspaceFilter && workspaceFilter.path)
        var repositories = filteringWorkspace
          ? allRepositories.filter(function (repo) {
            return repositoryWithinWorkspace(repo.path, workspaceFilter.path)
          })
          : allRepositories
        React.useEffect(function () {
          var filterPath = workspaceFilter && workspaceFilter.path ? workspaceFilter.path : null
          if (filterPath === null) {
            if (autoExpandedFilterRef.current !== null) {
              autoExpandedFilterRef.current = null
              setExpandedPaths({})
            }
            return
          }
          if (autoExpandedFilterRef.current === filterPath || data === null) return
          var nextExpanded = {}
          for (var repositoryIndex = 0; repositoryIndex < repositories.length; repositoryIndex += 1) {
            nextExpanded[repositories[repositoryIndex].path] = true
          }
          autoExpandedFilterRef.current = filterPath
          setExpandedPaths(nextExpanded)
        }, [workspaceFilter, data])
        var scanning = state.phase === 'loading' || state.phase === 'refreshing'
        var lastCheckText
        if (data && data.checkedAt) {
          lastCheckText = formatDateTime(data.checkedAt, locale, true)
        } else if (scanning) {
          lastCheckText = t('scanning')
        } else {
          lastCheckText = t('lastCheckNone')
        }

        var dirtyCount = 0
        var trackingCount = 0
        var errorCount = 0
        for (var i = 0; i < repositories.length; i += 1) {
          var item = repositories[i]
          if (item.changes && item.changes.fileCount > 0) dirtyCount += 1
          if ((item.ahead !== null && item.ahead !== undefined && item.ahead > 0)
            || (item.behind !== null && item.behind !== undefined && item.behind > 0)) {
            trackingCount += 1
          }
          if (item.error || (item.changes && item.changes.error) || item.commitsError) errorCount += 1
        }

        var body
        if (data === null) {
          body = state.phase === 'error'
            ? h('div', { className: 'lgb-error-state', role: 'alert' },
              h('p', { className: 'lgb-error-title' }, t('scanError', { message: state.error })),
              h('button', {
                type: 'button',
                className: 'lgb-button lgb-button-primary',
                disabled: scanning,
                onClick: runScan,
              }, t('retry')))
            : h('div', { className: 'lgb-loading', role: 'status' },
              h('span', { className: 'lgb-spinner', 'aria-hidden': 'true' }),
              t('loading', { root: displayRoot }))
        } else {
          var summaryChips = [
            h('span', { className: 'lgb-chip', key: 'total' },
              t(filteringWorkspace ? 'summary.totalFiltered' : 'summary.total', {
                count: repositories.length,
              })),
            h('span', { className: 'lgb-chip', key: 'dirty' },
              t('summary.dirty', { count: dirtyCount })),
            h('span', { className: 'lgb-chip', key: 'tracking' },
              t('summary.tracking', { count: trackingCount })),
          ]
          if (errorCount > 0) {
            summaryChips.push(h('span', {
              className: 'lgb-chip',
              'data-tone': 'error',
              key: 'errors',
            }, t('summary.errors', { count: errorCount })))
          }
          body = h(React.Fragment, null,
            state.error
              ? h('div', { className: 'lgb-notice', 'data-tone': 'error', role: 'alert' },
                h('div', { className: 'lgb-notice-body' },
                  h('span', { className: 'lgb-notice-text' },
                    t('stale', {
                      message: state.error,
                      time: formatDateTime(data.checkedAt, locale, true),
                    }))),
                h('button', {
                  type: 'button',
                  className: 'lgb-button lgb-button-ghost',
                  disabled: scanning,
                  onClick: runScan,
                }, t('retry')))
              : null,
            filteringWorkspace
              ? h('div', { className: 'lgb-filter-bar' },
                h('span', { className: 'lgb-filter-text', title: workspaceFilter.path },
                  t('filter.current', {
                    workspace: workspaceFilter.title || workspaceFilter.path,
                  })),
                h('button', {
                  type: 'button',
                  className: 'lgb-filter-clear',
                  onClick: function () { workspaceFilterStore.set(null) },
                }, t('filter.clear')))
              : null,
            h('div', { className: 'lgb-summary' }, summaryChips),
            h('p', { className: 'lgb-sort-note' }, t('sortNote')),
            repositories.length === 0
              ? h('div', { className: 'lgb-empty-card' },
                h('h2', { className: 'lgb-empty-title' },
                  t(filteringWorkspace ? 'empty.filteredTitle' : 'empty.title')),
                h('p', { className: 'lgb-empty-body' },
                  filteringWorkspace
                    ? t('empty.filteredBody', {
                      workspace: workspaceFilter.title || workspaceFilter.path,
                      root: displayRoot,
                    })
                    : t('empty.body', { root: displayRoot })))
              : h('div', { className: 'lgb-cards' }, repositories.reduce(function (rows, repo, index) {
                var rank = repositoryStatusRank(repo)
                var previousRank = index > 0 ? repositoryStatusRank(repositories[index - 1]) : null
                if (index > 0 && previousRank !== rank) {
                  rows.push(h('hr', {
                    key: 'lgb-status-separator:' + repo.path,
                    className: 'lgb-status-separator',
                    'aria-hidden': 'true',
                  }))
                }
                if (index === 0 || previousRank !== rank) {
                  rows.push(h('h2', {
                    key: 'lgb-status-group:' + repo.path,
                    className: 'lgb-sr-only',
                  }, t('group.' + repositoryStatusGroupKey(rank))))
                }
                rows.push(h(RepositoryCard, {
                  key: repo.path,
                  repo: repo,
                  t: t,
                  expanded: expandedPaths[repo.path] === true,
                  onToggle: toggleRepository,
                }))
                return rows
              }, [])))
        }

        return h('div', { className: 'lgb-page', 'aria-busy': scanning },
          h('div', { className: 'lgb-scroll' },
            h('div', { className: 'lgb-content' },
              h('header', { className: 'lgb-header', 'data-window-drag': '' },
                h('button', {
                  type: 'button',
                  className: 'lgb-back',
                  onClick: goBack,
                }, h(ChevronLeftIcon, { size: 14 }), h('span', null, t('back'))),
                h('div', { className: 'lgb-heading-row' },
                  h('div', { className: 'lgb-title-group' },
                    h('div', { className: 'lgb-title-row' },
                      h('h1', { className: 'lgb-title' }, t('panel.title')),
                      h('span', { className: 'lgb-badge', 'data-tone': 'success' },
                        h('span', { className: 'lgb-dot', 'aria-hidden': 'true' }),
                        t('readonly'))),
                    h('p', { className: 'lgb-subtitle' },
                      t('subtitle', { root: displayRoot }))),
                  h('div', { className: 'lgb-toolbar' },
                    h('div', { className: 'lgb-clock-group' },
                      h('div', { className: 'lgb-clock' },
                        h('span', { className: 'lgb-clock-label' }, t('currentTime')),
                        h(LiveClock, { t: t })),
                      h('div', { className: 'lgb-clock' },
                        h('span', { className: 'lgb-clock-label' }, t('lastCheck')),
                        h('span', { className: 'lgb-clock-value' }, lastCheckText))),
                    h('button', {
                      type: 'button',
                      className: 'lgb-button',
                      'aria-haspopup': 'dialog',
                      onClick: openRootSettings,
                    }, t('settings.open')),
                    h('button', {
                      type: 'button',
                      className: 'lgb-button',
                      disabled: scanning,
                      'aria-busy': scanning,
                      onClick: runScan,
                    },
                    scanning
                      ? h('span', { className: 'lgb-spinner', 'aria-hidden': 'true' })
                      : h(RefreshIcon),
                    h('span', null, scanning ? t('refreshing') : t('refresh')))))),
              body,
              h('footer', { className: 'lgb-footer' }, t('readonlyNote')))),
          rootDialogOpen
            ? h(DirectorySettingsDialog, {
              t: t,
              getSettings: getSettings,
              setScanRoot: setScanRoot,
              chooseDirectory: chooseDirectory,
              onClose: closeRootSettings,
              onSaved: handleRootSaved,
            })
            : null)
      }

      /**
       * Directory settings dialog for the scan root.
       * @param {object} props - localized copy, Host calls, picker, and callbacks.
       * @returns {object} React element.
       */
      function DirectorySettingsDialog(props) {
        var t = props.t
        var onClose = props.onClose
        var onSaved = props.onSaved
        var getSettings = props.getSettings
        var setScanRoot = props.setScanRoot
        var chooseDirectory = props.chooseDirectory
        var settingsState = React.useState({ phase: 'loading', root: '', defaultRoot: DEFAULT_ROOT, error: null })
        var settings = settingsState[0]
        var setSettings = settingsState[1]
        var reloadState = React.useState(0)
        var reload = reloadState[0]
        var setReload = reloadState[1]
        var inputState = React.useState('')
        var rootInput = inputState[0]
        var setRootInput = inputState[1]
        var savingState = React.useState(false)
        var saving = savingState[0]
        var setSaving = savingState[1]
        var pickingState = React.useState(false)
        var picking = pickingState[0]
        var setPicking = pickingState[1]
        var unavailableState = React.useState(false)
        var pickerUnavailable = unavailableState[0]
        var setPickerUnavailable = unavailableState[1]
        var errorState = React.useState(null)
        var error = errorState[0]
        var setError = errorState[1]
        var dialogRef = React.useRef(null)
        var inputRef = React.useRef(null)
        var previousFocusRef = React.useRef(null)
        var operationRef = React.useRef(0)
        var pickAbortRef = React.useRef(null)
        var aliveRef = React.useRef(true)
        var locked = saving || picking

        React.useEffect(function () {
          aliveRef.current = true
          previousFocusRef.current = document.activeElement
          return function () {
            aliveRef.current = false
            operationRef.current += 1
            if (pickAbortRef.current) {
              pickAbortRef.current.abort()
              pickAbortRef.current = null
            }
            var previous = previousFocusRef.current
            if (previous && typeof previous.focus === 'function') {
              try { previous.focus() } catch (_error) { /* previous focus is gone */ }
            }
          }
        }, [])

        React.useEffect(function () {
          var request = ++operationRef.current
          var controller = new AbortController()
          setError(null)
          setSettings({ phase: 'loading', root: '', defaultRoot: DEFAULT_ROOT, error: null })
          Promise.resolve()
            .then(function () { return getSettings(controller.signal) })
            .then(function (value) {
              if (!aliveRef.current || request !== operationRef.current) return
              var root = value && typeof value.root === 'string' ? value.root : ''
              var defaultRoot = value && typeof value.defaultRoot === 'string' ? value.defaultRoot : DEFAULT_ROOT
              setSettings({ phase: 'ready', root: root, defaultRoot: defaultRoot, error: null })
              setRootInput(root)
            }, function (failure) {
              if (!aliveRef.current || request !== operationRef.current) return
              if (failure && (failure.name === 'AbortError' || failure.name === 'TimeoutError')) return
              setSettings({ phase: 'error', root: '', defaultRoot: DEFAULT_ROOT, error: errorMessage(failure) })
            })
          return function () {
            controller.abort()
          }
        }, [reload])

        React.useEffect(function () {
          if (settings.phase !== 'ready') return
          if (!inputRef.current || typeof inputRef.current.focus !== 'function') return
          inputRef.current.focus()
        }, [settings.phase, reload])

        React.useEffect(function () {
          function handleKeyDown(event) {
            if (event.key !== 'Escape' || locked) return
            event.preventDefault()
            event.stopPropagation()
            onClose()
          }
          document.addEventListener('keydown', handleKeyDown, true)
          return function () { document.removeEventListener('keydown', handleKeyDown, true) }
        }, [locked, onClose])

        function choose() {
          if (locked || pickerUnavailable) return
          setError(null)
          setPicking(true)
          var controller = new AbortController()
          pickAbortRef.current = controller
          Promise.resolve()
            .then(function () { return chooseDirectory(controller.signal) })
            .then(function (picked) {
              if (pickAbortRef.current === controller) pickAbortRef.current = null
              if (!aliveRef.current) return
              setPicking(false)
              if (typeof picked === 'string' && picked !== '') {
                setRootInput(picked)
                if (inputRef.current && typeof inputRef.current.focus === 'function') inputRef.current.focus()
              }
            }, function (failure) {
              if (pickAbortRef.current === controller) pickAbortRef.current = null
              if (!aliveRef.current) return
              setPicking(false)
              if (failure && (failure.name === 'AbortError' || failure.name === 'TimeoutError')) return
              if (failure && failure.unavailable) {
                setPickerUnavailable(true)
                setError(t('settings.pickerUnavailable'))
              } else {
                setError(t('settings.pickError', { message: errorMessage(failure) }))
              }
            })
        }

        function save() {
          if (locked) return
          var next = rootInput.trim()
          if (next === '') {
            setError(t('settings.required'))
            return
          }
          setError(null)
          setSaving(true)
          Promise.resolve()
            .then(function () { return setScanRoot(next) })
            .then(function (value) {
              if (!aliveRef.current) return
              setSaving(false)
              var saved = value && typeof value.root === 'string' && value.root !== '' ? value.root : next
              onSaved(saved)
            }, function (failure) {
              if (!aliveRef.current) return
              setSaving(false)
              setError(t('settings.saveError', { message: errorMessage(failure) }))
            })
        }

        function resetDefault() {
          if (locked) return
          setError(null)
          setRootInput(settings.defaultRoot || DEFAULT_ROOT)
        }

        function handleDialogKeyDown(event) {
          if (event.key !== 'Tab') return
          var element = dialogRef.current
          if (!element) return
          var focusable = Array.prototype.slice.call(
            element.querySelectorAll('button:not(:disabled), input:not(:disabled), [href], [tabindex]:not([tabindex="-1"])'),
          ).filter(function (candidate) { return candidate.offsetParent !== null || candidate === document.activeElement })
          if (focusable.length === 0) {
            event.preventDefault()
            return
          }
          var first = focusable[0]
          var last = focusable[focusable.length - 1]
          if (!element.contains(document.activeElement)) {
            event.preventDefault()
            first.focus()
          } else if (event.shiftKey && document.activeElement === first) {
            event.preventDefault()
            last.focus()
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault()
            first.focus()
          }
        }

        function handleOverlayMouseDown(event) {
          if (locked) return
          if (event.target === event.currentTarget) onClose()
        }

        var titleId = 'lgb-scan-root-title'
        var inputId = 'lgb-scan-root-input'
        var header = h('div', { className: 'lgb-modal-head' },
          h('h2', { id: titleId, className: 'lgb-modal-title' }, t('settings.title')),
          h('button', {
            type: 'button',
            className: 'lgb-modal-close',
            disabled: locked,
            onClick: onClose,
            'aria-label': t('settings.close'),
          }, '×'))
        var body
        if (settings.phase === 'loading') {
          body = h('div', { className: 'lgb-modal-body' },
            h('div', { className: 'lgb-modal-status', role: 'status' },
              h('span', { className: 'lgb-spinner', 'aria-hidden': 'true' }),
              t('settings.loading')))
        } else if (settings.phase === 'error') {
          body = h('div', { className: 'lgb-modal-body' },
            h('p', { className: 'lgb-modal-error', role: 'alert' },
              t('settings.loadError', { message: settings.error || '' })),
            h('div', { className: 'lgb-modal-actions' },
              h('button', {
                type: 'button',
                className: 'lgb-button lgb-button-ghost',
                onClick: function () { setReload(function (value) { return value + 1 }) },
              }, t('settings.retry'))))
        } else {
          body = h(React.Fragment, null,
            h('div', { className: 'lgb-modal-body' },
              h('p', { className: 'lgb-modal-description' }, t('settings.description')),
              h('div', { className: 'lgb-modal-field' },
                h('label', { className: 'lgb-modal-label', htmlFor: inputId }, t('settings.rootLabel')),
                h('div', { className: 'lgb-modal-row' },
                  h('input', {
                    id: inputId,
                    ref: inputRef,
                    className: 'lgb-modal-input',
                    type: 'text',
                    value: rootInput,
                    disabled: locked,
                    spellCheck: false,
                    autoComplete: 'off',
                    placeholder: t('settings.placeholder'),
                    onChange: function (event) { setRootInput(event.target.value) },
                  }),
                  pickerUnavailable
                    ? null
                    : h('button', {
                      type: 'button',
                      className: 'lgb-button',
                      disabled: locked,
                      onClick: choose,
                    }, picking ? t('settings.choosing') : t('settings.choose')))),
              h('p', { className: 'lgb-modal-hint' },
                t('settings.defaultHint', { root: settings.defaultRoot || DEFAULT_ROOT })),
              error
                ? h('p', { className: 'lgb-modal-error', role: 'alert' }, error)
                : null),
            h('div', { className: 'lgb-modal-foot' },
              h('button', {
                type: 'button',
                className: 'lgb-button lgb-button-ghost',
                disabled: locked,
                onClick: resetDefault,
              }, t('settings.reset')),
              h('div', { className: 'lgb-modal-actions' },
                h('button', {
                  type: 'button',
                  className: 'lgb-button',
                  disabled: locked,
                  onClick: onClose,
                }, t('settings.cancel')),
                h('button', {
                  type: 'button',
                  className: 'lgb-button lgb-button-primary',
                  disabled: locked || rootInput.trim() === '',
                  onClick: save,
                }, saving ? t('settings.saving') : t('settings.save')))))
        }

        return h('div', {
          className: 'lgb-modal-root',
          onMouseDown: handleOverlayMouseDown,
        }, h('div', {
          className: 'lgb-modal',
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': titleId,
          tabIndex: -1,
          ref: dialogRef,
          onKeyDown: handleDialogKeyDown,
        }, header, body))
      }

      var CSS = `
        .lgb-page {
          display: flex;
          flex-direction: column;
          width: 100%;
          height: 100%;
          min-width: 0;
          min-height: 0;
          overflow: hidden;
          color: var(--dsw-alias-label-primary);
          background: var(--dsw-alias-bg-base);
          font-family: var(--dsw-font-family);
          font-size: var(--dsh-content-font-size, 14px);
          line-height: 1.6;
        }
        .lgb-scroll {
          flex: 1;
          min-height: 0;
          overflow-y: auto;
          scrollbar-gutter: stable;
          --dsh-scrollbar-width: 9px;
          --dsh-scrollbar-thumb-border: 2px;
        }
        .lgb-content {
          box-sizing: border-box;
          width: 100%;
          max-width: calc(960px + 2 * clamp(24px, 4vw, 48px));
          min-height: 100%;
          margin: 0 auto;
          padding: 0 clamp(24px, 4vw, 48px) 48px;
        }
        .lgb-header {
          display: flex;
          flex-direction: column;
          gap: 10px;
          padding-top: 28px;
          margin-bottom: 20px;
        }
        html[data-platform='darwin'] .lgb-header {
          padding-top: calc(28px + var(--dsh-frame-top-clearance, 0px));
        }
        .lgb-back {
          display: inline-flex;
          align-items: center;
          align-self: flex-start;
          gap: 6px;
          border: 0;
          padding: 0;
          background: none;
          color: var(--dsw-alias-label-secondary);
          font: inherit;
          font-size: var(--dsh-content-font-size-secondary, 13px);
          cursor: pointer;
        }
        .lgb-back:hover {
          color: var(--dsw-alias-label-primary);
        }
        .lgb-heading-row {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-start;
          justify-content: space-between;
          gap: 16px 24px;
        }
        .lgb-title-group {
          flex: 1 1 320px;
          min-width: 0;
        }
        .lgb-title-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 10px;
        }
        .lgb-title {
          margin: 0;
          font-size: 20px;
          font-weight: 500;
          line-height: 28px;
        }
        .lgb-subtitle {
          margin: 4px 0 0;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          overflow-wrap: anywhere;
        }
        .lgb-toolbar {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: flex-end;
          gap: 10px 16px;
        }
        .lgb-clock-group {
          display: flex;
          flex-wrap: wrap;
          gap: 8px 18px;
        }
        .lgb-clock {
          display: flex;
          flex-direction: column;
          gap: 1px;
          min-width: 0;
        }
        .lgb-clock-label {
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-clock-value {
          font-variant-numeric: tabular-nums;
          white-space: nowrap;
        }
        .lgb-button {
          display: inline-flex;
          flex: none;
          align-items: center;
          justify-content: center;
          gap: 6px;
          box-sizing: border-box;
          height: 32px;
          padding: 0 13px;
          border: 0.5px solid var(--dsw-alias-border-l2);
          border-radius: var(--dsw-radius-md, 12px);
          background: transparent;
          color: var(--dsw-alias-label-primary);
          font: inherit;
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 20px;
          white-space: nowrap;
          cursor: pointer;
        }
        .lgb-button:hover:not(:disabled) {
          background: var(--dsw-alias-bg-layer-2);
        }
        .lgb-button:disabled {
          opacity: 0.55;
          cursor: default;
        }
        .lgb-button-primary {
          border-color: transparent;
          background: var(--dsw-alias-brand-primary);
          color: var(--dsw-alias-label-primary-foreground);
        }
        .lgb-button-primary:hover:not(:disabled) {
          background: color-mix(in srgb, var(--dsw-alias-brand-primary) 88%, var(--dsw-alias-label-primary));
        }
        .lgb-button-ghost {
          border-color: transparent;
          color: var(--dsw-alias-label-secondary);
        }
        .lgb-button-ghost:hover:not(:disabled) {
          color: var(--dsw-alias-label-primary);
        }
        .lgb-modal-root {
          position: fixed;
          inset: 0;
          z-index: 1000;
          display: flex;
          align-items: center;
          justify-content: center;
          box-sizing: border-box;
          padding: max(24px, var(--dsh-frame-overlay-top, 24px)) 24px;
          background: var(--dsw-alias-bg-mask-1);
          backdrop-filter: var(--dsw-mask-blur);
        }
        .lgb-modal {
          position: relative;
          z-index: 1;
          display: flex;
          flex-direction: column;
          gap: 16px;
          box-sizing: border-box;
          width: min(460px, 100%);
          max-height: 100%;
          overflow-y: auto;
          padding: 0 0 20px;
          border-radius: var(--dsw-radius-panel, var(--dsw-radius-lg, 16px));
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-primary);
          box-shadow: var(--dsw-elevation-prominent);
        }
        .lgb-modal-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
          flex: none;
          padding: 18px 16px 0 24px;
        }
        .lgb-modal-title {
          margin: 0;
          font-size: 16px;
          line-height: 24px;
          font-weight: 500;
        }
        .lgb-modal-close {
          display: inline-flex;
          align-items: center;
          justify-content: center;
          flex: none;
          width: 28px;
          height: 28px;
          padding: 0;
          border: 0;
          border-radius: var(--dsw-radius-sm, 8px);
          background: transparent;
          color: var(--dsw-alias-label-secondary);
          font: inherit;
          font-size: 18px;
          line-height: 1;
          cursor: pointer;
        }
        .lgb-modal-close:hover:not(:disabled) {
          background: var(--dsw-alias-interactive-bg-hover);
        }
        .lgb-modal-close:disabled {
          opacity: 0.55;
          cursor: default;
        }
        .lgb-modal-body {
          display: flex;
          flex-direction: column;
          gap: 12px;
          min-width: 0;
          padding: 0 24px;
        }
        .lgb-modal-description {
          margin: 0;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 1.6;
        }
        .lgb-modal-field {
          display: flex;
          flex-direction: column;
          gap: 6px;
          min-width: 0;
        }
        .lgb-modal-label {
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-modal-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          min-width: 0;
        }
        .lgb-modal-input {
          flex: 1 1 220px;
          box-sizing: border-box;
          min-width: 0;
          height: 32px;
          padding: 0 10px;
          border: 0.5px solid var(--dsw-alias-border-l2);
          border-radius: var(--dsw-radius-md, 12px);
          background: var(--dsw-alias-bg-layer-1);
          color: var(--dsw-alias-label-primary);
          font: inherit;
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 20px;
        }
        .lgb-modal-input::placeholder {
          color: var(--dsw-alias-label-tertiary);
        }
        .lgb-modal-input:disabled {
          opacity: 0.55;
        }
        .lgb-modal-input:focus-visible {
          outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
          outline-offset: 2px;
        }
        .lgb-modal-hint {
          margin: 0;
          color: var(--dsw-alias-label-tertiary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          overflow-wrap: anywhere;
        }
        .lgb-modal-error {
          margin: 0;
          padding: 8px 10px;
          border-radius: var(--dsw-radius-md, 12px);
          background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
          color: var(--dsw-alias-state-error-primary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 1.6;
          overflow-wrap: anywhere;
        }
        .lgb-modal-status {
          display: flex;
          align-items: center;
          gap: 8px;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-modal-foot {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px;
          padding: 4px 24px 0;
        }
        .lgb-modal-actions {
          display: flex;
          gap: 8px;
          margin-left: auto;
        }
        .lgb-back:focus-visible,
        .lgb-button:focus-visible,
        .lgb-files:focus-visible,
        .lgb-modal-close:focus-visible {
          outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
          outline-offset: 2px;
        }
        .lgb-spinner {
          display: inline-block;
          width: 14px;
          height: 14px;
          flex: none;
          box-sizing: border-box;
          border: 2px solid var(--dsw-alias-border-l2);
          border-top-color: var(--dsw-alias-brand-primary);
          border-radius: 50%;
          animation: lgb-spin 0.8s linear infinite;
        }
        @keyframes lgb-spin {
          to { transform: rotate(360deg); }
        }
        .lgb-filter-bar {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 4px 8px;
          margin: 0 0 8px;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-filter-text {
          min-width: 0;
          overflow-wrap: anywhere;
        }
        .lgb-filter-clear {
          position: relative;
          border: 0;
          padding: 0;
          background: none;
          color: var(--dsw-alias-label-primary);
          font: inherit;
          font-size: inherit;
          line-height: inherit;
          text-decoration: underline;
          text-underline-offset: 2px;
          cursor: pointer;
        }
        .lgb-filter-clear::after {
          content: '';
          position: absolute;
          inset: -4px -3px;
        }
        .lgb-filter-clear:hover {
          color: var(--dsw-alias-brand-primary);
        }
        .lgb-filter-clear:focus-visible {
          outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
          outline-offset: 2px;
          border-radius: var(--dsw-radius-xs, 4px);
        }
        .lgb-summary {
          display: flex;
          flex-wrap: wrap;
          gap: 8px;
          margin-bottom: 8px;
        }
        .lgb-chip {
          display: inline-flex;
          align-items: center;
          min-height: 26px;
          padding: 0 10px;
          border-radius: 999px;
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 26px;
          white-space: nowrap;
        }
        .lgb-chip[data-tone='error'] {
          background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
          color: var(--dsw-alias-state-error-primary);
        }
        .lgb-sort-note {
          margin: 0 0 20px;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-notice {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px;
          margin: 14px 0 0;
          padding: 12px 14px;
          border: 1px solid var(--dsw-alias-border-l1);
          border-radius: var(--dsw-radius-md, 12px);
          background: var(--dsw-alias-bg-layer-2);
        }
        .lgb-notice[data-tone='error'] {
          border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 42%, transparent);
          background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 7%, transparent);
        }
        .lgb-notice-body {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .lgb-notice-title {
          font-weight: 500;
        }
        .lgb-notice-text {
          min-width: 0;
          overflow-wrap: anywhere;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-loading {
          display: flex;
          align-items: center;
          gap: 10px;
          padding: 36px 0;
          color: var(--dsw-alias-label-secondary);
        }
        .lgb-error-state,
        .lgb-empty-card {
          padding: 22px 20px;
          border: 1px solid var(--dsw-alias-border-l1);
          border-radius: var(--dsw-radius-lg, 16px);
          background: var(--dsw-alias-bg-layer-1);
        }
        .lgb-error-state {
          border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 36%, transparent);
        }
        .lgb-error-title {
          margin: 0 0 12px;
          overflow-wrap: anywhere;
          color: var(--dsw-alias-state-error-primary);
        }
        .lgb-empty-title {
          margin: 0;
          font-size: 16px;
          font-weight: 500;
          line-height: 24px;
        }
        .lgb-empty-body {
          margin: 6px 0 0;
          color: var(--dsw-alias-label-secondary);
          overflow-wrap: anywhere;
        }
        .lgb-card {
          margin-bottom: 12px;
          overflow: hidden;
          border: 1px solid var(--dsw-alias-border-l1);
          border-radius: var(--dsw-radius-lg, 16px);
          background: var(--dsw-alias-bg-layer-1);
        }
        .lgb-sr-only {
          position: absolute;
          width: 1px;
          height: 1px;
          padding: 0;
          margin: -1px;
          overflow: hidden;
          clip: rect(0, 0, 0, 0);
          clip-path: inset(50%);
          white-space: nowrap;
          border: 0;
        }
        .lgb-status-separator {
          margin: 2px 0 14px;
          border: 0;
          border-top: 2px solid var(--dsw-alias-label-secondary, var(--dsw-alias-label-primary));
        }
        .lgb-repo-heading {
          margin: 0;
        }
        .lgb-repo-toggle {
          display: flex;
          align-items: center;
          gap: 8px;
          box-sizing: border-box;
          width: 100%;
          padding: 12px 16px;
          border: 0;
          background: transparent;
          color: var(--dsw-alias-label-primary);
          font: inherit;
          font-size: 16px;
          font-weight: 500;
          line-height: 24px;
          text-align: left;
          cursor: pointer;
        }
        .lgb-repo-toggle:hover:not(:disabled) {
          background: var(--dsw-alias-bg-layer-2);
        }
        .lgb-repo-toggle:disabled {
          cursor: default;
        }
        .lgb-repo-toggle:focus-visible {
          outline: 2px solid var(--dsw-focus-ring-color, var(--dsw-alias-brand-primary));
          outline-offset: -2px;
        }
        .lgb-repo-chevron {
          flex: none;
          color: var(--dsw-alias-label-secondary);
          transition: transform 0.15s ease;
        }
        .lgb-repo-toggle[aria-expanded='true'] .lgb-repo-chevron {
          transform: rotate(90deg);
        }
        .lgb-card-body {
          padding: 0 20px 18px;
        }
        .lgb-card-head {
          display: flex;
          flex-wrap: wrap;
          align-items: flex-start;
          justify-content: space-between;
          gap: 12px 20px;
        }
        .lgb-repo-main {
          flex: 1 1 320px;
          min-width: 0;
        }
        .lgb-repo-name-row {
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          gap: 8px 10px;
        }
        .lgb-repo-name {
          min-width: 0;
          overflow-wrap: anywhere;
        }
        .lgb-repo-path {
          margin: 4px 0 0;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          overflow-wrap: anywhere;
        }
        .lgb-badge {
          display: inline-flex;
          align-items: center;
          gap: 5px;
          min-height: 22px;
          padding: 0 8px;
          border-radius: 999px;
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 22px;
          white-space: nowrap;
        }
        .lgb-badge[data-tone='success'] {
          background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
          color: var(--dsw-alias-state-success-primary);
        }
        .lgb-badge[data-tone='warn'] {
          background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent);
          color: var(--dsw-alias-state-warn-primary);
        }
        .lgb-badge[data-tone='error'] {
          background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 12%, transparent);
          color: var(--dsw-alias-state-error-primary);
        }
        .lgb-dot {
          width: 7px;
          height: 7px;
          flex: none;
          border-radius: 50%;
          background: currentColor;
        }
        .lgb-meta-grid {
          display: grid;
          grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
          gap: 10px 20px;
          margin-top: 16px;
        }
        .lgb-meta-item {
          display: flex;
          flex-direction: column;
          gap: 2px;
          min-width: 0;
        }
        .lgb-meta-label {
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-meta-value {
          min-width: 0;
          overflow-wrap: anywhere;
        }
        .lgb-section {
          margin-top: 18px;
        }
        .lgb-section-head {
          display: flex;
          flex-wrap: wrap;
          align-items: baseline;
          gap: 4px 10px;
          margin-bottom: 8px;
        }
        .lgb-section-title {
          margin: 0;
          font-size: var(--dsh-content-font-size, 14px);
          font-weight: 500;
          line-height: 22px;
        }
        .lgb-section-meta {
          min-width: 0;
          overflow-wrap: anywhere;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-files {
          max-height: 220px;
          margin: 0;
          padding: 0;
          overflow: auto;
          list-style: none;
          border: 1px solid var(--dsw-alias-border-l1);
          border-radius: var(--dsw-radius-md, 12px);
          background: var(--dsw-alias-bg-base);
        }
        .lgb-file {
          display: flex;
          align-items: flex-start;
          gap: 10px;
          padding: 6px 10px;
          border-bottom: 1px solid var(--dsw-alias-border-l1);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-file:last-child {
          border-bottom: 0;
        }
        .lgb-file-code {
          flex: none;
          min-width: 26px;
          padding: 1px 4px;
          border-radius: var(--dsw-radius-xs, 4px);
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-secondary);
          font-family: var(--ds-font-family-code, ui-monospace, monospace);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 1.6;
          text-align: center;
          white-space: pre;
        }
        .lgb-file-code[data-kind='staged'] {
          background: color-mix(in srgb, var(--dsw-alias-state-success-primary) 12%, transparent);
          color: var(--dsw-alias-state-success-primary);
        }
        .lgb-file-code[data-kind='unstaged'] {
          background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 14%, transparent);
          color: var(--dsw-alias-state-warn-primary);
        }
        .lgb-file-code[data-kind='both'] {
          background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 18%, var(--dsw-alias-bg-layer-2));
          color: var(--dsw-alias-state-warn-primary);
        }
        .lgb-file-code[data-kind='conflict'] {
          background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 14%, transparent);
          color: var(--dsw-alias-state-error-primary);
        }
        .lgb-file-code[data-kind='untracked'] {
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-secondary);
        }
        .lgb-file-path {
          min-width: 0;
          overflow-wrap: anywhere;
          font-family: var(--ds-font-family-code, ui-monospace, monospace);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 1.6;
        }
        .lgb-file-original {
          color: var(--dsw-alias-label-secondary);
        }
        .lgb-commits {
          display: flex;
          flex-direction: column;
          gap: 8px;
          margin: 0;
          padding: 0;
          list-style: none;
        }
        .lgb-commit {
          display: flex;
          align-items: flex-start;
          gap: 10px;
        }
        .lgb-hash {
          flex: none;
          padding: 1px 6px;
          border-radius: var(--dsw-radius-xs, 4px);
          background: var(--dsw-alias-bg-layer-2);
          color: var(--dsw-alias-label-secondary);
          font-family: var(--ds-font-family-code, ui-monospace, monospace);
          font-size: var(--dsh-content-font-size-secondary, 13px);
          line-height: 1.6;
        }
        .lgb-commit-body {
          min-width: 0;
        }
        .lgb-commit-subject {
          overflow-wrap: anywhere;
        }
        .lgb-commit-meta {
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-empty {
          margin: 0;
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        .lgb-footer {
          margin-top: 24px;
          padding-top: 14px;
          border-top: 1px solid var(--dsw-alias-border-l1);
          color: var(--dsw-alias-label-secondary);
          font-size: var(--dsh-content-font-size-secondary, 13px);
        }
        @media (max-width: 767px) {
          .lgb-content {
            padding-inline: 20px;
          }
          .lgb-repo-toggle {
            padding-inline: 16px;
          }
          .lgb-card-body {
            padding-inline: 16px;
          }
          .lgb-toolbar {
            justify-content: flex-start;
          }
          .lgb-modal-root {
            padding: 16px;
          }
          .lgb-modal-head {
            padding-right: 12px;
            padding-left: 20px;
          }
          .lgb-modal-body,
          .lgb-modal-foot {
            padding-inline: 20px;
          }
        }
        @media (prefers-reduced-motion: reduce) {
          .lgb-spinner {
            animation: none;
          }
          .lgb-repo-chevron {
            transition: none;
          }
        }
      `

      return {
        inject: ['slots', 'locale', 'layout', 'connection', 'remote', 'remote.directoryPicker'],
        apply: function (ctx) {
          ctx.effect(function () {
            return ctx.locale.register(NS, { zh: zh, en: en })
          }, 'local-git-board: dictionaries')

          var t = ctx.locale.bind(NS)
          var layout = ctx.layout
          var connection = ctx.connection
          var directoryPicker = ctx.remote ? ctx.remote.directoryPicker : undefined

          ctx.effect(function () {
            var style = document.createElement('style')
            style.setAttribute(STYLE_ATTRIBUTE, '')
            style.textContent = CSS
            document.head.appendChild(style)
            return function () {
              if (style.parentNode) style.parentNode.removeChild(style)
            }
          }, 'local-git-board: styles')

          ctx.effect(function () {
            function handleWorkspaceFilter(event) {
              var detail = event && event.detail
              if (!detail || typeof detail.workspacePath !== 'string' || detail.workspacePath === '') return
              workspaceFilterStore.set({
                path: detail.workspacePath,
                title: typeof detail.workspaceTitle === 'string' ? detail.workspaceTitle : '',
              })
            }
            window.addEventListener(FILTER_EVENT, handleWorkspaceFilter)
            return function () { window.removeEventListener(FILTER_EVENT, handleWorkspaceFilter) }
          }, 'local-git-board: workspace filter event')

          ctx.effect(function () {
            if (!layout || !layout.panelInfo
              || typeof layout.panelInfo.subscribe !== 'function'
              || typeof layout.panelInfo.getSnapshot !== 'function') {
              return function () {}
            }
            var previous = layout.panelInfo.getSnapshot().activePanelId
            return layout.panelInfo.subscribe(function () {
              var active = layout.panelInfo.getSnapshot().activePanelId
              if (previous === PANEL_ID && active !== PANEL_ID) workspaceFilterStore.set(null)
              previous = active
            })
          }, 'local-git-board: clear workspace filter on leave')

          ctx.effect(function () {
            return function () {
              try {
                if (layout && layout.panelInfo
                  && layout.panelInfo.getSnapshot().activePanelId === PANEL_ID) {
                  layout.selectPanel(null)
                }
              } catch (_error) { /* panel service already disposed */ }
            }
          }, 'local-git-board: leave panel')

          function scan(signal) {
            return callHost(connection, 'scan', {}, signal)
          }

          function getSettings(signal) {
            return callHost(connection, 'getSettings', {}, signal)
          }

          function setScanRoot(root) {
            return callHost(connection, 'setRoot', { root: root })
          }

          /**
           * Open the composed directory picker. Native pickers return one
           * absolute path; compositions without a native picker reject with
           * an Error whose unavailable flag lets the dialog hide the button.
           * @param {AbortSignal | undefined} signal - caller lifetime.
           * @returns {Promise<string | null>} picked path or null on cancel.
           */
          function chooseDirectory(signal) {
            if (!directoryPicker || typeof directoryPicker.pick !== 'function') {
              var unavailable = new Error('directory picker is unavailable')
              unavailable.unavailable = true
              return Promise.reject(unavailable)
            }
            return Promise.resolve(directoryPicker.pick(signal)).then(function (result) {
              if (!result || result.ok !== true) {
                var failure = result && result.error
                if (failure && failure.code === 'directory-picker/unavailable') {
                  var error = new Error(failure.message || 'directory picker is unavailable')
                  error.unavailable = true
                  throw error
                }
                throw remoteFailure(result, 'directory picker failed')
              }
              return result.value
            })
          }

          function goBack() {
            layout.selectPanel(null)
          }

          ctx.slots.inject('main', function () {
            return ctx.slots.register({
              name: 'main',
              key: PANEL_ID,
              locale: NS,
              inject: function () {
                return {
                  scan: scan,
                  getSettings: getSettings,
                  setScanRoot: setScanRoot,
                  chooseDirectory: chooseDirectory,
                  goBack: goBack,
                }
              },
            }, LocalGitBoardPage)
          })

          ctx.slots.inject('sidebar.panellist', function () {
            return ctx.slots.register({
              name: 'sidebar.panellist',
              id: PANEL_ID,
              order: 32,
              locale: NS,
              label: function () { return t('panel.title') },
            }, BoardIcon)
          })
        },
      }
    },
  })
})()
