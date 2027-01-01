import { randomUUID } from 'node:crypto'
import { execFile, spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { dataRoot, root } from './platform.mjs'

const runner = join(root, 'scripts', 'update.mjs')
export const inspectVersion = async () => {
  let output
  try {
    const result = await promisify(execFile)(process.execPath, [runner, '--check'], {
      cwd: root, windowsHide: true, timeout: 60000
    })
    output = result.stdout
  } catch (error) {
    if (!error.stdout) throw new Error('检查失败，请在插件目录执行 npm run check-update。')
    output = error.stdout
  }
  const info = JSON.parse(output)
  if (info.state === 'failed') throw new Error(info.message)
  return info
}

// 独立进程不继承 MCP 的标准输入输出。Kiro 重连时仍能完成切换并保存结果。
export const updateVersion = async ({ target }) => {
  const id = randomUUID()
  const child = spawn(process.execPath, [runner, '--worker', target, id], {
    cwd: root, detached: true, stdio: 'ignore', windowsHide: true
  })
  await once(child, 'exit')
  const result = await readFile(join(dataRoot, 'update-' + id + '.json'), 'utf8').catch(() => null)
  if (!result) throw new Error('无法确认更新结果，请执行 npm run check-update 和 npm run verify。')
  const info = JSON.parse(result)
  if (info.state === 'failed') throw new Error(info.message)
  return info
}
