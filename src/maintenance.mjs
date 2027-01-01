import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { homedir } from 'node:os'
import { dataRoot, root } from './platform.mjs'

export const configFile = join(homedir(), '.kiro', 'settings', 'mcp.json')
export const ruleFile = join(homedir(), '.kiro', 'steering', 'kiro-doubao-image.md')
export const script = join(root, 'src', 'server.mjs')
export const optionalText = async path => readFile(path, 'utf8').catch(error => {
  if (error.code !== 'ENOENT') throw error
  return null
})
export const samePath = (a, b) => {
  if (typeof a !== 'string' || typeof b !== 'string') return false
  const key = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path)
  return key(a) === key(b)
}

// 与 jobs.mjs 的提交锁使用同一个文件。维护过程中不能有新任务进入。
export const withIdleQueue = async (run, base = dataRoot) => {
  await mkdir(base, { recursive: true, mode: 0o700 })
  const lock = join(base, 'queue.lock')
  try {
    await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 })
  } catch (error) {
    if (error.code !== 'EEXIST') throw error
    throw new Error('队列正忙或另一次维护尚未结束，请稍后重试。')
  }
  try {
    const active = JSON.parse(await optionalText(join(base, 'active.json')) ?? 'null')
    if (active) {
      if (!/^[0-9a-f]{24}$/.test(active.taskId)) throw new Error('请核对当前任务记录。')
      const dir = join(base, active.taskId)
      const job = JSON.parse(await optionalText(join(dir, 'task.json')) ?? 'null')
      if (!job?.image && !job?.video && !job?.failed && await optionalText(join(dir, 'sending.once')) !== null) {
        throw new Error('仍有未完成的任务，请先查询 ' + active.taskId)
      }
    }
    return await run()
  } finally {
    await unlink(lock)
  }
}
