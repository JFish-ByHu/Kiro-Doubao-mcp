import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, writeFile, rm, access } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import sharp from 'sharp'
import { createQueue } from '../src/jobs.mjs'

const readPaths = message => ({
  source: message.match(/打开原图「([^」]+)」/u)?.[1],
  target: message.match(/目标路径（不含扩展名）「([^」]+)」/u)?.[1],
  failure: message.match(/状态文件「([^」]+)」/u)?.[1]
})

const prepare = async (t, mode = 'ok') => {
  const dir = await mkdtemp(join(tmpdir(), 'doubao-edit-'))
  t.after(() => rm(dir, { recursive:true, force:true }))
  const base = join(dir, 'tasks')
  const sourcePath = join(dir, '云朵-01.png')
  const original = await sharp({ create: { width: 96, height: 64, channels: 3, background: '#799cff' } }).png().toBuffer()
  const edited = await sharp(original).modulate({ brightness: 0.7 }).png().toBuffer()
  await writeFile(sourcePath, original)
  const sent = []
  const native = async (_, message, marker) => {
    const folder = dirname(marker)
    sent.push(message)
    const { source, target, failure } = readPaths(message)
    assert.ok(target && !target.startsWith(base))
    assert.ok(!message.includes('reference.png'))
    assert.deepEqual(await readdir(folder), ['task.json'])
    if (source) {
      assert.deepEqual(await readFile(source), original)
      assert.equal(failure, join(folder,'edit-unavailable.txt'))
      assert.ok(message.includes('不要从零文生图'))
      assert.ok(message.includes('只读'))
      assert.notEqual(source, target + '.png')
    }
    if (mode === 'blocked') throw new Error('草稿')
    await writeFile(marker, '', {flag:'wx'})
    if (mode === 'unavailable') return writeFile(failure,'no')
    if (mode === 'changed') await writeFile(source, edited)
    await writeFile(target + '.png', mode === 'same' || !source ? original : edited, { flag: 'wx' })
  }
  const q = createQueue({ base, native, waitMs: 1, pollMs: 5 })
  return { q, dir, base, sourcePath, original, edited, sent }
}
const prompt = '只将背景改为深蓝色'
test('改图原文可改变比例，不添加固定构图或视角要求', async t => {
  const { q, sourcePath, sent } = await prepare(t)
  const originalText = '调整为 1:1\nKeep "Mint"  unchanged.'
  await assert.rejects(q.edit({ sourcePath, prompt: '字'.repeat(2001) }))
  assert.equal((await q.edit({ sourcePath, prompt: originalText })).state, 'done')
  assert.equal(sent.length, 1)
  const encoded = sent[0].match(/ ("(?:[^"\\]|\\.)*") 直接下载本次图片/u)?.[1]
  assert.equal(JSON.parse(encoded), originalText)
  assert.doesNotMatch(sent[0], /构图|视角|比例|原图尺寸|深蓝色/)
  assert.match(sent[0], /禁止修改、覆盖、移动或删除原图文件/)
})
test('改图直接读取原图，原目录另存，自动编号并防重复',async t=>{
  const { q,dir,base,sourcePath,original,edited,sent }=await prepare(t)
  const result=await q.edit({sourcePath,prompt})
  assert.equal(result.state,'done')
  assert.equal(result.path,join(dir,'云朵-02.png'))
  assert.deepEqual(await readFile(sourcePath),original)
  assert.deepEqual(await readFile(result.path),edited)
  assert.equal(readPaths(sent[0]).source, sourcePath)
  assert.deepEqual((await readdir(join(base,result.taskId))).sort(), ['sending.once', 'task.json'])
  assert.deepEqual(await q.edit({sourcePath,prompt}),result)
  assert.equal(sent.length,1)
  assert.equal((await q.recent({directory:dir})).images[0].taskId,result.taskId)
  assert.equal((await q.recent({directory:base})).images.length,0)
})
test('指定另存目录直接写入且不复制参考图', async t => {
  const { q, dir, base, sourcePath, original, edited, sent } = await prepare(t)
  const outputDir = join(dir, '项目 2', '成品')
  const result = await q.edit({ sourcePath, prompt, outputDir, fileName: '云端-成品' })
  assert.equal(result.path, join(outputDir,'云端-成品.png'))
  assert.deepEqual(await readdir(outputDir), ['云端-成品.png'])
  assert.equal(readPaths(sent[0]).source, sourcePath)
  assert.deepEqual(await readFile(sourcePath), original)
  assert.deepEqual(await readFile(result.path), edited)
  assert.deepEqual((await readdir(join(base,result.taskId))).sort(), ['sending.once', 'task.json'])
})
test('按已完成任务编号修改并跳过被占用的版本号',async t=>{
  const { q,dir,original }=await prepare(t)
  const gen=await q.generate({prompt:'原图',outputDir:dir,fileName:'星空-01'})
  await writeFile(join(dir,'星空-02.webp'),original)
  const modified=await q.edit({sourceTaskId:gen.taskId,prompt})
  assert.equal(modified.path,join(dir,'星空-03.png'))
  assert.deepEqual(await readFile(gen.path),original)
})
test('连续编辑使用上次结果，指定原任务可回到初版，两条路径都不改动旧文件', async t => {
  const { dir, base, original, edited } = await prepare(t)
  const darker = await sharp(edited).modulate({ brightness: 0.7 }).png().toBuffer()
  const inputs = []
  const native = async (_, message, marker) => {
    const { source, target } = readPaths(message)
    if (source) inputs.push(await readFile(source))
    await writeFile(marker, '', { flag: 'wx' })
    await writeFile(target + '.png', [original, edited, darker, edited][inputs.length], { flag: 'wx' })
  }
  const q = createQueue({ base, native, waitMs: 1, pollMs: 5 })
  const first = await q.generate({ prompt: '生成蓝色云朵', outputDir: dir, fileName: '云端-01' })
  const second = await q.edit({ sourceTaskId: first.taskId, prompt })
  const latest = await q.recent({ directory: dir + '/', limit: 1 })
  assert.equal(latest.images[0].taskId, second.taskId)
  const third = await q.edit({ sourceTaskId: latest.images[0].taskId, prompt: '背景再暗一些' })
  const fourth = await q.edit({ sourceTaskId: first.taskId, prompt: '改为靛蓝色' })
  assert.deepEqual(inputs, [original, edited, original])
  assert.equal(third.path, join(dir, '云端-03.png'))
  assert.equal(fourth.path, join(dir, '云端-04.png'))
  assert.deepEqual(await readFile(first.path), original)
  assert.deepEqual(await readFile(second.path), edited)
  assert.deepEqual(await readFile(third.path), darker)
})
test('缺失、未完成、冲突、非图像或路径不合法均不发送',async t=>{
  const { q,sourcePath,sent }=await prepare(t)
  for(const data of [{},{sourcePath:'a.png'},{sourcePath:'//server/a.png'},{sourcePath,fileName:'云朵-01'},
    {sourcePath,sourceTaskId:'0'.repeat(24)},{sourceTaskId:'1'.repeat(24)},{sourcePath:sourcePath+'.txt'}]){
    await assert.rejects(q.edit({prompt,...data}))
  }
  await writeFile(sourcePath,'wrong')
  await assert.rejects(q.edit({sourcePath,prompt}))
  assert.equal(sent.length,0)
})
for (const mode of ['same','unavailable','blocked','changed']) test('不盲目重画，不删除已有文件：'+mode,async t=>{
  const { q,dir,base,sourcePath,sent }=await prepare(t,mode)
  if(mode==='blocked') await assert.rejects(q.edit({sourcePath,prompt}),/草稿/)
  else assert.equal((await q.edit({sourcePath,prompt})).state,'failed')
  const active=JSON.parse(await readFile(join(base,'active.json'),'utf8'))
  await assert.rejects(access(join(base,active.taskId,'reference.png')))
  if (mode === 'same' || mode === 'changed') await access(join(dir,'云朵-02.png'))
  else await assert.rejects(access(join(dir,'云朵-02.png')))
  assert.deepEqual(await q.recent({}), { images: [] })
  assert.equal(sent.length,1)
})
