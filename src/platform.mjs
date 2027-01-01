import { spawn } from 'node:child_process'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const root = fileURLToPath(new URL('../', import.meta.url))
export const platform = process.platform
export const dataRoot = join(platform === 'win32' ? process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  : join(homedir(), 'Library', 'Application Support'), 'KiroDoubao', 'data')
export const conversation = process.env.DOUBAO_CONVERSATION?.trim() || '产品设计图生成'
export const sessionMode = process.env.DOUBAO_SESSION_MODE?.trim() || 'auto'
export const defaultDir = resolve(process.env.DOUBAO_OUTPUT_DIR || join(homedir(), 'Pictures', 'Kiro-Doubao'))

export const defaultVideoDir = resolve(process.env.DOUBAO_VIDEO_OUTPUT_DIR ||
  join(homedir(), platform === 'darwin' ? 'Movies' : 'Videos', 'Kiro-Doubao'))

// 仅通过标准输入传递任务内容。子进程收到的窗口和会话名由本地配置决定。
export const runNative = async (action, message = '', marker = '') => {
  if (!['darwin', 'win32'].includes(platform)) throw new Error('仅支持 Windows 和 macOS。')
  if (!['auto', 'fixed'].includes(sessionMode)) throw new Error('DOUBAO_SESSION_MODE 只支持 auto 和 fixed。')
  const win = platform === 'win32'
  const program = win ? join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : join(root, 'native', 'doubao-ax')
  const args = win ? ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
    '-File', join(root, 'native', 'windows.ps1')] : []
  return new Promise((accept, reject) => {
    const child = spawn(program, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], timeout: 30000 })
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk })
    child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk })
    child.stdin.on('error', () => {})
    child.once('error', reject)
    child.once('close', (code, signal) => {
      if (signal) return reject(new Error('本地适配器超时或中断，请核实飞书状态。'))
      try {
        const result = JSON.parse(stdout.trim())
        if (code !== 0 || !result.ok) return reject(new Error(result.error || '操作未完成'))
        if (result.needsNavigation) {
          result.message = '检查已通过。修改已有图片请调用 editImage，生成新图请调用 generateImage，生成视频请调用 generateVideo 或 imageToVideo，修改已有视频请调用 editVideo。工具会自动打开「' + result.conversation + '」并复核本地电脑和空草稿，无需手动切换。'
        }
        accept(result)
      } catch {
        reject(new Error('本地适配器未返回有效数据。' + stderr.slice(0, 240)))
      }
    })
    child.stdin.end(JSON.stringify({ action, conversation, message, marker, mode: sessionMode }), 'utf8')
  })
}
