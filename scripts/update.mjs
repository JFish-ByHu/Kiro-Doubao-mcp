import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { dataRoot } from '../src/platform.mjs'
import { applyUpdate, checkUpdate } from '../src/updater.mjs'

const [mode, target, id] = process.argv.slice(2)
const worker = mode === '--worker'
if (worker && (!/^[a-f0-9]{40}$/.test(target) || !/^[a-f0-9-]{36}$/.test(id))) throw new Error('更新参数错误。')
let result
try {
  if (mode && !worker && mode !== '--check') throw new Error('可用命令为 npm run check-update 或 npm run update。')
  result = mode === '--check' ? await checkUpdate() : await applyUpdate(target)
} catch (error) {
  result = { state: 'failed', message: error.message }
  process.exitCode = 1
}
if (worker) {
  await mkdir(dataRoot, { recursive: true, mode: 0o700 })
  await writeFile(join(dataRoot, 'update-' + id + '.json'), JSON.stringify(result), { flag: 'wx', mode: 0o600 })
} else {
  console.log(JSON.stringify(result, null, 2))
}
