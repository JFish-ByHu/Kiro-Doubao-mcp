import 'mediabunny'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { root } from '../src/platform.mjs'
import { script } from '../src/maintenance.mjs'

// 在临时用户目录启动新进程，只做初始化和工具发现，不触碰真实队列或飞书。
const { version } = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const profile = await mkdtemp(join(tmpdir(), 'kiro-doubao-verify-'))
const client = new Client({ name: 'kiro-doubao-verify', version })
try {
  const transport = new StdioClientTransport({
    command: process.execPath, args: [script],
    env: { HOME: profile, USERPROFILE: profile, LOCALAPPDATA: profile }
  })
  await client.connect(transport)
  const server = client.getServerVersion()
  if (server?.name !== 'kiro-doubao' || server.version !== version) throw new Error('MCP 版本与 package.json 不符。')
  const names = new Set((await client.listTools()).tools.map(tool => tool.name))
  for (const tool of ['checkDoubao', 'checkUpdate', 'updateMcp', 'generateImage', 'editImage',
    'getImageStatus', 'listRecentImages', 'generateVideo', 'imageToVideo', 'editVideo', 'getVideoStatus', 'listRecentVideos']) {
    if (!names.has(tool)) throw new Error('缺少工具 ' + tool)
  }
  console.log('MCP v' + version + ' 校验成功，共 ' + names.size + ' 个工具。')
} finally {
  await client.close()
  await rm(profile, { recursive: true, force: true })
}
