import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { createQueue } from '../src/jobs.mjs'
import { checkVideoSource, verifyVideo, videoEditRequestIssue, videoModels } from '../src/video.mjs'
import sharp from 'sharp'
import { BufferTarget, EncodedPacket, EncodedVideoPacketSource, Mp4OutputFormat, Output } from 'mediabunny'

// 用两张纯色 AVIF 的 AV1 数据封装 MP4，无需外部视频或编码器。
const makeClip = async ({ width = 64, height = 48, duration = 4, color = '#00aaff' } = {}) => {
  const target = new BufferTarget()
  const output = new Output({ format: new Mp4OutputFormat({ fastStart: 'in-memory' }), target })
  const source = new EncodedVideoPacketSource('av1')
  output.addVideoTrack(source)
  await output.start()
  for (const [index, background] of [color, '#00ff88'].entries()) {
    const avif = await sharp({ create: { width, height, channels: 3, background } }).avif().toBuffer()
    const frame = avif.subarray(avif.indexOf('mdat') + 4)
    await source.add(new EncodedPacket(frame, 'key', index * duration / 2, duration / 2), {
      decoderConfig: { codec: 'av01.0.00M.08', codedWidth: width, codedHeight: height }
    })
  }
  await output.finalize()
  return Buffer.from(target.buffer)
}

const fixture = async t => {
  const dir = await mkdtemp(join(tmpdir(), 'doubao-video-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const base = join(dir, 'data')
  const calls = []
  const native = async (action, message, marker) => {
    assert.equal(action, 'send')
    calls.push(message)
    await writeFile(marker, '', { flag: 'wx' })
  }
  const queue = createQueue({ base, native, waitMs: 2500, pollMs: 120 })
  const params = { prompt: '  缓慢推进 "镜头"\nKeep  green!  ', outputDir: dir, fileName: '成品 01' }
  const path = join(dir, '成品 01.mp4')
  return { queue, params, base, dir, path, calls }
}

test('文生和图生在访问飞书、首帧和任务目录前拦截无效时长', async t => {
  const { queue, params, base, calls } = await fixture(t)
  for (const generate of [queue.generateVideo, queue.imageToVideo]) {
    for (const duration of [3, 3.99, 31]) {
      await assert.rejects(generate({ ...params, duration }), /4–15 秒.*4–30 秒/)
    }
    for (const model of ['seedance_2.0', 'seedance_2.0_fast', 'seedance_2.0_mini']) {
      await assert.rejects(generate({ ...params, model, duration: 16 }), /16 秒.*4–15 秒/)
    }
  }
  assert.deepEqual(calls, [])
  await assert.rejects(realpath(base), { code: 'ENOENT' })
})

test('支持各系列时长上限，明确指定的模型参与任务去重并原样传递', async t => {
  const { params, base } = await fixture(t)
  const messages = []
  const native = async (_, message, marker) => {
    messages.push(message)
    await writeFile(marker, '')
    await writeFile(join(dirname(marker), 'video-unavailable.txt'), '')
  }
  const queue = createQueue({ base, native })
  const ids = new Set()
  for (const model of videoModels) {
    const duration = model.startsWith('seedance_2.0') ? 15 : 30
    const result = await queue.generateVideo({ ...params, model, duration })
    ids.add(result.taskId)
    assert.ok(messages.at(-1).includes('仅使用模型 ' + model))
    assert.ok(messages.at(-1).includes('时长 ' + duration + ' 秒'))
  }
  assert.equal(ids.size, videoModels.length)
  await queue.generateVideo({ ...params, duration: 30 })
  assert.match(messages.at(-1), /2.5 或 2.6 系列/)
})

test('文生视频原文和技术参数分开，确认后直接收 MP4，同名图片不影响结果', async t => {
  const { queue, params, path, calls, dir } = await fixture(t)
  await writeFile(join(dir, '成品 01.png'), 'ignore')
  const request = { ...params, duration: 4, aspectRatio: '4:3', resolution: '64x48' }
  const pending = await queue.generateVideo(request)
  assert.equal(pending.state, 'pending')
  assert.match(pending.message, /getVideoStatus/)
  assert.ok(calls[0].includes(JSON.stringify(params.prompt)))
  assert.ok(calls[0].includes('「' + path + '」'))
  assert.match(calls[0], /文生视频.*4 秒.*4:3.*64x48.*不购买额外额度/)
  assert.doesNotMatch(calls[0], /首帧|[\n\r]/)
  const query = { taskId: pending.taskId }
  await assert.rejects(queue.status(query), /类型不匹配/)
  await assert.rejects(queue.generate({ ...params, fileName: 'other' }), /上一个任务/)
  await writeFile(path, await makeClip())
  const result = await queue.videoStatus(query)
  assert.equal(result.state, 'done')
  assert.equal(result.path, path)
  assert.equal(result.duration, 4)
  assert.equal(result.codec, 'av1')
  assert.deepEqual([result.width, result.height], [64, 48])
  assert.deepEqual(await queue.generateVideo(request), result)
  assert.equal(calls.length, 1)
  assert.deepEqual(await queue.recent({}), { images: [] })
  assert.equal((await queue.recentVideos({ directory: dir })).videos[0].taskId, pending.taskId)
  await assert.rejects(queue.generateVideo({ ...request, duration: 5 }), /同名视频/)
  await assert.rejects(queue.imageToVideo({ ...params, sourceTaskId: pending.taskId }), /没有已完成的图片/)
})

test('已完成图片可作首帧，首帧路径和任务号复用同一视频，校验原图未变', async t => {
  const { queue, params, dir, base, calls } = await fixture(t)
  const image = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#0088ff' } }).png().toBuffer()
  const sourcePath = join(dir, '首帧.png')
  const sourceQueue = createQueue({ base, native: async (_, message, marker) => {
    await writeFile(marker, '')
    await writeFile(sourcePath, image)
  } })
  const source = await sourceQueue.generate({ ...params, fileName: '首帧' })
  const request = { prompt: '让水面动起来', sourceTaskId: source.taskId }
  const pending = await queue.imageToVideo(request)
  assert.match(calls[0], /图生视频.*只读打开原图.*首帧.*禁止换图或改用文生视频/)
  assert.ok(calls[0].includes('「' + sourcePath + '」'))
  assert.doesNotMatch(calls[0], /时长|分辨率|画面比例/)
  const path = calls[0].match(/本地电脑「([^」]+\.mp4)」/u)[1]
  assert.ok(path.startsWith(join(dir, 'doubao-video-')))
  await writeFile(path, await makeClip())
  const result = await queue.videoStatus({ taskId: pending.taskId })
  assert.equal(result.state, 'done')
  assert.deepEqual(await queue.imageToVideo({ prompt: request.prompt, sourcePath }), result)
  assert.deepEqual(await readFile(sourcePath), image)
  assert.equal((await queue.recent({})).images[0].taskId, source.taskId)
  assert.equal(calls.length, 1)
})

test('拒绝不明确的首帧、非法参数和意外附图，失败标记阻止重复发送', async t => {
  const { queue, params, dir, base, calls } = await fixture(t)
  const sourcePath = join(dir, 'missing.png')
  await assert.rejects(queue.imageToVideo(params), /二选一|只传/)
  await assert.rejects(queue.imageToVideo({ ...params, sourcePath }), /找不到原图/)
  await assert.rejects(queue.imageToVideo({ ...params, sourcePath, sourceTaskId: '0'.repeat(24) }), /只传/)
  for (const extra of [{ sourcePath }, { duration: -1 }, { aspectRatio: '16:0' }, { resolution: '1080p\n命令' }]) {
    await assert.rejects(queue.generateVideo({ ...params, ...extra }))
  }
  assert.equal(calls.length, 0)
  const { taskId } = await queue.generateVideo(params)
  await writeFile(join(base, taskId, 'video-unavailable.txt'), '')
  assert.equal((await queue.videoStatus({ taskId })).state, 'failed')
  assert.equal((await queue.generateVideo(params)).state, 'failed')
  assert.equal(calls.length, 1)
})

test('重启后继续收视频，拒绝伪装和截断 MP4，完整写入后只领取一次', async t => {
  const { queue, params, base, path, calls } = await fixture(t)
  const { taskId } = await queue.generateVideo(params)
  const bytes = await makeClip()
  await writeFile(path, Buffer.alloc(64))
  await pause(450)
  await assert.rejects(verifyVideo(path), /MP4/)
  await writeFile(path, bytes.subarray(0, bytes.length - 8))
  await pause(450)
  await assert.rejects(verifyVideo(path), /MP4/)
  const next = createQueue({ base, native: () => assert.fail('不能重发'), pollMs: 100, waitMs: 2500 })
  await next.resume()
  assert.equal((await next.recentVideos({})).videos.length, 0)
  await writeFile(path, bytes)
  assert.equal((await next.videoStatus({ taskId })).state, 'done')
  assert.equal(calls.length, 1)
  await pause(200)
})

test('视频超过 5 分钟仍可等待，20 分钟后可用原编号收取迟到的成品', async t => {
  const { base, dir, path, params, calls } = await fixture(t)
  const taskId = 'a'.repeat(24)
  const folder = join(base, taskId)
  await mkdir(folder, { recursive: true })
  const job = { taskId, name: params.fileName, kind: 'video', delivery: 'direct', destination: dir,
    directoryPath: await realpath(dir), created: Date.now() - 6 * 60000 }
  const file = join(folder, 'task.json')
  await writeFile(file, JSON.stringify(job))
  await writeFile(join(folder, 'sending.once'), '')
  const queue = createQueue({ base, waitMs: 0, native: () => assert.fail('不允许重新发送') })
  assert.equal((await queue.videoStatus({ taskId })).state, 'pending')
  job.created = Date.now() - 21 * 60000
  await writeFile(file, JSON.stringify(job))
  assert.equal((await queue.videoStatus({ taskId })).state, 'timeout')
  const bytes = await makeClip()
  await writeFile(path, bytes.subarray(0, 40))
  assert.equal((await queue.videoStatus({ taskId })).state, 'timeout')
  await writeFile(path, bytes)
  await pause(450)
  assert.equal((await queue.videoStatus({ taskId })).state, 'done')
  assert.equal(calls.length, 0)
})

test('直接指定首帧时校验原图，原图被改动后保留视频并报告失败', async t => {
  const { queue, params, dir, path, calls } = await fixture(t)
  const sourcePath = join(dir, 'source.png')
  await sharp({ create: { width: 32, height: 32, channels: 3, background: 'green' } }).png().toFile(sourcePath)
  const { taskId } = await queue.imageToVideo({ ...params, sourcePath })
  await writeFile(sourcePath, 'changed')
  const bytes = await makeClip()
  await writeFile(path, bytes)
  const result = await queue.videoStatus({ taskId })
  assert.equal(result.state, 'failed')
  assert.match(result.message, /原图已改变/)
  assert.deepEqual(await readFile(path), bytes)
  assert.equal(calls.length, 1)
})

test('编辑可用六种画幅，支持编码尺寸取整和保留项描述', () => {
  for (const ratio of ['16:9', '9:16', '1:1', '4:3', '3:4', '21:9']) {
    const [width, height] = ratio.split(':').map(Number)
    assert.equal(checkVideoSource({ width, height, duration: 30 }), ratio)
  }
  assert.equal(checkVideoSource({ width: 854, height: 480, duration: 15 }, 'seedance_2.0'), '16:9')
  assert.equal(videoEditRequestIssue('替换音乐盒，调整色调，保持运镜不变，不要加字幕'), undefined)
  assert.match(videoEditRequestIssue('将人物的动作改成跳舞'), /重新生成/)
})

test('历史视频可连续编辑，原文无损，编号和路径复用，另存跳过已占用的版本', async t => {
  const { queue, params, dir, calls, base } = await fixture(t)
  const sourcePath = join(dir, '产品-01.mp4')
  const original = await makeClip()
  const prior = await queue.generateVideo({ ...params, fileName: '产品-01' })
  await writeFile(sourcePath, original)
  const { taskId: sourceTaskId } = await queue.videoStatus({ taskId: prior.taskId })
  await writeFile(join(dir, '产品-02.mp4'), 'reserved')
  const prompt = '  把背景换成“雪地”\n保持运镜、动作和时长不变，不加字幕。  '
  const request = { sourceTaskId, prompt, model: 'seedance_2.0_fast' }
  const edit = await queue.editVideo(request)
  assert.equal(edit.nextTool, 'getVideoStatus')
  const target = join(dir, '产品-03.mp4')
  assert.match(calls[1], /原生单视频编辑.*只读打开原视频.*4:3.*不得重试.*seedance_2.0_fast.*不购买额外额度/)
  for (const text of [JSON.stringify(prompt), '「' + target + '」', '「' + sourcePath + '」']) assert.ok(calls[1].includes(text))
  assert.doesNotMatch(calls[1], /[\n\r]/)
  await writeFile(target, await makeClip({ color: 'white' }))
  const result = await queue.videoStatus({ taskId: edit.taskId })
  assert.equal(result.state, 'done')
  assert.equal(result.sourcePath, sourcePath)
  assert.equal(result.path, target)
  assert.deepEqual(await queue.editVideo({ sourcePath, prompt, model: request.model }), result)
  assert.deepEqual(await readFile(sourcePath), original)
  assert.equal((await queue.recentVideos({ directory: dir })).videos[0].taskId, edit.taskId)
  assert.equal(calls.length, 2)
  const next = { sourceTaskId: edit.taskId, prompt: '移除桌上的杯子' }
  const { taskId } = await queue.editVideo(next)
  assert.ok(calls[2].includes('只读打开原视频「' + target + '」'))
  assert.ok(calls[2].includes('产品-04.mp4'))
  await writeFile(join(base, taskId, 'video-unavailable.txt'), '')
  const failed = await queue.videoStatus({ taskId })
  assert.equal(failed.state, 'failed')
  assert.match(failed.message, /编辑次数/)
  assert.deepEqual(await queue.editVideo(next), failed)
  assert.equal(calls.length, 3)
  await writeFile(target, original)
  await assert.rejects(queue.editVideo(next), /原任务的视频已改变/)
})

test('单视频编辑兼容没有摘要的历史任务，核对原始媒体信息并支持指定目录', async t => {
  const { queue, params, path, base, dir, calls } = await fixture(t)
  const sourceTaskId = 'e'.repeat(24)
  const source = join(dir, '旧版.mp4')
  await writeFile(source, await makeClip({ duration: 16 }))
  const { info: video } = await verifyVideo(source, { source: true })
  await mkdir(join(base, sourceTaskId), { recursive: true })
  await writeFile(join(base, sourceTaskId, 'task.json'), JSON.stringify({ taskId: sourceTaskId, kind: 'video', video, destination: dir }))
  const request = { ...params, sourceTaskId, prompt: '把杯子换成花瓶' }
  const { taskId } = await queue.editVideo(request)
  assert.match(calls[0], /2.5 或 2.6 系列/)
  await writeFile(path, await makeClip({ duration: 16, color: 'red' }))
  assert.equal((await queue.videoStatus({ taskId })).path, path)
  await writeFile(source, await makeClip())
  await assert.rejects(queue.editVideo(request), /原任务的视频已改变/)
})

test('编辑前拒绝不明确或不合规的原视频、额外参数和明确越界的修改', async t => {
  const { queue, dir, calls } = await fixture(t)
  const sourcePath = join(dir, '原片.mp4')
  const sourceTaskId = 'a'.repeat(24)
  const prompt = '换成赛博朋克风'
  await assert.rejects(queue.editVideo({ prompt }), /只传/)
  await assert.rejects(queue.editVideo({ prompt, sourceTaskId, sourcePath }), /只传/)
  await assert.rejects(queue.editVideo({ prompt, sourceTaskId }), /没有已完成的视频/)
  await assert.rejects(queue.editVideo({ prompt, sourcePath }), /找不到原视频/)
  await assert.rejects(queue.editVideo({ prompt, sourcePath: join(dir, '图片.png') }), /MP4/)
  await writeFile(sourcePath, Buffer.alloc(100))
  await assert.rejects(queue.editVideo({ prompt, sourcePath }), /MP4/)
  for (const [opts, model, reason] of [
    [{ duration: 3 }, undefined, /原片 3 秒/], [{ duration: 31 }, undefined, /原片 31 秒/],
    [{ duration: 16 }, 'seedance_2.0', /4–15 秒/], [{ width: 96 }, undefined, /原片比例/]
  ]) {
    await writeFile(sourcePath, await makeClip(opts))
    await assert.rejects(queue.editVideo({ prompt, sourcePath, model }), reason)
  }
  await writeFile(sourcePath, await makeClip())
  for (const extra of [{ duration: 4 }, { aspectRatio: '16:9' }, { resolution: '720p' }]) {
    await assert.rejects(queue.editVideo({ sourcePath, prompt, ...extra }), /Unrecognized/)
  }
  for (const [text, issue] of [['请把视频改成10秒', /时长/], ['改为9:16', /比例/],
    ['换背景，添加字幕', /后期/], ['改变运镜', /重新生成/], ['替换音频', /重新生成/]]) {
    await assert.rejects(queue.editVideo({ sourcePath, prompt: text }), issue)
  }
  await assert.rejects(queue.editVideo({ sourcePath, prompt, fileName: '原片' }), /同名视频/)
  assert.deepEqual(calls, [])
})

for (const [reason, options] of [['完全相同', {}], ['改变了原片时长', { duration: 5 }],
  ['改变了原片画面比例', { height: 64 }], ['原视频已改变', { color: 'red' }]]) {
  test('视频编辑保留异常文件并报告失败 ' + reason, async t => {
    const { queue, params, path, dir } = await fixture(t)
    const sourcePath = join(dir, '原片.mp4')
    await writeFile(sourcePath, await makeClip())
    const { taskId } = await queue.editVideo({ ...params, sourcePath, prompt: '换成暖色调' })
    if (reason === '原视频已改变') await writeFile(sourcePath, await makeClip({ color: 'white' }))
    const bytes = await makeClip(options)
    await writeFile(path, bytes)
    const result = await queue.videoStatus({ taskId })
    assert.equal(result.state, 'failed')
    assert.ok(result.message.includes(reason), result.message)
    assert.deepEqual(await readFile(path), bytes)
  })
}

for (const operation of ['generate', 'edit', 'generateVideo', 'imageToVideo', 'editVideo']) {
  test(operation + ' 点击后回执丢失，取消一次查询后仍能按原编号等待成品且只发送一次', async t => {
    const { base, dir, params } = await fixture(t)
    const video = operation.endsWith('Video')
    const sourcePath = join(dir, 'first.png')
    if (operation === 'editVideo') {
      params.prompt = '换掉画面中的产品'
      params.sourcePath = join(dir, '原片.mp4')
      await writeFile(params.sourcePath, await makeClip({ color: 'green' }))
    }
    const image = await sharp({ create: { width: 64, height: 48, channels: 3, background: 'blue' } }).png().toBuffer()
    if (operation === 'edit' || operation === 'imageToVideo') {
      await writeFile(sourcePath, await sharp(image).negate().png().toBuffer())
      params.sourcePath = sourcePath
    }
    let sent = 0
    const queue = createQueue({ base, pollMs: 100, waitMs: 3000, native: async (_, message, marker) => {
      sent++
      await writeFile(marker, '', { flag: 'wx' })
      return { confirmed: false, timings: { confirmMs: 90 } }
    } })
    const first = await queue[operation](params)
    assert.equal(first.state, 'pending')
    assert.equal(first.submission, 'unconfirmed')
    assert.equal(first.nextTool, video ? 'getVideoStatus' : 'getImageStatus')
    assert.equal(first.timings.confirmMs, 90)
    assert.deepEqual(await queue[operation](params), first)
    const query = video ? queue.videoStatus : queue.status
    const id = { taskId: first.taskId }
    const controller = new AbortController()
    const canceled = query(id, controller.signal)
    await pause(35)
    controller.abort()
    await assert.rejects(canceled, /取消|abort/i)
    const waiting = query(id)
    await pause(80)
    await writeFile(join(dir, params.fileName + (video ? '.mp4' : '.png')), video ? await makeClip() : image)
    const done = await waiting
    assert.equal(done.state, 'done')
    assert.equal(done.taskId, first.taskId)
    assert.equal(sent, 1)
  })
}
