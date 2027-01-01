import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { root } from '../src/platform.mjs'

const args = process.argv.slice(2)
const remove = args.includes('--remove')
const enableSend = args.includes('--auto-send')
const configDir = join(homedir(), '.kiro', 'settings')
const steeringDir = join(homedir(), '.kiro', 'steering')
const configFile = join(configDir, 'mcp.json')
const ruleFile = join(steeringDir, 'kiro-doubao-image.md')
const rule = await readFile(join(root, 'steering.md'), 'utf8')
const readOptional = async path => readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return null
})
const old = await readOptional(configFile)
const config = old === null ? {} : JSON.parse(old.replace(/^\uFEFF/, ''))
if (!config || typeof config !== 'object' || Array.isArray(config)) throw new Error('Kiro 配置不是 JSON 对象，未更改。')
config.mcpServers ??= {}
const servers = config.mcpServers
if (typeof servers !== 'object' || Array.isArray(servers)) throw new Error('mcpServers 格式不正确，未更改。')
const prior = servers['kiro-doubao']
const script = join(root, 'src', 'server.mjs')
const existingRule = await readOptional(ruleFile)
if (prior && prior.args?.[0] !== script) throw new Error('另一个目录已注册同名服务。请在原目录操作。')
// 只迁移旧版本随包提供的未改动规则。用户自定义的规则保留。
const previousRules = new Set([
  'da6ed53def329f18f4c2c0e7b09c4abae24821b7e7a9093c1b0387aed634b188',
  'bbc8f7671824091c18ffc241f6e803b92389faeee8164026fdf562811fb95c72',
  '945364cceccffd3069e7f4c3de335aabb16584b9825db1ddc542d5e0a7a03a2c',
  '7f0060382856a97644f2c84703603c732b0317a9ed2a84a1175f808e97d6bcaf',
  'c41e6099cb8086389799d1114cfa6bff4b2da3ca2bd433df52a8128debab2b0f',
  '73c68b6471e4714de576f2ebcbc6af379b3903238eb494cfaf93819b4a989d7f',
  'c8bf911f502da9e242769218cbb29ff92b5f78f313036b075e3429c0b98c57ff',
  'd932a398de1719020defccd236b33e33b7a9a82bf88a4108c6784ec7bca44e28'
])
const upgradeRule = existingRule !== null && existingRule !== rule &&
  previousRules.has(createHash('sha256').update(existingRule.replace(/\r\n/g, '\n')).digest('hex'))
if (existingRule !== null && existingRule !== rule && !upgradeRule && !remove) throw new Error('已有同名规则且内容不同，未覆盖。')

if (!remove) {
  if (!['win32', 'darwin'].includes(process.platform)) throw new Error('支持 Windows 和 macOS。')
  if (process.platform === 'darwin') {
    execFileSync('xcrun', ['swiftc', '-O', join(root, 'native', 'macOS.swift'), '-o', join(root, 'native', 'doubao-ax')], { stdio: 'inherit' })
  }
  await import('sharp')
  await import('mediabunny')
  const node = await realpath(process.execPath)
  const autoApprove = ['checkDoubao', 'getImageStatus', 'listRecentImages', 'getVideoStatus', 'listRecentVideos']
  if (enableSend) autoApprove.push('generateImage')
  // 在原目录升级时让 Kiro 重新连接并读取新版工具列表。
  const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const build = createHash('sha256')
  for (const file of ['server.mjs', 'jobs.mjs', 'platform.mjs', 'video.mjs']) {
    build.update(await readFile(join(root, 'src', file)))
  }
  const env = {
    DOUBAO_CONVERSATION: '产品设计图生成',
    DOUBAO_SESSION_MODE: 'auto',
    DOUBAO_OUTPUT_DIR: join(homedir(), 'Pictures', 'Kiro-Doubao'),
    ...prior?.env,
    DOUBAO_MCP_VERSION: version + '+' + build.digest('hex').slice(0, 12)
  }
  servers['kiro-doubao'] = { ...prior, command: node, args: [script], env, disabled: false, autoApprove }
} else {
  delete servers['kiro-doubao']
}

await mkdir(configDir, { recursive: true })
await mkdir(steeringDir, { recursive: true })
const next = JSON.stringify(config, null, 2) + '\n'
if ((prior || !remove) && next !== old) {
  if (old !== null) {
    const backup = configFile + '.before-kiro-doubao-' + Date.now() + '.bak'
    await copyFile(configFile, backup, constants.COPYFILE_EXCL)
    console.log('已备份原配置', backup)
  }
  const temp = configFile + '.' + process.pid + '.tmp'
  await writeFile(temp, next, { flag: 'wx', mode: 0o600 })
  if (await readOptional(configFile) !== old) throw new Error('Kiro 配置已被其他程序更新，请重新运行。')
  await rename(temp, configFile)
}
if (remove) {
  if (existingRule === rule) await unlink(ruleFile)
  console.log('已移除本目录对应的 MCP 注册和未修改的规则，保留图片及任务记录。')
} else {
  if (existingRule === null) await writeFile(ruleFile, rule, { flag: 'wx', mode: 0o600 })
  if (upgradeRule) {
    if (await readOptional(ruleFile) !== existingRule) throw new Error('生图规则已被修改，未覆盖。')
    await writeFile(ruleFile, rule, { mode: 0o600 })
    console.log('已更新原版生图规则，图片和视频按用户或 Skill 的最终提示词原文转发。')
  }
  console.log('已注册 kiro-doubao', script)
  console.log(enableSend ? '已启用自动批准新图生成。改图和视频仍由 Kiro 请求授权。' : '生图、改图和视频由 Kiro 请求授权。检查、最近任务和领取结果自动批准。')
}
