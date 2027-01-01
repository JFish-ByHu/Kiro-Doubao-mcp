import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { access, copyFile, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { root } from '../src/platform.mjs'
import { configFile, optionalText, ruleFile, samePath, script, withIdleQueue } from '../src/maintenance.mjs'

const hash = value => createHash('sha256').update(value).digest('hex')
const ruleHash = rule => hash(rule.replace(/\r\n/g, '\n'))
// 只迁移旧版本随包提供的未改动规则。用户自定义的规则保留。
const previousRules = new Set([
  'c397349656e4fa15d3cd21197a1f01d6b16f04c699dafc24e91cb2b43dbd3e81',
  'da6ed53def329f18f4c2c0e7b09c4abae24821b7e7a9093c1b0387aed634b188',
  'bbc8f7671824091c18ffc241f6e803b92389faeee8164026fdf562811fb95c72',
  '945364cceccffd3069e7f4c3de335aabb16584b9825db1ddc542d5e0a7a03a2c',
  '7f0060382856a97644f2c84703603c732b0317a9ed2a84a1175f808e97d6bcaf',
  'c41e6099cb8086389799d1114cfa6bff4b2da3ca2bd433df52a8128debab2b0f',
  '73c68b6471e4714de576f2ebcbc6af379b3903238eb494cfaf93819b4a989d7f',
  'c8bf911f502da9e242769218cbb29ff92b5f78f313036b075e3429c0b98c57ff',
  'd932a398de1719020defccd236b33e33b7a9a82bf88a4108c6784ec7bca44e28'
])

const defaults = ['checkDoubao', 'getImageStatus', 'listRecentImages', 'getVideoStatus', 'listRecentVideos']
const approvals = (prior, args) => {
  const list = prior?.autoApprove ?? defaults
  if (!Array.isArray(list)) throw new Error('请检查 autoApprove 配置。')
  const tools = new Set(list)
  if (!prior || (/^0\.[0-8]\./.test(prior.env?.DOUBAO_MCP_VERSION) &&
      defaults.every(name => tools.has(name)) && list.every(name => defaults.includes(name) || name === 'generateImage'))) {
    tools.add('checkUpdate')
  }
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
  const migrate = args.includes('--migrate')
  if (migrate && remove) throw new Error('迁移和卸载不能同时执行。')
  const old = await optionalText(configFile)
  const config = old === null ? {} : JSON.parse(old.replace(/^\uFEFF/, ''))
  if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Kiro 配置不是 JSON 对象。')
  const servers = config.mcpServers ??= {}
  if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error('mcpServers 格式不正确。')
  const prior = servers['kiro-doubao']
  if (prior && !samePath(prior.args?.[0], script)) {
    if (!migrate) throw new Error('其他目录已注册同名服务。确认迁移时在新目录执行 npm run migrate。')
    const original = prior.args?.[0]
    const oldRoot = typeof original === 'string' && dirname(dirname(original))
    if (!oldRoot || !samePath(original, join(oldRoot, 'src', 'server.mjs')) ||
        JSON.parse(await optionalText(join(oldRoot, 'package.json')) ?? '{}').name !== 'kiro-doubao-mcp') {
      throw new Error('无法确认旧安装来源。请保留旧目录并核对 Kiro 注册路径。')
    }
  }
  if (migrate && !prior) throw new Error('未发现旧注册，请改用 npm run setup。')
  if (remove && !prior) return
  const rule = await readFile(join(root, 'steering.md'), 'utf8')
  const existing = await optionalText(ruleFile)
  const managed = existing === null || ruleHash(existing) === ruleHash(rule) || previousRules.has(ruleHash(existing)) ||
    (previousRule !== null && ruleHash(existing) === ruleHash(previousRule))
  if (!remove && !managed) throw new Error('全局规则已自定义，未覆盖。请先备份并核对 ' + ruleFile)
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
