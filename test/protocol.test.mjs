import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { join } from 'node:path'
import { root } from '../src/platform.mjs'

test('MCP 初始化、工具发现及无发送校验', async t => {
  const client = new Client({ name: 'smoke', version: '1.0.0' })
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(root, 'src', 'server.mjs')], env: process.env })
  await client.connect(transport)
  t.after(() => client.close())
  const { tools } = await client.listTools()
  assert.equal(client.getServerVersion().version, '0.9.1')
  for (const name of ['generateImage', 'editImage', 'editVideo', 'generateVideo', 'imageToVideo']) {
    const tool = tools.find(item => item.name === name)
    for (const description of [tool.description, tool.inputSchema.properties.prompt.description]) {
      assert.match(description, /逐字复制用户或.*Skill/)
      assert.match(description, /禁止扩写/)
      assert.doesNotMatch(description, /构图|比例|光影|材质/)
    }
  }
  assert.deepEqual(tools.map(item => item.name).sort(), ['checkDoubao', 'checkUpdate', 'editImage', 'editVideo', 'generateImage', 'generateVideo', 'getImageStatus',
    'getVideoStatus', 'imageToVideo', 'listRecentImages', 'listRecentVideos', 'updateMcp'])
  assert.equal(tools.find(tool => tool.name === 'checkUpdate').annotations.readOnlyHint, true)
  assert.equal(tools.find(tool => tool.name === 'updateMcp').annotations.destructiveHint, true)
  const unsafe = await client.callTool({ name: 'updateMcp', arguments: { target: 'main' } })
  assert.equal(unsafe.isError, true)
  for (const name of ['generateVideo', 'imageToVideo']) {
    const { duration, model } = tools.find(tool => tool.name === name).inputSchema.properties
    assert.equal(duration.minimum, 4)
    assert.equal(duration.maximum, 30)
    assert.ok(model.enum.includes('seedance_2.0_fast'))
    const blocked = await client.callTool({ name, arguments: { prompt: '镜头推进', duration: 3, outputDir: 'relative' } })
    assert.equal(blocked.isError, true)
    assert.match(blocked.content[0].text, /视频最短 4 秒/)
  }
  const videoEdit = tools.find(tool => tool.name === 'editVideo')
  assert.deepEqual(Object.keys(videoEdit.inputSchema.properties).sort(),
    ['fileName', 'model', 'outputDir', 'prompt', 'sourcePath', 'sourceTaskId'])
  assert.equal(videoEdit.annotations.readOnlyHint, false)
  const videos = await client.callTool({ name: 'listRecentVideos', arguments: { directory: join(root, 'test') } })
  assert.ok(Array.isArray(videos.structuredContent.videos))
  for (const [name, args] of [
    ['editVideo', { prompt: '换背景' }],
    ['imageToVideo', { prompt: '镜头推进' }],
    ['generateVideo', { prompt: '海景', outputDir: 'relative' }],
    ['getVideoStatus', { taskId: '0'.repeat(24) }]
  ]) {
    const result = await client.callTool({ name, arguments: args })
    assert.equal(result.isError, true)
  }
  const editTool = tools.find(tool => tool.name === 'editImage')
  assert.deepEqual(editTool.inputSchema.required, ['prompt'])
  assert.ok(editTool.inputSchema.properties.sourcePath && editTool.inputSchema.properties.sourceTaskId)
  const badEdit = await client.callTool({ name: 'editImage', arguments: { prompt: '换背景' } })
  assert.equal(badEdit.isError, true)
  const recent = await client.callTool({ name: 'listRecentImages', arguments: { directory: join(root,'test'), limit: 2 } })
  assert.ok(Array.isArray(recent.structuredContent.images))
  const invalid = await client.callTool({ name: 'generateImage', arguments: { prompt: '测试', outputDir: 'relative' } })
  assert.equal(invalid.isError, true)
  const missing = await client.callTool({ name: 'getImageStatus', arguments: { taskId: '0'.repeat(24) } })
  assert.equal(missing.isError, true)
  if (process.env.TEST_LIVE === '1') {
    const check = await client.callTool({ name: 'checkDoubao', arguments: {} })
    assert.equal(check.structuredContent?.ok, true, check.content[0].text)
    assert.equal(check.structuredContent?.adapter, '0.9.1')
    assert.ok(check.structuredContent.conversation.length > 0)
    assert.ok(['blank', 'conversation'].includes(check.structuredContent.route))
    if (check.structuredContent.needsNavigation) {
      assert.equal(check.structuredContent.local, null)
      assert.match(check.structuredContent.message, /generateImage/)
      assert.match(check.structuredContent.message, /editImage/)
    } else {
      assert.equal(check.structuredContent.local, true)
    }
  }
})
