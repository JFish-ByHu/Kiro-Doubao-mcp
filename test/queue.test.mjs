import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, readdir, realpath, rm, mkdir, copyFile, link } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import sharp from 'sharp'
import { setTimeout as pause } from 'node:timers/promises'
import { createQueue, makeRequest } from '../src/jobs.mjs'

const fixture = async (t, implementation) => {
  const dir = await mkdtemp(join(tmpdir(), 'doubao-test-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const base = join(dir, 'data')
  const input = { prompt: '浅蓝色台灯\n方形', outputDir: join(dir, '图片 有空格'), fileName: '台灯-蓝' }
  const original = await sharp({ create: { width: 240, height: 160, channels: 3, background: '#6ebaff' } }).png().toBuffer()
  let sends = 0
  const native = async (action, message, marker) => {
    sends++
    assert.equal(action, 'send')
    const encoded = message.match(/ ("(?:[^"\\]|\\.)*") 直接下载本次图片/u)?.[1]
    assert.equal(JSON.parse(encoded), input.prompt)
    const target = message.match(/目标路径（不含扩展名）「([^」]+)」/u)?.[1]
    assert.ok(target && target.startsWith(input.outputDir))
    assert.ok(!message.includes(base))
    assert.match(message, /仅允许新建文件/)
    assert.ok(!message.includes('\n'))
    if (implementation) return implementation({ marker, original, message, target })
    await writeFile(marker, '', { flag: 'wx' })
    await writeFile(target + '.png', original, { flag: 'wx' })
  }
  const queue = createQueue({ base, native, waitMs: 1, pollMs: 5 })
  return { input, base, queue, sends: () => sends, original, path: join(input.outputDir, input.fileName + '.png') }
}

test('短提示词只转发一次，未指定名称时使用中性文件名', async t => {
  const { input, queue, sends } = await fixture(t, async ({ marker, target, message, original }) => {
    assert.equal(message.split(input.prompt).length, 2)
    assert.doesNotMatch(message, /16:9|芯片|科技感|不含文字|横版|风格|构图|光影|比例/)
    assert.match(message, /禁止扩写/)
    assert.match(message, /不购买额外额度/)
    assert.match(message, /禁止覆盖/)
    await writeFile(marker, '')
    await writeFile(target + '.png', original)
  })
  input.prompt = '薄荷绿底色的科技场景宣传图'
  delete input.fileName
  const result = await queue.generate(input)
  assert.match(result.path, /doubao-[a-f0-9]{10}\.png$/)
  assert.equal(sends(), 1)
})

test('Skill 成稿在传输前后逐字相同，保留换行、引号、参数、空格和原语言', async t => {
  const { input, queue, sends } = await fixture(t)
  input.prompt = '  Mint  GREEN "云" \\ logo\t--ar 3:2\r\n\nNegative: TEXT, blur\u2028Line\u2029End  '
  assert.equal(makeRequest(input).prompt, input.prompt)
  assert.notEqual(makeRequest(input).taskId, makeRequest({ ...input, prompt: input.prompt.trim() }).taskId)
  assert.equal((await queue.generate(input)).state,'done')
  assert.equal(sends(), 1)
})

test('空白、超长、非法控制字符和转义后超长均拒绝，不截断也不发送', async t => {
  const { input, queue, sends } = await fixture(t)
  for (const prompt of [' \t\r\n ', '英'.repeat(2401), '图\u0000', '图\u000b片', '"'.repeat(2200)]) {
    await assert.rejects(async () => queue.generate({ ...input, prompt }), /提示词/)
  }
  assert.equal(sends(), 0)
})

test('直接写入含中文和空格的目录，任务目录不留图片，重复提交不发送', async t => {
  const { input, queue, sends, original, base, path } = await fixture(t)
  const result = await queue.generate(input)
  assert.equal(result.state, 'done')
  assert.equal(result.path, path)
  assert.deepEqual(await readdir(input.outputDir), [input.fileName + '.png'])
  assert.deepEqual((await readdir(join(base, result.taskId))).sort(), ['sending.once', 'task.json'])
  assert.equal(result.width, 240)
  assert.equal(result.height, 160)
  assert.deepEqual(await readFile(result.path), original)
  assert.deepEqual(await queue.generate(input), result)
  assert.deepEqual(await queue.status({ taskId: result.taskId }), result)
  assert.equal(sends(), 1)
})

test('复用上次生图原件，真实解码成功', { skip: !process.env.TEST_PNG }, async t => {
  const { input, queue } = await fixture(t, async ({ marker, target }) => {
    await writeFile(marker, '')
    await copyFile(process.env.TEST_PNG, target + '.png')
  })
  const result = await queue.generate(input)
  assert.deepEqual(await readFile(result.path), await readFile(process.env.TEST_PNG))
  assert.equal(result.width, 1536)
})

test('同名文件在发送前被拒绝', async t => {
  const { input, queue, sends } = await fixture(t)
  await mkdir(input.outputDir)
  await writeFile(join(input.outputDir, input.fileName + '.jpg'), 'old')
  await assert.rejects(queue.generate(input), /同名/)
  assert.equal(sends(), 0)
})

test('拒绝相对路径、网络地址、目录穿越、命令控制字符以及非预期字段', () => {
  for (const params of [{ outputDir: '..' }, { outputDir: '//server/test' }, { fileName: '../img' },
    { fileName: 'NUL' }, { prompt: '\x00' }, { count: 2 }, { fileName: 'test.png' }]) {
    assert.throws(() => makeRequest({ prompt: '图', ...params }))
  }
})

test('标记存在时，即使发送确认超时也不重发，稍后领取原图', async t => {
  const { input, queue, sends, original, path } = await fixture(t, async ({ marker }) => {
    await writeFile(marker, '')
    throw new Error('不支持的模式。')
  })
  const first = await queue.generate(input)
  assert.equal(first.state, 'pending')
  assert.equal(first.submission, 'unconfirmed')
  assert.equal(first.nextTool, 'getImageStatus')
  assert.doesNotMatch(first.message, /不支持的模式/)
  assert.deepEqual(await queue.generate(input), first)
  await assert.rejects(queue.generate({ ...input, fileName: '二' }), /上一个任务/)
  await writeFile(path, original)
  assert.equal((await queue.status({ taskId: first.taskId })).state, 'done')
  assert.equal(sends(), 1)
})

test('拒绝将半张 PNG 当成结果，完整后再取', async t => {
  const { input, path, queue, original } = await fixture(t, async ({ marker, original, target }) => {
    await writeFile(marker, '')
    await writeFile(target + '.png', original.subarray(0, 100))
  })
  const first = await queue.generate(input)
  assert.equal(first.state, 'pending')
  await writeFile(path, original)
  assert.equal((await queue.status({ taskId: first.taskId })).state, 'done')
})

test('对话未就绪时不占用任务', async t => {
  const { input, queue } = await fixture(t, async () => { throw new Error('切换会话') })
  await assert.rejects(queue.generate(input), /切换会话/)
  await assert.rejects(queue.status({ taskId: makeRequest(input).taskId }), /查不到/)
})

test('并行调用只发送一次', async t => {
  const { input, queue, sends } = await fixture(t)
  const res = await Promise.allSettled([queue.generate(input), queue.generate(input)])
  assert.equal(sends(), 1)
  assert.equal(res.filter(r => r.status === 'rejected').length, 1)
})

test('确认提交即返回，文件事件唤醒多个查询，半张图不通过，耗时可在重启后读取', async t => {
  const { input, base, path, original } = await fixture(t)
  let sends = 0
  const native = async (_, message, marker) => {
    sends++
    await writeFile(marker, '', { flag: 'wx' })
    return { timings: { locateMs: 1, readyMs: 2, inputMs: 3, confirmMs: 4 } }
  }
  const queue = createQueue({ base, native, waitMs: 3000, pollMs: 30000 })
  const start = Date.now()
  const pending = await queue.generate(input)
  assert.equal(pending.state, 'pending')
  assert.ok(Date.now() - start < 2000)
  assert.equal(pending.timings.inputMs, 3)
  const query = { taskId: pending.taskId }
  const results = Promise.all([queue.status(query), queue.status(query)])
  await pause(220)
  await writeFile(path, original.subarray(0, 100))
  await pause(160)
  assert.deepEqual(await queue.recent({}), { images: [] })
  await writeFile(path, original)
  const [first, second] = await results
  assert.equal(first.state, 'done')
  assert.deepEqual(first, second)
  const { prepareMs, nativeMs, waitForFileMs, verifyMs, totalMs } = first.timings
  assert.equal(totalMs, prepareMs + nativeMs + waitForFileMs + verifyMs)
  assert.ok(waitForFileMs >= 300)
  assert.deepEqual(await createQueue({ base, native }).status(query), first)
  assert.equal(sends, 1)
})

test('已建索引可发现其他进程的新任务，并跳过已移走的成品', async t => {
  const { input, base, queue, original } = await fixture(t)
  const first = await queue.generate(input)
  assert.equal((await queue.recent({})).images[0].taskId, first.taskId)
  await pause(15)
  const next = { ...input, fileName: '另一个窗口' }
  const native = async (_, message, marker) => {
    await writeFile(marker, '')
    await writeFile(join(next.outputDir, next.fileName + '.png'), original)
  }
  const second = await createQueue({ base, native }).generate(next)
  assert.equal((await queue.recent({ limit: 1 })).images[0].taskId, second.taskId)
  await rm(second.path)
  assert.equal((await queue.recent({ limit: 1 })).images[0].taskId, first.taskId)
})

test('后台校验迟到的目标文件且忽略其他文件', async t => {
  const { input, queue, base, original, sends, path } = await fixture(t, async ({ marker }) => {
    await writeFile(marker, '')
  })
  const result = await queue.generate(input)
  assert.equal(result.state, 'pending')
  await writeFile(join(input.outputDir,'其他图片.png'), original)
  await writeFile(join(base, result.taskId, 'result.png'), original)
  assert.equal((await queue.status({ taskId: result.taskId })).state, 'pending')
  await writeFile(path, original)
  for (let step = 0; step < 40; step++) {
    await pause(25)
    if ((await queue.recent({})).images.length) break
  }
  assert.equal((await queue.recent({})).images[0]?.taskId, result.taskId)
  assert.deepEqual(await readFile(path), original)
  assert.equal(sends(), 1)
  await pause(30)
})

for (const ext of ['.JPG', '.jpeg', '.webp']) test('直接接收真实格式 ' + ext, async t => {
  const { input, queue } = await fixture(t, async ({ marker, target, original }) => {
    await writeFile(marker, '')
    const image = sharp(original)
    await writeFile(target + ext, await (ext === '.webp' ? image.webp() : image.jpeg()).toBuffer())
  })
  const result = await queue.generate(input)
  assert.equal(result.state, 'done')
  assert.equal(result.path, join(input.outputDir, input.fileName + ext))
  assert.equal(result.format, ext === '.webp' ? 'webp' : 'jpeg')
})

test('旧版待收图任务重启后仍能完成，旧记录不会重新提交', async t => {
  const { input, queue, base, original, sends, path } = await fixture(t)
  const { taskId, name, destination } = makeRequest(input)
  const folder = join(base, taskId)
  await mkdir(folder, { recursive: true })
  await writeFile(join(folder, 'task.json'), JSON.stringify({ taskId, name, destination, created: Date.now() }))
  await writeFile(join(folder, 'sending.once'), '')
  await writeFile(join(folder, 'result.png'), original)
  assert.equal((await queue.status({ taskId })).path, path)
  assert.deepEqual(await readFile(path), original)
  assert.equal((await queue.generate(input)).state, 'done')
  assert.equal(sends(), 0)
})

test('中途重启后继续从指定目录收图，核验不调用发送', async t => {
  const { input, base, original, path } = await fixture(t)
  await mkdir(input.outputDir)
  const { taskId, name, destination } = makeRequest(input)
  const folder = join(base, taskId)
  await mkdir(folder, { recursive: true })
  const job = { taskId, name, destination, directoryPath: await realpath(destination), delivery: 'direct', created: Date.now() }
  await writeFile(join(folder, 'task.json'), JSON.stringify(job))
  await writeFile(join(folder, 'sending.once'), '')
  await writeFile(join(base, 'active.json'), JSON.stringify({ taskId }))
  const queue = createQueue({ base, native: () => assert.fail('重启不能发送'), pollMs: 10 })
  await queue.resume()
  await writeFile(path, original, { flag: 'wx' })
  for (let retry = 0; retry < 50 && !(await queue.recent({})).images.length; retry++) await pause(20)
  assert.equal((await queue.recent({})).images[0]?.taskId, taskId)
  assert.equal((await queue.status({ taskId })).path, path)
  assert.deepEqual((await readdir(folder)).sort(), ['sending.once', 'task.json'])
})

test('提交前出现的同名文件不能作为本次结果，文件仍保留', async t => {
  const { input, queue, path, original } = await fixture(t, async ({ marker, target, original }) => {
    await writeFile(target + '.png', original)
    await pause(35)
    await writeFile(marker, '')
  })
  assert.equal((await queue.generate(input)).state, 'failed')
  assert.deepEqual(await readFile(path), original)
})

test('超时的旧请求仍保留目标名，不会领取另一个任务的结果', async t => {
  const { input, base, queue, sends } = await fixture(t)
  const { taskId, name, destination } = makeRequest({ ...input, prompt: '此前请求' })
  const folder = join(base, taskId)
  await mkdir(folder, { recursive: true })
  await mkdir(destination)
  await writeFile(join(folder, 'task.json'), JSON.stringify({ taskId, name, destination, delivery: 'direct', directoryPath: await realpath(destination), created: 1 }))
  await writeFile(join(folder, 'sending.once'), '')
  await assert.rejects(queue.generate(input), /占用/)
  assert.equal(sends(), 0)
})

test('多张同名候选保留原状且不登记为成功', async t => {
  const { input, queue } = await fixture(t, async ({ marker, target, original }) => {
    await writeFile(marker, '')
    await writeFile(target + '.png', original)
    await writeFile(target + '.webp', await sharp(original).webp().toBuffer())
  })
  assert.equal((await queue.generate(input)).state, 'failed')
  assert.equal((await readdir(input.outputDir)).length, 2)
  assert.deepEqual(await queue.recent({}), { images: [] })
})

test('拒绝把已有文件的硬链接当作新图', async t => {
  const { input, queue } = await fixture(t, async ({ marker, target, original }) => {
    await writeFile(marker, '')
    await writeFile(target + '-other.png', original)
    await link(target + '-other.png', target + '.png')
  })
  assert.equal((await queue.generate(input)).state, 'failed')
})

test('任务记录目录不能用作图片目录，目标是文件时也不发送', async t => {
  const { input, queue, base, sends } = await fixture(t)
  await assert.rejects(queue.generate({ ...input, outputDir: join(base, 'images') }), /任务记录目录/)
  await writeFile(input.outputDir, 'existing')
  await assert.rejects(queue.generate(input))
  assert.equal(sends(), 0)
})

test('查询等待短时文件锁释放，不会再次提交生图', async t => {
  const { input, queue, sends, base } = await fixture(t)
  const result = await queue.generate(input)
  const lock = join(base, 'queue.lock')
  await writeFile(lock, String(process.pid))
  const query = queue.status({ taskId: result.taskId })
  await pause(100)
  await rm(lock)
  assert.equal((await query).state, 'done')
  assert.equal(sends(), 1)
})
