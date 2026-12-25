# DSH Git看板

作者：刘俊彦（字镇朴）  
版权所有 (C) 2026 刘俊彦（字镇朴）  
许可：AGPL-3.0-or-later（全文见 `LICENSE`）

名称说明：`dsh-git-board` 是早先定下的名称；`sendit`/`git` 的对应是事后才发现的。

仓库：<https://gitee.com/ljyzp/dsh-git-board> · <https://github.com/aiyinduiwoxiao/dsh-git-board>

在 DSH 左侧栏点击「Git看板」，打开一个独立页面。页面递归查看扫描目录（默认 `/home/aaa/coding`，可在页面的「目录设置」中修改）下的所有 Git 仓库，每个仓库一张卡片；页面只读。也可以从「会话看板」某个工作区标题行里的数字链接进入，并带着该工作区的筛选打开。

## 安装

尚未发布到 npm。在 DSH Web 左侧打开「插件」→「添加插件」，填入：

```sh
git+https://gitee.com/ljyzp/dsh-git-board.git#main
```

GitHub 镜像：`git+https://github.com/aiyinduiwoxiao/dsh-git-board.git#main`。安装后启用并刷新页面。

## 页面显示

- 页头显示当前时间（每秒更新）和最近检查时间（上次扫描完成时间），提供「刷新」「目录设置」按钮和「返回会话」。
- 每个仓库默认折叠为一行，只显示文件夹名；点击文件夹名展开完整卡片，再次点击折叠。展开状态只在当前页面保留：页面内的「刷新」保留已展开项，重新加载页面后全部折叠。
- 展开后显示当前分支；游离 HEAD 与尚无提交的分支会明确标出。
- 改动（含未跟踪）统计与文件清单来自 `git status --porcelain=v1 -z --untracked-files=all`。文件清单显示两位 Git 状态码（如 ` M`、`M `、`MM`、`??`），重命名同时显示原路径与现路径。
- 领先/落后读取当前分支配置的上游（`@{u}`），并运行 `git rev-list --left-right --count @{u}...HEAD`。没有上游时显示「未设置上游」；配置了上游但无法比较时显示原因。
- 最近提交最多 5 条，包含短哈希、标题、作者和时间。
- 最后改动时间取以下三者中最晚者：最近提交时间、有改动的文件的修改时间、仓库目录的修改时间。
- 页面按状态排序：有改动（含未跟踪）的仓库在前，其后是尚未确认已推送的仓库（含未设置上游、无法比较或尚无提交），再后是已推送的仓库，仓库或工作区状态无法读取的排在最后；同组按最后改动时间从新到旧。读取失败的仓库仍会列出，并显示失败原因。
- 不同状态组之间用一条 2px 的主题文字色分隔线隔开，不显示可见的分组标题或行内状态徽标；每个分组起始处放仅供读屏读取的隐藏组名，分隔线本身不进入无障碍树。
- 从「会话看板」工作区标题进入时，页面预先筛选到该工作区目录（含子目录），筛选出的仓库卡片会自动展开，正文顶部显示筛选条和「显示全部」。筛选只影响显示的仓库与顶部统计，不改变扫描目录；清除筛选后恢复全部折叠，离开看板后筛选清除。
- 每次打开页面时自动扫描一次；页面保持打开时只通过「刷新」手动重新扫描，不做定时轮询。

## 扫描范围

- 默认扫描目录为 `/home/aaa/coding`；扫描根由 Host 插件配置 `scanRoot` 保存，`scan` RPC 不接受客户端传入的路径。
- 从扫描根递归遍历所有子目录，不遍历 `.git` 内部，不跟随符号链接。
- 不跳过 `node_modules`，因此其中若有 Git 仓库也会列出。
- 单个 Git 命令超时 15 秒、输出上限 32 MiB；同时最多处理 4 个仓库。
- Host 只运行 `git symbolic-ref`、`git rev-parse`、`git status`、`git log`、`git rev-list` 等查询，并把 `GIT_OPTIONAL_LOCKS=0`、`GIT_TERMINAL_PROMPT=0`、`LC_ALL=C` 传给子进程；不执行 fetch、pull、push、commit、reset、stash 等操作。

## 目录设置

- 页面工具栏的「目录设置」可以输入绝对路径，或点击「选择目录…」调用 DSH 的目录选择器；配置里没有 native 选择器时只保留手动输入。
- 保存后写入本插件配置的 `scanRoot`（默认 `/home/aaa/coding`），通过当前 profile 的 config editor 持久化，不需要重启。
- 会话看板的工作区 Git 链接调用同一个 `/local-git-board` 的 `scan` 端点，因此也跟随这个扫描目录。保存目录后 Git看板会派发 `dsh-local-git-board:root-changed` 窗口事件，会话看板收到后重新统计。
- `scan` 端点仍然只接受空请求；保存目录由 owner 专属的 `setRoot` 端点完成，并校验目标存在且是绝对路径的目录。

## 只读与限制

- 看板本身只读，不创建会话，不写入仓库。
- 领先/落后只使用本地远程跟踪引用，不联网抓取；要比较最新远端状态需由用户自行 fetch。
- 不跟随符号链接，因此位于符号链接目录中的仓库不会被发现。
- 裸仓库（没有 `.git` 目录、也没有工作区）不会被列出。
- 改动（含未跟踪）的文件清单只列出改动文件，不是全仓文件树。
- 读取仓库失败、工作区状态读取失败或提交历史读取失败时，卡片会展示错误文本，其他仓库仍照常显示。

## 开发

源码位于本仓库根目录，包名为 `@dsh-local/view-c2a24130-5b33-4b7a-b593-a69ffa893d44`。

- `index.js`：Host 入口，注册经认证的 `/local-git-board` RPC 通道，提供 `scan`、`getSettings`、`setRoot` 端点；`Config.scanRoot` 是持久化扫描目录，`setRoot` 通过 config editor 保存。
- `scan.js`：递归发现仓库并读取 Git 状态。
- `client.js`：浏览器模块；注册 `main` 页面和 `sidebar.panellist` 入口，维护页面状态、目录设置与工作区筛选。
- `locale/*.json`：Plugin Manager 显示的标题与描述。
- `icon.svg`：插件图标。
- `AGENTS.md`：给后续 AI 的开发约束与实现口径。
- `test/scan.test.mjs`：使用临时 Git 仓库的扫描测试。

本包是纯 JavaScript，没有编译产物。可在包目录运行：

```sh
pnpm run build
pnpm test
```

`build` 只对三个 JavaScript 入口做语法检查；`test` 使用 Node 内置测试运行器，在临时目录中创建并清理 Git 仓库。

页面使用 DSH 主题变量（`--dsw-alias-*`、`--dsw-specific-*` 等）和现有槽位；不导入 Harness Client 包，不写死颜色。浏览器模块只通过 `require('react')` 取得 React，其余能力来自注入的客户端服务。

工作区筛选由会话看板派发的 `dsh-local-git-board:filter` 窗口事件触发，detail 为 `{ workspacePath, workspaceTitle }`；这是纯客户端显示过滤，不改变 Host 的扫描目录设置。目录设置保存后本插件派发 `dsh-local-git-board:root-changed`，供会话看板重新统计。这两个事件名和本插件主面板的 key 需要与会话看板侧保持一致。

<a href="https://github.com/deepseek-ai/deepseek-harness"><img src="assets/dsh-badge.png" alt="powered by dsh" width="121" height="20"></a>
