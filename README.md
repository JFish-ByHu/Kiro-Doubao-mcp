# Kiro × 飞书豆包工作

**v0.9.1 · Windows / macOS · 当前用户的所有 Kiro 项目共用**

在 Kiro 里使用飞书「豆包工作」生成或修改图片、文生视频、图生视频、编辑已有 MP4。支持指定本地保存目录、引用历史任务和另存新版本。用户或指定 Skill 的提示词按原文转发。生成和编辑默认需要授权，使用当前豆包账号的权益。

## 选一种安装方式

| 适合谁 | 首次安装 | 后续管理 |
| --- | --- | --- |
| 拿到 ZIP 或完整源码文件夹，没有 Git | [本地安装](#本地安装) | 先卸载旧注册，再安装新版 |
| 可以访问 GitHub，希望随时更新 | [Git 安装](#git-安装)，可选 HTTPS 或 SSH | `npm run check-update` 检查，`npm run update` 升级，也可以直接告诉 Kiro |
| 以前用 ZIP 安装，希望改用 Git | [已装 ZIP 改用 Git](#已装-zip-改用-git) | 在旧目录卸载注册，再克隆并安装 |

两种方式都从本地启动。日常启动和生成任务不会自动访问 GitHub。npm 只用于安装依赖和运行项目脚本，无需登录 npm，也无需全局安装此包。

[交给 Kiro 安装](#交给-kiro-安装) · [安装验证](#安装验证) · [Git 智能更新](#git-智能更新) · [日常使用](#日常使用) · [常见问题](#常见问题) · [卸载与恢复](#卸载与恢复)

## 安装前准备

1. 安装并登录 [Kiro 桌面版](https://kiro.dev/downloads/) 和 [飞书桌面版](https://www.feishu.cn/download)。确认可以打开「豆包工作」，选择「本地电脑」。当前按简体中文界面识别。生成能力取决于账号和模型权益。
2. 本机安装 [Node.js](https://nodejs.org/) 22.12.0 或更高版本，推荐 24 LTS，附带 npm。首次安装依赖需要联网。Git 方式另需 [Git](https://git-scm.com/downloads)，建议 2.30 或更新版本。
3. Windows 用 PowerShell，执行 `node --version` 和 `npm.cmd --version`。Mac 用终端，执行 `node --version`、`npm --version` 和 `xcrun swiftc --version`。若 Mac 缺少开发工具，运行 `xcode-select --install`，按系统提示完成后重新检查。
4. 使用当前登录用户，在本机可写且长期保留的目录安装。Kiro 按绝对路径启动 MCP。不要在临时目录、压缩包内、其他业务仓库或 WSL 环境安装。不要复制其他机器的 `node_modules` 或原生助手。
5. 已装过的用户先看 `~/.kiro/settings/mcp.json` 中 `mcpServers["kiro-doubao"].args[0]`。该值指向实际运行的 `src/server.mjs`。有旧注册时先看[旧版卸载流程](#已装-zip-改用-git)，不要重复注册。

以下命令逐行执行，某一步失败就先处理该步。Windows 示例用 `npm.cmd` 避免 PowerShell 的脚本执行策略问题。只有 Git 方式需要执行 Git 命令。

## 本地安装

从维护者获取完整 ZIP，或在 [GitHub 仓库](https://github.com/JFish-ByHu/Kiro-Doubao-mcp) 的 **Code → Download ZIP** 下载源码。下载 ZIP 得到的是本地安装，不包含 Git 历史。

1. 将压缩包完整解压到新目录。也可以直接使用已有的完整源码目录。找到同时包含 `package.json`、`package-lock.json`、`scripts`、`src`、`native` 和 `steering.md` 的那一层。下文称它为**插件目录**。
2. 在该目录打开终端，按系统执行下方命令。`npm ci` 会按锁文件重建该目录的依赖，安装时不要覆盖旧目录。
3. 完成后执行[安装验证](#安装验证)。以后升级时按[卸载与恢复](#卸载与恢复)处理。

**Windows PowerShell**　可在资源管理器地址栏输入 `powershell` 打开当前目录。

```powershell
npm.cmd ci
npm.cmd run setup
```

**macOS 终端**　输入 `cd` 和一个空格，把插件目录拖入终端，回车后执行。

```sh
npm ci
npm run setup
```

## Git 安装

先在长期保留的**父目录**打开终端，执行 `git --version`。从下面两条克隆命令中选一条。两种方式获取同一个 `main` 分支，后续更新沿用克隆时的 `origin`。

### HTTPS 克隆（默认）

```sh
git clone --branch main https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git
```

公开仓库可直接读取。访问私有仓库需要相应读取权限，按 Git 凭据管理器提示完成 GitHub 登录。不要把令牌写进地址或发给 Kiro。

### SSH 克隆

```sh
git clone --branch main git@github.com:JFish-ByHu/Kiro-Doubao-mcp.git
```

适合已配置 GitHub SSH 密钥的同事。首次使用可先用 `ssh -T git@github.com` 核对认证结果。请按 [GitHub 官方说明](https://docs.github.com/en/authentication/connecting-to-github-with-ssh) 核对主机指纹并配置权限。

### 在克隆目录安装

以下步骤两种连接方式通用。如果原来装过 ZIP，请先按[已装 ZIP 改用 Git](#已装-zip-改用-git)在旧目录撤销注册。

**Windows PowerShell**

```powershell
Set-Location -LiteralPath .\Kiro-Doubao-mcp
git remote -v
npm.cmd ci
npm.cmd run setup
```

**macOS 终端**

```sh
cd Kiro-Doubao-mcp
git remote -v
npm ci
npm run setup
```

看到 `已注册 kiro-doubao` 和当前克隆的 `src/server.mjs` 后，按下方步骤验证。无需手动执行 `npm start`。保留 `.git` 和插件目录，建议将生成的素材放在仓库之外，避免未跟踪文件阻止更新。

## 安装验证

打开飞书 → 豆包工作 → 工作台，保持窗口展开。也可停在一个没有草稿、没有运行中任务的工作对话。输入框选择「本地电脑」，保留「按需确认」。

| 顺序 | Windows | macOS | 通过标准 |
| --- | --- | --- | --- |
| 1 | `npm.cmd run verify` | `npm run verify` | 隔离启动本地服务，版本与项目一致，发现 12 个工具。无需飞书 |
| 2 | `npm.cmd run doctor` | `npm run doctor` | 只读检查返回 `ok: true`、`adapter: '0.9.1'`。在工作台看到 `needsNavigation: true` 属正常情况 |
| 3 | `npm.cmd run prepareTask` | `npm run prepareTask` | 可打开空白工作任务，返回 `local: true`、`needsNavigation: false`。不提交生成请求 |
| 4 | 在 Kiro 中检查 | 在 Kiro 中检查 | MCP 面板显示 `kiro-doubao` 已连接，能在对话中调用 `checkDoubao` |

**Mac 授权**　首次安装会在本机编译 `native/doubao-ax`。按系统提示前往「系统设置 → 隐私与安全性 → 辅助功能」，只授权已核实的请求方。必要时用 Command + Shift + G 定位到该助手。终端和 Kiro 可能分别需要授权，授权后重启对应程序再检查。未识别工作台时，可先手动打开「新工作任务」。

**在 Kiro 新会话中发送**

> 仅调用 kiro-doubao 的 checkDoubao，返回 ok、adapter、local、needsNavigation 和 defaultDir。不要生成图片、修改视频或向豆包发送消息。

若 Kiro 未刷新工具列表，在 MCP 面板重新连接该服务。终端的 `verify` 只能验证本地服务，Kiro 内实际调用成功后才算完成连接验证。安装检查不使用豆包生成额度。

| 分组 | 工具 |
| --- | --- |
| 环境 | `checkDoubao` |
| 图片 | `generateImage`、`editImage`、`getImageStatus`、`listRecentImages` |
| 视频 | `generateVideo`、`imageToVideo`、`editVideo`、`getVideoStatus`、`listRecentVideos` |
| 版本管理 | `checkUpdate`、`updateMcp` |

## 已装 ZIP 改用 Git

**顺序为旧目录卸载 → 克隆仓库 → 新目录安装 → 验证。** 已通过 Git 安装且支持智能更新的同事，直接使用[Git 智能更新](#git-智能更新)，无需卸载。

1. 等图片和视频任务结束。打开 `~/.kiro/settings/mcp.json`，找到 `mcpServers["kiro-doubao"].args[0]`。去掉末尾的 `src/server.mjs` 就是旧插件目录。先记下自己设置的输出目录和审批选项，重装会使用默认值。
2. 在**旧插件目录**的终端执行下方第一行对应的命令。确认 Kiro 全局配置中已没有 `kiro-doubao`，再继续。保留旧目录直到新版验证成功。
3. 切换到打算长期存放仓库的**父目录**，按下表继续。默认使用 HTTPS。选用 SSH 时，将克隆行中的地址换成 `git@github.com:JFish-ByHu/Kiro-Doubao-mcp.git`。

| 操作 | Windows PowerShell | macOS 终端 |
| --- | --- | --- |
| 在旧目录卸载全局注册 | `npm.cmd run uninstallKiro` | `npm run uninstallKiro` |
| 在新的父目录克隆 | `git clone --branch main https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git` | `git clone --branch main https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git` |
| 进入新目录 | `Set-Location -LiteralPath .\Kiro-Doubao-mcp` | `cd Kiro-Doubao-mcp` |
| 安装依赖 | `npm.cmd ci` | `npm ci` |
| 注册 MCP | `npm.cmd run setup` | `npm run setup` |
| 验证 | `npm.cmd run verify` | `npm run verify` |

完成[安装验证](#安装验证)，核对 Kiro 实际启动路径指向新克隆。按需恢复[个人设置](#配置与授权)。历史任务和生成文件保留，其他 MCP 不受影响。以后直接执行智能更新。

**其他情况**

- 旧目录已丢失或没有卸载脚本时，先备份 Kiro 配置，然后只移除 `mcpServers["kiro-doubao"]`。若 `~/.kiro/steering/kiro-doubao-image.md` 仍在，先核对并备份到全局规则目录之外，再安装。不要删除整个配置文件或其他服务。
- 卸载时保留已修改的规则。新安装检测到同名规则与当前包内容不同时会停止。先将自定义规则移到规则目录之外保管，按需将个性化内容放在单独的规则文件中。
- 继续使用 ZIP 或切换到其他目录时，同样先卸载旧注册，再按[本地安装](#本地安装)重新安装。旧 Git 版本没有智能更新命令时，也可先卸载旧注册，再从干净的 `main` 分支执行 `git pull --ff-only origin main`，重新安装依赖和注册。

## Git 智能更新

仅在**已注册的 Git 插件目录**运行，无需先 `git pull`。更新依据是提交编号，同一版本号也可以有更新。

| 操作 | Windows | macOS |
| --- | --- | --- |
| 检查版本和最近 10 条待更新提交 | `npm.cmd run check-update` | `npm run check-update` |
| 更新到当前远程 main | `npm.cmd run update` | `npm run update` |
| 验证更新 | `npm.cmd run verify` | `npm run verify` |

也可在 Kiro 中分两步操作。

> 用 checkUpdate 检查豆包 MCP，告诉我本地版本、远程版本和待更新内容。

> 确认升级到刚才检查的提交，请调用 updateMcp。保留现有配置和历史任务。

检查结果中的 `branch` 表示当前分支，`dirty: true` 表示本地有改动。检查操作只获取远程信息和更新 Git 远程跟踪引用，不改工作文件。Kiro 更新需要确认完整的 `target` 提交编号。确认后若远端又有新提交，工具会停止并要求重新检查。命令行 `npm run update` 本身就是一次主动升级请求。

| 返回状态 | 含义与操作 |
| --- | --- |
| `manual` | 当前为本地安装，先在旧目录撤销注册，再克隆仓库安装 |
| `current` | 本地 HEAD 与远程 main 一致，无需更新 |
| `available` | 远端有新提交，可查看 `behind` 和 `commits` 后更新 |
| `ahead` / `diverged` | 本地有独立提交，保留改动并请维护者处理 |
| `updated` | 本次升级成功，重新连接后核对版本和工具列表 |
| `failed` | 按提示检查任务、Git 权限、本地改动、依赖或配置，勿强制覆盖 |

### 更新保护和恢复

- 仅接受本仓库的 HTTPS 或 SSH 地址，只允许 `main` 快进。遇到未提交的改动、未跟踪文件、分叉、队列占用或未完成的生成任务时停止。用 `git status` 核对改动，按任务编号领取未完成的结果。不要手动删除任务锁。
- 只更新文档、测试等文件时跳过注册。依赖声明或锁文件的依赖内容变化时先在独立目录安装，再替换旧依赖。macOS 按源码与处理器架构判断是否需重新编译，助手缺失时也会重建。需要强制重编时用 `npm run setup -- --rebuild`。
- 应用更新前把旧提交记在 `refs/kiro-doubao/backup`。运行代码更新后先启动隔离服务验证工具，再切换注册。安装或验证失败时自动尝试回滚。若有并发修改或文件被占用而无法恢复，保留现场，按错误提示检查备份和工作目录。已有配置备份在[配置与授权](#配置与授权)中说明。
- Kiro 更新使用独立进程，服务重连可能打断本轮回复。重新连接后先检查 `checkUpdate` 的 `current` 是否等于之前的目标提交，再运行 `verify`。不要重复提交。必要时查看任务目录的 `update-*.json`。更新涉及依赖且 Windows 提示文件占用时，断开此 MCP，再从终端执行更新。
- 日常使用不会自动检查更新。访问私有仓库时，先在终端用 `git ls-remote origin HEAD` 验证登录与读取权限。Kiro 进程无法使用终端凭据时可以改在终端更新。

### 切换 Git 连接方式

只在已克隆目录执行。先用 `git remote -v` 检查，按需选一条，切换后执行 `git ls-remote origin HEAD` 验证。无需重新安装。

```sh
# 改为 HTTPS
git remote set-url origin https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git

# 改为 SSH
git remote set-url origin git@github.com:JFish-ByHu/Kiro-Doubao-mcp.git
```

## 交给 Kiro 安装

选择一段发送给能访问本机终端的 Kiro 或其他 Agent。若已经安装，说明原来的安装方式和注册路径。登录和系统授权由用户本人完成。

**本地安装委托语**

> 请使用我提供的 ZIP 或源码目录，按 README 的本地安装流程为当前用户安装 kiro-doubao。先核对现有注册，解压到长期可写目录，安装依赖，注册 MCP 和 Steering，执行安装验证。允许打开空白工作任务做检查，不提交媒体任务，不开启自动发送。发现旧注册或自定义规则时保留现场并告知我。

**Git 安装委托语**

> 请通过 HTTPS 克隆 https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git 的 main 分支到长期可写目录，按 README 完成首次安装和验证。如果已有同名服务，先报告注册路径，不重复安装。保留其他配置，不向豆包发送消息。最后报告版本、目录、检查结果和后续更新命令。

偏好 SSH 时将上段的 HTTPS 和地址换成 SSH 与 `git@github.com:JFish-ByHu/Kiro-Doubao-mcp.git`。

**ZIP 改用 Git 委托语**

> 请核对我通过 ZIP 安装的 kiro-doubao 的全局注册路径，确认没有正在运行的媒体任务后，先在旧目录执行 npm run uninstallKiro 撤销注册。再通过 HTTPS 克隆 https://github.com/JFish-ByHu/Kiro-Doubao-mcp.git ，按 README 全新安装并验证。保留旧目录、历史任务、生成文件和其他 MCP。遇到自定义规则冲突时请先停止并说明。

**给 Agent 的执行清单**

1. 确认本机系统、当前用户、Node.js、npm、Git（按需）及 Swift（Mac）。只查看目标 MCP 注册项，不输出其他服务的配置或凭据。
2. 根据用户选定的方式获取源码，核对项目名 `kiro-doubao-mcp`、版本、锁文件和入口脚本。用户要求从 ZIP 改用 Git 时，先在旧目录卸载注册，确认完成后再克隆。已有 Git 安装优先使用智能更新。不要自动更换 origin、切换分支或覆盖自定义文件。
3. 逐行执行对应流程，失败时停止依赖该步的操作。不使用管理员权限、`sudo` 或 `--auto-send`，不更改系统安全策略。需要登录、安装工具链和授权时说明具体操作。
4. 按[安装验证](#安装验证)核对服务和飞书。无权打开工作任务时跳过 `prepareTask` 并注明。无法在 Kiro 内调用时，单独报告终端验证和 Kiro 待验证项。不要把日常使用示例当作测试。
5. 报告安装模式、版本、路径、注册和规则状态、备份、工具数量及未验证项。日常安装无需生成媒体或购买额度。

## 日常使用

**下面的示例会提交真实图片或视频任务，可能消耗现有额度。** 只在你需要实际生成或编辑时发给 Kiro。默认由 Kiro 请求授权。核对提示词和保存路径后再同意。

### 提交反馈和耗时

直接调用对应的图片或视频工具即可，单独的 `checkDoubao` 用于诊断。发送操作后工具返回 `pending` 和任务编号，若文件已通过校验则直接返回 `done`。飞书重建输入框可能令本地回执显示 `submission: unconfirmed`，此时仍需继续等待。Kiro 用原编号调用 `getImageStatus` 或 `getVideoStatus`，一次查询会持续等待成品、失败或任务超时（图片 5 分钟，视频默认 20 分钟，从创建任务起算）。MCP 监听文件变化，并定时补查。支持 MCP 进度通知的客户端每 10 秒可收到等待时长。若对话中断，请用原编号继续查询，避免重复提交。中间提示的显示取决于 Kiro 客户端。

需要排查速度时，可让 Kiro 展示最近一次成功任务返回的 `timings`，或用任务编号查询。单位为毫秒，仅分享耗时字段即可。

| 字段 | 计时范围 |
| --- | --- |
| `prepareMs` | MCP 收到请求到启动本地助手，包括改图原件校验和文件名检查 |
| `nativeMs` | 启动本地助手到确认提交，包含下列四项和启动开销 |
| `locateMs` / `readyMs` | 首次定位会话 / 等待空闲、必要的导航及就绪检查 |
| `inputMs` / `confirmMs` | 写入及复核提示词 / 点击发送到确认输入框清空 |
| `waitForFileMs` | 确认提交到发现可通过校验的文件，含豆包处理、下载、事件检测和可能的离线时间 |
| `verifyMs` / `totalMs` | 最终文件校验 / MCP 接收请求到校验通过的总耗时 |

### 使用自己的提示词或 Skill

**自己写**　告诉 Kiro “调用豆包工作，生成一张薄荷绿底色的科技场景宣传图，保存到当前项目的 img 目录”。画面提示词应当只有“薄荷绿底色的科技场景宣传图”。目录单独传入，未指定新图文件名时由 MCP 自动命名。

**用 Skill 写**　可以说“用我指定的 Skill 生成提示词。选定最终成稿后，原样交给豆包工作生图，保存到项目的 img 目录”。Skill 负责创作，Kiro 在调用工具时只转发该成稿。若已有成稿，直接指定要用的那一段即可。改图同样只转交本次改图要求。

**给 Skill 作者**　在 Skill 的交付步骤中，将最终成稿直接作为所选图片或视频工具的 `prompt` 值。不要再套模板或拼接分析过程。保存目录、文件名、参考图用各自参数传递。只写提示词、尚未要求实际生成时不要调用生成工具。

**核对原文**　Kiro 的授权窗口若显示工具参数，可检查 `prompt` 是否和成稿一致。MCP 只能看到 Kiro 提交的参数，无法独立读取聊天原文来比对。飞书消息仍含额度、安全、原图读取和保存指令。正文用单行 JSON 字符串表示，引号、换行和制表符会转义，例如换行显示为 `\n`。解码后保留原始文本。超长或含不支持的控制字符时停止，不自动缩写。若旧会话仍扩写，先重连 MCP 并新建 Kiro 会话，再检查项目规则或 Skill 有没有要求二次润色。

### 文生视频与图生视频

| 场景 | 可以直接告诉 Kiro 的话 |
| --- | --- |
| 文生视频 | 用豆包工作生成一段视频，海面晨雾缓慢散开。时长 5 秒，16:9，保存到项目 videos 目录，文件名 sea-01。 |
| 本地图片作首帧 | 以 images/product.png 为首帧生成视频，镜头缓慢推进。保存到 videos 目录，文件名 product-01。 |
| 接着上一张图做视频 | 让刚才生成的那张图动起来，芯片悬浮，数据环旋转，保存到当前项目的 videos 目录。 |

- 文生视频调用 `generateVideo`，默认保存到 Windows 的 `~/Videos/Kiro-Doubao` 或 Mac 的 `~/Movies/Kiro-Doubao`。图生视频调用 `imageToVideo`，用 `sourcePath` 指定一张本地 PNG、JPEG 或 WebP，或用 `sourceTaskId` 引用已完成的图片。默认保存在原图旁。首帧路径会发送到飞书，豆包可能上传图片。
- 两种模式均可指定 `outputDir`、不含扩展名的 `fileName`、秒数 `duration`、比例 `aspectRatio`（如 9:16）及分辨率 `resolution`（如 720p）。只填写明确指定的参数，可用组合取决于豆包模型与账号。用户或 Skill 的提示词原样转发。
- 两种入口都会在发送前校验成片总时长。Seedance 2.0 系列（含 fast、mini）支持 4–15 秒，2.5 和 2.6 系列（含 flash）支持 4–30 秒。未指定型号时范围为 4–30 秒，超过 15 秒需要支持该时长的 2.5 或 2.6 系列。指定型号用 `model`，例如 `seedance_2.0_fast`。请求 3 秒时会先请你确认新时长，确认后再提交。
- 每次提交一个视频，豆包直接下载到指定的 MP4 路径。相同请求复用任务，想重新生成请另取文件名。图片和视频共用一个提交队列。视频默认等待 20 分钟，超时后可用原编号继续查询。用 `listRecentVideos` 查看历史视频。
- MCP 检查文件稳定性、MP4 数据块、视频轨道和编码数据包，完成后返回实际路径、尺寸、编码及秒数。该检查不包含逐帧解码。视频解析库随 npm 依赖安装，无需单独安装 FFmpeg。

### 修改已有视频

可以直接告诉 Kiro “把刚才生成的视频背景换成雪山，产品和运镜保持不变”，或“把 videos/product-01.mp4 里的杯子换成花瓶，另存到 videos/preview 目录”。

- `editVideo` 使用豆包原生单视频编辑。用 `sourcePath` 指定一个本地 MP4 的绝对路径，或用 `sourceTaskId` 引用已完成的视频。可从 `listRecentVideos` 选择历史结果。只传本次修改原文。默认保留原片，在原目录递增版本号，例如 `product-01.mp4` → `product-02.mp4`。可另传 `outputDir` 和不含扩展名的 `fileName`。
- 可以替换或移除主体，改变场景、风格、色调氛围和特效，或调整局部元素。原片须满足上述模型时长范围和六种比例之一（16:9、9:16、1:1、4:3、3:4、21:9）。编辑保留原时长和比例。超出范围时先确认方案。
- 改运镜、转场、动作、表演节奏、对白或音频需重新生成。字幕、水印、裁剪、拼接和精确调色需另做后期。工具不会自动切换模式。
- 每次编辑需授权。原片路径会发到飞书，豆包可能上传视频。单条视频的成功编辑次数以豆包为准，会员模型可能消耗更多额度，禁止通过复制或多次重试绕过限制。不会购买额外额度。
- 通过 `getVideoStatus` 等待结果。MCP 核对原片未变、成片与原文件字节不同、时长和比例一致（允许编码取整）。校验无法判断画面修改是否符合审美或其他区域是否完全不变。

### 生成、修改与回到初版

| 目的         | 可以直接告诉 Kiro 的话                                                                                                                               |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| 生成新图     | 用豆包工作生成一张 1:1 的薄荷绿桌面音箱产品图，米白色背景，柔和棚拍光。直接保存到当前项目的 images 目录，文件名 speaker-01。完成后告诉我路径和尺寸。 |
| 接着改       | 沿用上一张图，只把背景改成深蓝色，保留主体、视角、光线和构图。用 editImage 另存新版本。                                                              |
| 从第一版重做 | 以 images/speaker-01.png 为原图，把外壳改成暖白色，其他区域保持原样，另存新文件。                                                                    |

- **保存位置**　指定目录时直接写入该目录。Kiro 会将项目相对路径转为本机绝对路径。新图未指定目录时，Windows 默认使用 `%USERPROFILE%\Pictures\Kiro-Doubao`，Mac 使用 `~/Pictures/Kiro-Doubao`。
- **改图来源**　可用 `sourcePath` 指定本地原图，或用 `sourceTaskId` 引用已完成的任务，二选一。`listRecentImages` 可按目录查最近结果。选图有歧义时先核对。默认在原图旁递增编号，例如 `speaker-01.png` → `speaker-02.png`，已有编号自动跳过，也可指定其他目录。
- **文件名**　一次一张，文件名不带扩展名。可用文字、数字、空格、下划线、圆括号和短横线。路径避免使用「」分隔符。豆包按实际格式添加 PNG、JPEG 或 WebP 后缀。相同请求会复用任务，要再生成一版请换名。
- **文件校验**　MCP 创建所需目录，用临时空文件检查写入权限后移除。飞书也需要目录访问权限。下载后 MCP 在原地检查格式、尺寸及完整性。等待中不要改动原图、移动目录或创建同名文件。以 `done` 返回的路径为准。
- **原图保护**　MCP 要求豆包只读打开原图、另存新文件，并在拿到结果时核对原图校验值。只读要求由豆包执行，MCP 不备份或还原原图。重要素材请事先备份。生成式修改可能影响未指定区域。原图改变、结果与原图完全相同或有多张同名候选时，请核对文件，工具不会自动删除或改用文生图。

### 飞书当前页面

| 页面                                       | 默认行为                                 |
| ------------------------------------------ | ---------------------------------------- |
| 豆包工作里的工作台                         | 打开空白的「新工作任务」，不跳回历史会话 |
| 空白的新工作任务                           | 直接使用当前页面                         |
| 已打开的豆包工作对话                       | 沿用当前对话，标题不限，可以连续修改     |
| 普通聊天、其他功能页、已有草稿或任务执行中 | 停止，保留现有内容                       |

要开始独立任务，先回到工作台或打开空白任务。飞书窗口可以被其他窗口遮挡，需保持展开。提交的几秒内请勿切换飞书页面、关闭窗口或编辑草稿。飞书处于前台时，工具会先等键鼠短暂空闲。

**隐私提醒**　提示词和完整目标路径会出现在豆包工作对话中。改图还会发送原图路径和失败状态文件路径，处理时可能上传图片。路径可能含用户名、项目名。只使用获准分享的素材和路径，勿提交密钥、密码、源码或未经许可的资料。

## 常见问题

| 现象                                          | 处理方式                                                                                                                      |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| 找不到 node 或 npm                            | 确认安装了 Node.js 和 npm，重开终端。Windows 下用 `npm.cmd` 避免误调用被策略限制的 `npm.ps1`                                  |
| 找不到 package.json、锁文件，或显示了其他包名 | 进入解压或克隆后包含插件源码的那一层再执行版本检查                                                                             |
| `npm ci` 下载失败或 sharp 加载失败            | 检查网络、代理、组织允许的 npm 源和本机 Node 架构，确认未禁用可选依赖，再在本机重新执行 `ci`。不要复制别人的依赖              |
| Windows 提示来自 Internet 或脚本未签名        | 核实来源并遵守本机策略。若组织允许，可在可信 ZIP 的属性中选择「解除锁定」，再解压到新目录。不要关闭系统安全策略               |
| Mac 提示辅助功能未授权                        | 检查本次实际请求权限的程序。终端成功但 Kiro 失败时，检查 Kiro 和本地助手的权限                                                |
| 同名服务、规则冲突或 JSON 错误                | 先备份，确认原注册目录和自定义内容。配置需为标准 JSON，不要删除整个文件。若安装中断，分别核对注册和规则写入结果               |
| Kiro 找不到服务、工具缺失或版本不对           | 核对安装目录和所注册的 Node 路径是否还存在。在 MCP 面板重连 kiro-doubao，打开新会话。切换 Node 版本后可能需要在原目录重新注册 |
| 飞书渲染窗口不唯一或已经切换 | 回到飞书主窗口的「豆包工作」，退出分屏或浮层，保持页面稳定后重跑 `doctor`。新版和旧版都报错时先排查飞书窗口状态，无需重复安装 |
| 找不到目标窗口或入口                          | 保持一个飞书桌面主窗口展开，进入豆包工作并展开侧栏，必要时手动打开「新工作任务」并选择「本地电脑」                            |
| 有草稿、正在操作或会话不明                    | 由本人处理草稿，等当前任务完成，再运行 `doctor` 和 `prepareTask`                                                              |
| `pending`、`uncertain` 或 `timeout`           | 保持 Kiro 和飞书运行，用原 `taskId` 调用 `getImageStatus` 或 `getVideoStatus`。核对飞书是否等待确认，避免重复提交和扣点                           |
| 豆包已下载但仍等待，或文件名被占用            | 核对目录、文件名、扩展名和读写权限。原任务超时后图片仍可能到达，其他请求请另取文件名                                          |
| `done`、`missing` 或 `failed`                 | `done` 表示成品已通过校验。`missing` 表示历史文件已移动或删除。`failed` 时查看具体原因并核对文件，不自动重发                  |

## 配置与授权

`~` 表示当前用户的个人目录。注册信息在 `~/.kiro/settings/mcp.json`，全局规则在 `~/.kiro/steering/kiro-doubao-image.md`。修改已有配置前，安装器会在同目录生成 `mcp.json.before-kiro-doubao-时间戳.bak`。该备份可能包含其他服务的密钥，请勿随包分发。

修改默认行为时，在 `mcpServers` 下找到 `kiro-doubao`，只改它的 `env`。重连服务后在 Kiro 内调用 `checkDoubao` 复核。终端自检使用终端的环境变量。

| 选项                  | 用途                                                                      |
| --------------------- | ------------------------------------------------------------------------- |
| `DOUBAO_OUTPUT_DIR`   | 新图默认目录，填写本机绝对路径。Windows JSON 路径可用正斜杠               |
| `DOUBAO_VIDEO_OUTPUT_DIR` | 文生视频默认目录，填写本机绝对路径 |
| `DOUBAO_VIDEO_TIMEOUT_MINUTES` | 视频等待时间，单位分钟，默认 20 |
| `DOUBAO_SESSION_MODE` | `auto` 优先当前工作对话，在工作台新建任务。`fixed` 只接受已打开的指定会话 |
| `DOUBAO_CONVERSATION` | 仅在 `fixed` 模式限制标题，默认「产品设计图生成」                         |

**可选的自动批准**　只有本人明确希望在所有项目中自动批准新图生成时，才在插件目录运行 Windows 的 `npm.cmd run setup -- --auto-send` 或 Mac 的 `npm run setup -- --auto-send`。这会额外批准 `generateImage`，改图和视频仍需授权。取消新图自动批准用 `npm run setup -- --manual-send`（Windows 用 `npm.cmd`）。普通 `setup` 保留现有审批设置。

任务记录保存在 Windows 的 `%LOCALAPPDATA%\KiroDoubao\data` 或 Mac 的 `~/Library/Application Support/KiroDoubao/data`。从 v0.5.0 起，新任务只在这里记录状态、路径、校验值和发送标志等信息。旧版未完成任务仍按原方式收图，历史遗留图片不批量删除。分享时请转发干净的 ZIP，不附带个人配置、依赖、历史任务或图片。

## 卸载与恢复

先等媒体任务结束。只在 Kiro 当前注册的插件目录执行。

| 操作 | Windows | macOS |
| --- | --- | --- |
| 撤销注册 | `npm.cmd run uninstallKiro` | `npm run uninstallKiro` |
| 原目录重新注册 | `npm.cmd run setup` | `npm run setup` |

卸载会移除当前目录的 MCP 注册项。全局规则与该目录的 `steering.md` 一致时才会删除。其他服务、自定义规则、插件目录、媒体及历史任务均保留。确认 Kiro 面板中服务已消失后，按需归档插件目录。

若需恢复旧版本，先在当前目录撤销注册，再回到旧目录执行安装和验证，按需恢复个人设置。不要用整份旧配置覆盖其他服务的新改动。
