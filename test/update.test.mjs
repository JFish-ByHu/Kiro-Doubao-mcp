import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { root } from '../src/platform.mjs'
import { supportedOrigin } from '../src/updater.mjs'
import { withIdleQueue } from '../src/maintenance.mjs'

const sandbox = async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), 'kiro update-')))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  return dir
}

test('官方 HTTPS 和 SSH 均可用，拒绝其他仓库和 URL 附加内容', () => {
  for (const prefix of ['https://github.com/', 'git@github.com:', 'ssh://git@github.com/']) {
    const repo = prefix + 'JFish-ByHu/Kiro-Doubao-mcp'
    assert.ok(supportedOrigin(repo))
    assert.ok(supportedOrigin(repo + '.git'))
    assert.ok(!supportedOrigin(repo + '.git/other'))
    assert.ok(!supportedOrigin(repo.replace('github.com', 'github.com.example.com')))
  }
})

test('维护锁阻止并发和仍在生成的任务，异常释放锁', async t => {
  const dir = await sandbox(t)
  const taskId = 'a'.repeat(24)
  await withIdleQueue(() => assert.rejects(withIdleQueue(() => assert.fail(), dir), /队列正忙/), dir)
  await mkdir(join(dir, taskId))
  await writeFile(join(dir, 'active.json'), JSON.stringify({ taskId }))
  await writeFile(join(dir, taskId, 'task.json'), JSON.stringify({ taskId, uncertain: true }))
  await writeFile(join(dir, taskId, 'sending.once'), '')
  await assert.rejects(withIdleQueue(() => assert.fail(), dir), /未完成的任务/)
  await writeFile(join(dir, taskId, 'task.json'), JSON.stringify({ taskId, failed: 'stopped' }))
  assert.equal(await withIdleQueue(() => 'ok', dir), 'ok')
})

const copyProject = async dest => {
  await mkdir(dest)
  for (const name of ['.gitignore', 'scripts', 'src', 'package.json', 'package-lock.json', 'steering.md', 'native']) {
    await cp(join(root, name), join(dest, name), { recursive: true, filter: path => !path.includes('doubao-ax') })
  }
}
const linkModules = dest => symlink(join(root, 'node_modules'), join(dest, 'node_modules'), 'junction')

const context = async t => {
  const home = await sandbox(t)
  const env = { ...process.env, USERPROFILE: home, HOME: home, LOCALAPPDATA: home,
    GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, 'gitconfig'), GIT_TERMINAL_PROMPT: '0' }
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[key]
  const run = (cwd, cmd, ...args) => execFileSync(cmd, args, {
    cwd, env, windowsHide: true, stdio: 'pipe', encoding: 'utf8', timeout: 90000
  }).trim()
  const node = (cwd, ...args) => run(cwd, process.execPath, ...args)
  assert.equal(node(home, '-p', "require('node:os').homedir()"), home)
  return { home, node, git: (cwd, ...args) => run(cwd, 'git', ...args) }
}

test('ZIP 先撤销全局注册再从新目录安装，不继承旧配置，不影响其他服务和历史记录', async t => {
  const { home, node } = await context(t)
  const app = join(home, 'new')
  const old = join(home, 'original')
  await copyProject(old)
  await copyProject(app)
  await linkModules(app)
  const info = JSON.parse(node(old, 'scripts/update.mjs', '--check'))
  assert.equal(info.state, 'manual')
  assert.match(info.message, /uninstallKiro.*克隆.*setup/)
  const file = join(home, '.kiro', 'settings', 'mcp.json')
  const rule = join(home, '.kiro', 'steering', 'kiro-doubao-image.md')
  const data = process.platform === 'darwin' ? join(home, 'Library', 'Application Support') : home
  const history = join(data, 'KiroDoubao', 'data', 'history.json')
  for (const dir of [join(home, '.kiro', 'settings'), join(home, '.kiro', 'steering'), join(data, 'KiroDoubao', 'data')]) {
    await mkdir(dir, { recursive: true })
  }
  await writeFile(history, 'saved')
  await writeFile(join(old, 'steering.md'), 'old rule\n')
  await writeFile(rule, 'old rule\r\n')
  const other = { command: 'unchanged' }
  const prior = { args: [join(old, 'src', 'server.mjs')], disabled: true,
    autoApprove: ['checkDoubao'], env: { DOUBAO_OUTPUT_DIR: 'custom' } }
  const original = JSON.stringify({ mcpServers: { other, 'kiro-doubao': prior } })
  await writeFile(file, original)
  for (const flags of [[], ['--remove']]) {
    assert.throws(() => node(app, 'scripts/setup.mjs', ...flags), /uninstallKiro/)
    assert.equal(await readFile(file, 'utf8'), original)
  }
  node(old, 'scripts/setup.mjs', '--remove')
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).mcpServers, { other })
  await assert.rejects(readFile(rule), { code: 'ENOENT' })
  node(app, 'scripts/setup.mjs')
  const service = JSON.parse(await readFile(file, 'utf8')).mcpServers['kiro-doubao']
  assert.equal(service.args[0], join(app, 'src', 'server.mjs'))
  assert.equal(service.env.DOUBAO_OUTPUT_DIR, undefined)
  assert.equal(service.disabled, false)
  assert.ok(service.autoApprove.includes('checkUpdate'))
  assert.equal(await readFile(history, 'utf8'), 'saved')
  await writeFile(rule, 'custom')
  assert.throws(() => node(app, 'scripts/setup.mjs'), /未覆盖/)
  node(app, 'scripts/setup.mjs', '--remove')
  assert.equal(await readFile(rule, 'utf8'), 'custom')
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).mcpServers, { other })
})

test('隔离 Git 快进、锁定确认版本、按需更新和校验失败回滚', async t => {
  const { home, git, node } = await context(t)
  const origin = join(home, 'origin')
  const app = join(home, 'clone')
  await copyProject(origin)
  git(origin, 'init', '-b', 'main')
  const publish = msg => {
    git(origin, 'add', '.')
    git(origin, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-m', msg)
    return git(origin, 'rev-parse', 'HEAD')
  }
  const first = publish('initial')
  git(home, 'clone', origin, app)
  await linkModules(app)
  node(app, 'scripts/setup.mjs')
  const config = join(home, '.kiro', 'settings', 'mcp.json')
  const before = await readFile(config, 'utf8')
  const approvals = JSON.parse(before).mcpServers['kiro-doubao'].autoApprove
  assert.ok(approvals.includes('checkUpdate') && !approvals.includes('updateMcp'))
  const run = expr => JSON.parse(node(app, '--input-type=module', '-e',
    "import {applyUpdate,checkUpdate} from './src/updater.mjs';const allow=url=>url.replaceAll('\\\\','/')===" +
    JSON.stringify(origin.replaceAll('\\', '/')) + ";console.log(JSON.stringify(await " + expr + '))'))
  assert.throws(() => node(app, 'scripts/update.mjs', '--check'), error => /origin/.test(error.stdout))
  assert.equal(run('checkUpdate(allow)').state, 'current')
  await writeFile(join(origin, 'README.md'), 'docs')
  const docs = publish('docs')
  assert.equal(run('checkUpdate(allow)').behind, 1)
  assert.throws(() => run("applyUpdate('" + first + "',allow)"), /重新检查/)
  await writeFile(join(app, 'private.txt'), 'local')
  assert.throws(() => run('applyUpdate(null,allow)'), /本地改动/)
  await rm(join(app, 'private.txt'))
  assert.equal(run("applyUpdate('" + docs + "',allow)").reconfigured, false)
  assert.equal(git(app, 'rev-parse', 'HEAD'), docs)
  await writeFile(join(origin, 'src', 'test-change.mjs'), 'export const ok = true')
  await writeFile(join(origin, 'steering.md'), 'new rule')
  const good = publish('runtime')
  const applied = run('applyUpdate(null,allow)')
  assert.equal(applied.state, 'updated')
  assert.equal(applied.dependencies, false)
  assert.equal(applied.reconfigured, true)
  assert.equal(applied.current, good)
  assert.equal(await readFile(join(home, '.kiro', 'steering', 'kiro-doubao-image.md'), 'utf8'), 'new rule')
  const configAfter = await readFile(config, 'utf8')
  await writeFile(join(origin, 'src', 'server.mjs'), 'throw new Error("test")')
  publish('broken')
  assert.throws(() => run('applyUpdate(null,allow)'), /已回滚/)
  assert.equal(git(app, 'rev-parse', 'HEAD'), good)
  assert.equal(git(app, 'rev-parse', 'refs/kiro-doubao/backup'), good)
  assert.equal(git(app, 'status', '--porcelain'), '')
  assert.equal(await readFile(config, 'utf8'), configAfter)
  assert.equal(JSON.parse(before).mcpServers['kiro-doubao'].args[0], join(app, 'src', 'server.mjs'))
})
