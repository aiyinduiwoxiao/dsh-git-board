# Git看板：后续 AI 说明

本包是 DSH 的 Git看板插件，包名 `@dsh-local/view-c2a24130-5b33-4b7a-b593-a69ffa893d44`。用户从 DSH 左侧栏「Git看板」进入页面。

## 固定约束

- 扫描根目录固定为 `/home/aaa/coding`，不接受客户端传入的路径。
- 只读：Host 只运行 `git symbolic-ref`、`git rev-parse`、`git status`、`git log`、`git rev-list` 等查询；不要加入 fetch、pull、push、checkout、reset、commit、stash 等写入或联网操作。
- 不跟随符号链接，不遍历 `.git` 内部；`node_modules` 仍在递归范围内。
- Host RPC 通道 `/local-git-board` 只接受 `scan`，并要求 owner Peer。
- 页面注册在 `main` 和 `sidebar.panellist`，两者的 key/id 都是 `@dsh-local/view-c2a24130-5b33-4b7a-b593-a69ffa893d44:local-git-board`。卸载时只移除本插件的注册；只有本插件选中面板时才调用 `selectPanel(null)`。
- 不要安装、启用、卸载插件，也不要修改 profile 配置；安装与启用由上层调用方负责。
- 所有可见文字走 `ctx.locale`，当前提供 `zh`、`en` 两套字典；新增或删除键时两套必须同步。
- CSS 使用 DSH 主题变量，不写字面颜色值；`icon.svg` 是唯一允许固定颜色的 artwork。
- `client.js` 不得 `require` 任何 Harness Client 包，只使用 `react` 和注入的 ctx 服务。

## 文件

- `index.js`：Host 入口，`inject = ['connection', 'webServer']`，注册 RPC 通道。
- `scan.js`：递归发现仓库、读取 Git 状态、提交与最后改动时间；导出 `scanRepositories`、`scanRepository`、`findRepositories`、`parseStatus`、`parseCommits` 与常量 `DEFAULT_SCAN_ROOT`、`RECENT_COMMIT_LIMIT`。
- `client.js`：`window.__ModuleLoader__` 形式的浏览器模块；注册 `main` 与 `sidebar.panellist`，实现页面、刷新和工作区筛选。
- `locale/*.json`：Plugin Manager 的标题和描述。
- `icon.svg`：插件图标。
- `test/scan.test.mjs`：临时 Git 仓库测试。

## 修改流程

1. 先读本文件和 `/home/aaa/coding/AGENTS.md`。
2. 保持数据范围不变：只扫描 `/home/aaa/coding`，只读；页面操作只有手动刷新、查看或清除来自会话看板的工作区筛选。返回会话只是导航。
3. 改动扫描逻辑时运行 `pnpm test`；改动 `client.js` 时运行 `pnpm run build` 做语法检查。
4. 更新页面文案时同步 `zh`/`en` 字典；更新 Plugin Manager 文案时同步 `locale/zh.json` 与 `locale/en.json`。
5. 测试只能使用临时目录，并在结束前清理。

## 已知口径

- 默认排序按状态：有改动（含未跟踪；`git status --porcelain` 非空，含暂存、未暂存、未跟踪、冲突）的仓库在前，其后是尚未确认已推送的仓库（含未设置上游、无法比较或尚无提交的仓库），再后是已推送的仓库，仓库或工作区状态无法读取的排在最后；同组按最后改动时间从新到旧，再按路径。Host 的 `scanRepositories` 与浏览器端使用同一口径。
- 不同状态组之间用一条 2px 的主题文字色分隔线区分，不显示可见分组标题或行内状态徽标；每组起始处放仅供读屏读取的隐藏组名，分隔线设 `aria-hidden`。
- 工作区筛选是纯显示过滤：会话看板在点击其工作区标题行数字链接时派发 `dsh-local-git-board:filter` 窗口事件，detail 为 `{ workspacePath, workspaceTitle }`；本插件在 `window` 上监听。筛选出的仓库卡片自动展开，清除筛选后恢复全部折叠。Host 扫描范围仍固定为 `/home/aaa/coding`，筛选不传给 Host，也不写入持久存储；离开本插件主面板时清除筛选。事件名和本插件主面板 key 需要与会话看板侧保持同步。
- 每个仓库默认折叠，只显示文件夹名；展开状态只保存在当前页面实例，不写入持久存储，重新加载页面后全部折叠。
- 改动（含未跟踪）来自 `git status --porcelain=v1 -z --untracked-files=all`；文件清单是改动文件，不是全仓文件树。
- 领先/落后使用 `@{u}` 与 `git rev-list --left-right --count @{u}...HEAD`；不 fetch，只读本地远程跟踪引用。
- 最后改动时间取最近提交时间、改动文件 mtime、仓库目录 mtime 的最大值。
- 最近提交最多 5 条。
- 单个 Git 命令超时 15 秒、输出上限 32 MiB；仓库处理并发 4。
- 文件状态码采用 Git 的两位短格式；重命名和复制在记录中保留 `originalPath`，界面显示为原路径 `→` 现路径。
