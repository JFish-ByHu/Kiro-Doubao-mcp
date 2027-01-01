import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { root } from '../src/platform.mjs'

const readNative = async name => readFile(join(root, 'native', name), 'utf8')
const win = process.platform === 'win32'

test('两端只读检查均不拦截前台，提交前才检查输入及草稿', async () => {
  const swift = await readNative('macOS.swift')
  const powershell = await readNative('windows.ps1')
  const readMac = swift.slice(swift.indexOf('func checkWindow'), swift.indexOf('func inputReady'))
  const readWin = powershell.slice(powershell.indexOf('public static void checkWindow'), powershell.indexOf('public static bool inputReady'))
  assert.doesNotMatch(readMac + readWin, /\.isActive|foreground\(|inputReady\(|frontmostApplication/)
  assert.match(readMac, /AXMinimized/)
  assert.match(readWin, /minimized\(h\)/)
  assert.match(swift, /secondsSinceLastEventType.*>= 1\.2/)
  assert.match(powershell, /elapsed >= 1200/)
  assert.match(swift, /try checkWrite\(app, window\)\s+guard try draft\(current\.editor\) == input\.message/)
  assert.match(powershell, /checkWrite\(h, view\);[^{}]*System\.IO\.File\.Open/)
  assert.doesNotMatch(swift + powershell, /SetForegroundWindow|ShowWindowAsync|activateIgnoringOtherApps|SendKeys/)
})

test('Windows 控件检查、键鼠保护及提交标记顺序（模拟窗口，禁用真实消息）', { skip: !win }, async t => {
  const winCode = await readNative('windows.ps1')
  // 直接运行发布的 C# 判定和点击逻辑。替换所有 Win32 入口，模拟前台、忙碌及最小化状态。
  const methods = winCode.slice(winCode.indexOf('    public static void checkWindow'), winCode.indexOf("\n'@"))
  assert.ok(methods && !methods.includes('DllImport'))
  const mock = [
    'using System;',
    'public static class FeishuWindow {',
    '    public static int idle = 2000, posts = 0, front = 1;',
    '    public static bool iconic = false;',
    '    struct LastInput { public uint size, time; }',
    '    struct Point { public int x, y; }',
    '    struct Rect { public int left, top, right, bottom; }',
    '    public static IntPtr foreground() { return new IntPtr(front); }',
    '    static IntPtr findView(IntPtr h) { return new IntPtr(2); }',
    '    static bool readLastInput(ref LastInput i) { i.time=unchecked((uint)(Environment.TickCount-idle)); return idle>=0; }',
    '    static bool minimized(IntPtr h) { return iconic; }',
    '    static bool visible(IntPtr h) { return true; }',
    '    static bool convertPoint(IntPtr h, ref Point p) { return true; }',
    '    static bool clientRect(IntPtr h, out Rect r) { r=new Rect{left=0,top=0,right=300,bottom=300}; return true; }',
    '    static bool post(IntPtr h, uint msg, IntPtr w, IntPtr l) { posts++; return true; }',
    methods
  ].join('\n').replace('Marshal.SizeOf', 'System.Runtime.InteropServices.Marshal.SizeOf')
  const dir = await mkdtemp(join(tmpdir(), 'kiro-focus-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const script = join(dir, 'focus.ps1')
  const checks = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type @'",
    mock,
    "'@",
    "$path=Join-Path $PSScriptRoot 'sending.once'",
    '[FeishuWindow]::idle=50',
    '[FeishuWindow]::checkWindow(1,2)',
    'if ([FeishuWindow]::inputReady(1)) {throw "busy foreground"}',
    'try {[FeishuWindow]::clickControl(1,2,10,10,$path)} catch {}',
    'if ((Test-Path $path) -or [FeishuWindow]::posts -ne 0) {throw "unsafe marker or click"}',
    '[FeishuWindow]::idle=-1',
    'if ([FeishuWindow]::inputReady(1)) {throw "unavailable input state"}',
    '[FeishuWindow]::front=3',
    '[FeishuWindow]::checkWrite(1,2)',
    '[FeishuWindow]::front=0',
    'if ([FeishuWindow]::inputReady(1)) {throw "transient focus"}',
    '[FeishuWindow]::front=1',
    '[FeishuWindow]::idle=2000',
    '[FeishuWindow]::clickControl(1,2,10,10,$path)',
    'if (!(Test-Path $path) -or [FeishuWindow]::posts -ne 2) {throw "idle foreground"}',
    'try {[FeishuWindow]::clickControl(1,2,10,10,$path)} catch {}',
    'if ([FeishuWindow]::posts -ne 2) {throw "duplicate"}',
    '[FeishuWindow]::iconic=$true',
    '$blocked=$false',
    'try {[FeishuWindow]::checkWindow(1,2)} catch {$blocked=$true}',
    'if (!$blocked) {throw "minimized window"}'
  ].join('\n')
  await writeFile(script, '\ufeff' + checks)
  const run = spawnSync('powershell.exe', ['-NonInteractive', '-NoProfile', '-File', script],
    { windowsHide: true, encoding: 'utf8', timeout: 15000 })
  assert.equal(run.status, 0, run.stderr || String(run.error))
})

test('macOS 编译验证，不操作飞书', { skip: process.platform !== 'darwin' }, () => {
  const check = spawnSync('xcrun', ['swiftc', '-typecheck', join(root, 'native', 'macOS.swift')], { encoding: 'utf8' })
  assert.equal(check.status, 0, check.stderr || String(check.error))
})
