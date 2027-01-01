import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdtemp, readFile, rename, rm } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { root } from './platform.mjs'
import { configFile, optionalText, samePath, script, withIdleQueue } from './maintenance.mjs'

const localGuide = '本地安装不支持 Git 更新。请先在旧目录执行 npm run uninstallKiro 撤销全局注册，再克隆仓库，依次执行 npm ci 和 npm run setup。'

export const supportedOrigin = url =>
  /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)JFish-ByHu\/Kiro-Doubao-mcp(?:\.git)?\/?$/i.test(url)

const git = (...args) => {
  try {
    return execFileSync('git', args, {
      cwd: root, encoding: 'utf8', windowsHide: true, timeout: 45000,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' }
    }).trim()
  } catch (error) {
    if (error.code === 'ENOENT') throw new Error('未找到 Git，请安装 Git 并重启 Kiro。')
    if (args[0] === 'fetch') throw new Error('无法拉取 origin/main，请在终端检查网络、GitHub 读取权限及 HTTPS 或 SSH 连接。')
    throw new Error('Git ' + args[0] + ' 未成功，请核对仓库状态。')
  }
}
const head = () => git('rev-parse', 'HEAD')
const assertClean = () => {
  if (git('branch', '--show-current') !== 'main') throw new Error('仅允许在 main 分支更新，请先检查分支。')
  if (git('status', '--porcelain', '--untracked-files=normal')) throw new Error('存在本地改动或未跟踪文件，请先处理，未覆盖。')
  const admin = git('rev-parse', '--absolute-git-dir')
  for (const state of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-apply', 'rebase-merge']) {
    if (existsSync(join(admin, state))) throw new Error('请先完成本地 Git 操作。')
  }
}

export const checkUpdate = async (acceptOrigin = supportedOrigin) => {
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (!existsSync(join(root, '.git'))) {
    return { mode: 'local', state: 'manual', version, message: localGuide }
  }
  if (!samePath(git('rev-parse', '--show-toplevel'), root) || !acceptOrigin(git('remote', 'get-url', 'origin'))) {
    throw new Error('请核对插件根目录和 origin，仅支持 GitHub 的 JFish-ByHu/Kiro-Doubao-mcp 仓库。')
  }
  const current = head()
  const branch = git('branch', '--show-current')
  const dirty = Boolean(git('status', '--porcelain', '--untracked-files=normal'))
  git('fetch', '--no-tags', '--no-recurse-submodules', 'origin', 'refs/heads/main:refs/remotes/origin/main')
  const target = git('rev-parse', 'refs/remotes/origin/main')
  const [ahead, behind] = git('rev-list', '--left-right', '--count', current + '...' + target).split(/\s+/).map(Number)
  const latest = JSON.parse(git('show', target + ':package.json'))
  if (latest.name !== 'kiro-doubao-mcp') throw new Error('远程项目名称不匹配。')
  const commits = behind ? git('log', '-10', '--format=%h %s', current + '..' + target).split('\n') : []
  const state = ahead ? (behind ? 'diverged' : 'ahead') : behind ? 'available' : 'current'
  return { mode: 'git', branch, dirty, version, latestVersion: latest.version, state, current, target, ahead, behind, commits }
}

// 忽略仅由项目版本号变化造成的锁文件差异。
const dependencyKey = ref => {
  const manifest = JSON.parse(git('show', ref + ':package.json'))
  const lock = JSON.parse(git('show', ref + ':package-lock.json'))
  delete lock.version
  if (lock.packages?.['']) delete lock.packages[''].version
  const keys = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'overrides', 'workspaces']
  return JSON.stringify([keys.map(key => manifest[key]), lock])
}

const installDependencies = async dir => {
  for (const file of ['package.json', 'package-lock.json']) await copyFile(join(root, file), join(dir, file))
  const cli = process.env.npm_execpath || join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const useNode = existsSync(cli)
  if (!useNode && process.platform === 'win32') throw new Error('未找到 npm，请从终端执行 npm.cmd run update。')
  try {
    execFileSync(useNode ? process.execPath : 'npm', [
      ...(useNode ? [cli] : []), 'ci', '--no-audit', '--no-fund'
    ], { cwd: dir, windowsHide: true, timeout: 300000, stdio: ['ignore', 'pipe', 'pipe'] })
  } catch {
    throw new Error('新依赖安装失败，请检查 Node.js、npm 和网络。')
  }
}

// 生产入口只使用默认 origin 校验。测试在隔离的本地仓库中注入校验函数。
export const applyUpdate = async (expected, acceptOrigin = supportedOrigin) => {
  if (!existsSync(join(root, '.git'))) throw new Error(localGuide)
  assertClean()
  const plan = await checkUpdate(acceptOrigin)
  if (expected && expected !== plan.target) throw new Error('远端版本已变化，请重新检查并确认提交。')
  if (plan.ahead) throw new Error('本地有未推送提交或分支已分叉，无法快进更新。')
  if (!plan.behind) return plan
  return withIdleQueue(async () => {
    assertClean()
    const { current, target } = plan
    if (head() !== current) throw new Error('本地版本已变化，请重新检查。')
    const config = JSON.parse((await optionalText(configFile) ?? '{}').replace(/^\uFEFF/, ''))
    if (!samePath(config.mcpServers?.['kiro-doubao']?.args?.[0], script)) {
      throw new Error('当前克隆尚未注册。如有旧安装，请先在旧目录执行 npm run uninstallKiro，再在此目录执行 npm run setup。')
    }
    const changed = git('diff', '--name-only', current, target).split('\n')
    const runtime = changed.some(file => !/^(?:README\.md|test\/|docs\/|\.github\/|\.gitignore$)/.test(file))
    const modules = join(root, 'node_modules')
    const dependencies = !existsSync(modules) || (changed.some(file => ['package.json', 'package-lock.json'].includes(file)) &&
      dependencyKey(current) !== dependencyKey(target))
    const previousRule = await readFile(join(root, 'steering.md'), 'utf8')
    const backup = 'refs/kiro-doubao/backup'
    git('update-ref', backup, current)
    let stage
    let saved = false
    let installed = false
    let merged = false
    let preserve = false
    try {
      git('merge', '--ff-only', '--no-overwrite-ignore', target)
      merged = true
      if (dependencies) {
        stage = await mkdtemp(join(dirname(resolve(root)), '.kiro-doubao-update-'))
        await installDependencies(stage)
        if (existsSync(modules)) {
          await rename(modules, join(stage, 'previous'))
          saved = true
        }
        await rename(join(stage, 'node_modules'), modules)
        installed = true
      }
      assertClean()
      if (head() !== target) throw new Error('更新过程中本地提交已改变。')
      if (runtime || dependencies) {
        // 快进后加载新版安装器，先验证 MCP，最后写入注册信息。
        const { configureKiro } = await import('../scripts/setup.mjs')
        await configureKiro([], previousRule)
      }
      return { mode: 'git', state: 'updated', previous: current, current: target, version: plan.latestVersion, dependencies, reconfigured: runtime || dependencies,
        message: '更新完成。若 Kiro 未自动重连，请在 MCP 面板重连 kiro-doubao。' }
    } catch (error) {
      if (!merged) throw error
      try {
        if (installed) await rename(modules, join(stage, 'node_modules'))
        if (saved) await rename(join(stage, 'previous'), modules)
        if (head() !== target) throw new Error('分支已变化')
        assertClean()
        // 只撤回本次快进，不丢弃用户新修改的文件。
        git('reset', '--keep', current)
      } catch (restoreError) {
        preserve = true
        throw new Error(error.message + '。自动恢复未完成，请核对 ' + backup + ' 和 ' + (stage || root) + '。' + restoreError.message)
      }
      throw new Error(error.message + '。已回滚到 ' + current.slice(0, 12))
    } finally {
      if (stage && !preserve) await rm(stage, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
    }
  })
}
