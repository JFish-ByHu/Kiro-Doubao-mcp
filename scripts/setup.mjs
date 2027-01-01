import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root } from '../src/platform.mjs'
import { configFile, optionalText, ruleFile, samePath, script, withIdleQueue } from '../src/maintenance.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const normalizeRule = text => text.replace(/\r\n/g, '\n')
const defaults = ['checkDoubao', 'getImageStatus', 'listRecentImages', 'getVideoStatus', 'listRecentVideos', 'checkUpdate']
const approvals = (prior, args) => {
  const list = prior?.autoApprove ?? defaults
  if (!Array.isArray(list)) throw new Error('请检查 autoApprove 配置。')
  const tools = new Set(list)
  if (args.includes('--auto-send')) tools.add('generateImage')
  if (args.includes('--manual-send')) tools.delete('generateImage')
  tools.delete('updateMcp')
  return [...tools]
}

const replaceText = async (file, old, next) => {
  if (old === next) return
  await mkdir(dirname(file), { recursive: true })
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    if (next !== null) await writeFile(temp, next, { flag: 'wx', mode: 0o600 })
    if (await optionalText(file) !== old) throw new Error('文件已被其他程序修改，请核对 ' + file)
    if (next === null) await unlink(file)
    else await rename(temp, file)
  } finally {
    await unlink(temp).catch(() => {})
  }
}

const compileHelper = async (force, undo) => {
  const swift = join(root, 'native', 'macOS.swift')
  const output = join(root, 'native', 'doubao-ax')
  const stamp = output + '.sha256'
  const previous = await optionalText(stamp)
  const expected = process.arch + '-' + hash(await readFile(swift))
  if (!force && previous === expected && await access(output, constants.X_OK).then(() => true, () => false)) return
  const temp = output + '.' + randomUUID()
  const old = await readFile(output).catch(error => {
    if (error.code !== 'ENOENT') throw error
    return null
  })
  try {
    execFileSync('xcrun', ['swiftc', '-O', swift, '-o', temp], { timeout: 180000 })
    await rename(temp, output)
    undo.push(async () => old ? writeFile(output, old, { mode: 0o755 }) : unlink(output))
    await replaceText(stamp, previous, expected)
    undo.push(() => replaceText(stamp, expected, previous))
  } finally {
    await unlink(temp).catch(() => {})
  }
}

export const configureKiro = async (args = [], previousRule = null) => {
  const remove = args.includes('--remove')
  if (args.some(arg => !['--remove', '--auto-send', '--manual-send', '--rebuild'].includes(arg))) {
    throw new Error('不支持的安装参数。更换目录请先在旧目录执行 npm run uninstallKiro。')
  }
  const old = await optionalText(configFile)
  const config = old === null ? {} : JSON.parse(old.replace(/^\uFEFF/, ''))
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Kiro 配置不是 JSON 对象。')
  const servers = config.mcpServers ??= {}
  if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error('mcpServers 格式不正确。')
  const prior = servers['kiro-doubao']
  if (prior && !samePath(prior.args?.[0], script)) {
    throw new Error('其他目录已注册同名服务。请先在旧插件目录执行 npm run uninstallKiro，再在新目录执行 npm run setup。')
  }
  if (remove && !prior) return
  const rule = await readFile(join(root, 'steering.md'), 'utf8')
  const existing = await optionalText(ruleFile)
  // Git 更新仅对比本次快进前的原文，不猜测其他版本的规则来源。
  const managed = existing === null || [rule, previousRule].some(text =>
    text !== null && normalizeRule(existing) === normalizeRule(text))
  if (!remove && !managed) throw new Error('全局规则与安装包不同，未覆盖。请先备份并核对 ' + ruleFile)
  const nextRule = remove ? (managed ? null : existing) : rule
  const undo = []
  try {
    if (remove) {
      delete servers['kiro-doubao']
    } else {
      if (!['darwin', 'win32'].includes(process.platform)) throw new Error('支持 Windows 和 macOS。')
      if (process.platform === 'darwin') await compileHelper(args.includes('--rebuild'), undo)
      execFileSync(process.execPath, [join(root, 'scripts', 'verify.mjs')], { timeout: 30000, windowsHide: true })
      const node = await realpath(process.execPath)
      const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
      const build = createHash('sha256')
      for (const file of ['src/server.mjs', 'src/jobs.mjs', 'src/platform.mjs', 'src/video.mjs',
        'src/maintenance.mjs', 'src/updater.mjs', 'src/update-tools.mjs', 'scripts/update.mjs', 'steering.md',
        'package-lock.json', process.platform === 'darwin' ? 'native/macOS.swift' : 'native/windows.ps1']) {
        build.update(await readFile(join(root, file)))
      }
      const env = {
        DOUBAO_CONVERSATION: '产品设计图生成', DOUBAO_SESSION_MODE: 'auto', ...prior?.env,
        DOUBAO_MCP_VERSION: version + '+' + build.digest('hex').slice(0, 12)
      }
      servers['kiro-doubao'] = { ...prior, command: node, args: [script], env,
        disabled: prior?.disabled ?? false, autoApprove: approvals(prior, args) }
    }
    const next = JSON.stringify(config, null, 2) + '\n'
    const suffix = '.before-kiro-doubao-' + Date.now() + '.bak'
    for (const [path, content, replacement] of [[configFile, old, next], [ruleFile, existing, nextRule]]) {
      if (content === null || content === replacement) continue
      await copyFile(path, path + suffix, constants.COPYFILE_EXCL)
    }
    await replaceText(ruleFile, existing, nextRule)
    undo.push(() => replaceText(ruleFile, nextRule, existing))
    // 最后切换服务路径。此后 Kiro 可能立即重连。
    await replaceText(configFile, old, next)
  } catch (error) {
    for (const restore of undo.reverse()) {
      try { await restore() } catch (failure) { error.message += '。请核对恢复情况 ' + failure.message }
    }
    throw error
  }
}

if (samePath(process.argv[1], fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2)
  await withIdleQueue(() => configureKiro(args))
  console.log(args.includes('--remove') ? '已撤销本目录的 Kiro 注册，保留媒体和任务记录。' : '已注册 kiro-doubao ' + script)
}
