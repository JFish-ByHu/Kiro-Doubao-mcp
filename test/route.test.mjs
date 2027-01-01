import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { root } from '../src/platform.mjs'

test('工作台只开新任务，已有对话按实际标题续用，固定模式和同名切换受保护', { skip: process.platform !== 'win32' }, async t => {
  const source = await readFile(join(root, 'native', 'windows.ps1'), 'utf8')
  const inspect = source.slice(source.indexOf('    function inspectTask'), source.indexOf('    function waitForIdle'))
  assert.ok(inspect.includes('function inspectTask'))
  assert.doesNotMatch(inspect, /clickControl|selectControl|submitPicture/)
  const script = [
    "$ErrorActionPreference='Stop'",
    "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes",
    "Add-Type 'public static class FeishuWindow { public static void checkWindow(int window, int view) {} }'",
    '$window=1; $view=2',
    inspect,
    'function fakeNode($kind,$name,$class="") {',
    '  $el=[pscustomobject]@{Current=[pscustomobject]@{Name=$name;ClassName=$class;ControlType=@{ProgrammaticName="ControlType.$kind"};IsEnabled=$true;IsOffscreen=$false}}',
    '  $el | Add-Member NoteProperty Cached $el.Current',
    '  $el | Add-Member ScriptMethod GetCurrentPropertyValue {return $true}',
    '  $el | Add-Member ScriptMethod GetCurrentPattern {return @{Current=@{Value=$script:url}}}',
    '  return $el',
    '}',
    'function readControls { $script:items }',
    'function readDraft {return ""}',
    'function shouldReject { $blocked=$false; try {$null=inspectTask} catch {$blocked=$true}; if(!$blocked){throw "expected rejection"} }',
    '$request=@{conversation="产品设计图生成";mode="auto"}',
    '$url="ahalet://doubao-chat/feishu-main/workbench?fixture=1"',
    '$tab=fakeNode TabItem "豆包工作"',
    '$doc=fakeNode Document "豆包工作"',
    '$new=fakeNode Button "新工作任务 Ctrl J" "group/sidebar_nav_item flex"',
    '$new.Current.IsEnabled=$false',
    '$other=fakeNode Hyperlink "产品设计图生成-旧 更多" "group/conversation-item block"',
    '$link=fakeNode Hyperlink "产品设计图生成 归档对话 更多" "group/conversation-item block"',
    '$items=@($tab,$doc,$new,$other)',
    '$plan=inspectTask',
    'if($plan.route -ne "blank" -or $plan.entry -ne $new){throw "wrong fallback"}',
    '$items+=$link',
    '$plan=inspectTask',
    'if($plan.route -ne "blank" -or $plan.entry -ne $new){throw "must not open a historical conversation"}',
    '$items+=$link; if((inspectTask).route -ne "blank"){throw "duplicate links"}',
    '$request.mode="fixed"; $items=@($tab,$doc,$new); shouldReject',
    '$request.mode="auto"; $url="ahalet://doubao-chat/feishu-main"',
    '$editor=fakeNode Group "" "tiptap ProseMirror"',
    '$local=fakeNode Button "本地电脑"',
    '$items=@($tab,$doc,$editor,$local); shouldReject',
    '$items+=(fakeNode Text "豆包工作，让 AI 帮你干活")',
    '$plan=inspectTask',
    'if($plan.route -ne "blank" -or $plan.entry){throw "invalid blank page"}',
    '$local.Current.Name="云电脑"; shouldReject',
    '$local.Current.Name="本地电脑"; $doc.Current.Name="未授权会话"; shouldReject',
    '$doc.Current.Name="生图任务说明 - 豆包工作"; $items+=(fakeNode Text "生图任务说明")',
    '$url="ahalet://doubao-chat/feishu-main/automatic"; shouldReject',
    '$url="ahalet://doubao-chat/feishu-main/10000000000000001?from=test"',
    '$plan=inspectTask',
    'if($plan.route -ne "conversation" -or $plan.title -ne "生图任务说明" -or $plan.entry){throw "wrong active conversation"}',
    '$request.mode="fixed"; shouldReject',
    '$request.conversation="生图任务说明"; $null=inspectTask',
    '$request.mode="auto"; $url="ahalet://doubao-chat/feishu-main/10000000000000002"',
    '$rejected=$false; try {$null=inspectTask "conversation" $plan.page} catch {$rejected=$true}',
    'if(!$rejected){throw "same-title conversation changed during submission"}',
    '$items+=fakeNode Button "停止生成"; shouldReject',
    '$items=@($tab,$doc,$editor,$local,(fakeNode Text "生图任务说明"))',
    'try {$null=inspectTask "blank"} catch {exit 0}',
    'throw "wrong destination after navigation"'
  ].join('\n')
  const tmp = await mkdtemp(join(tmpdir(), 'kiro-session-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const file = join(tmp, 'route.ps1')
  await writeFile(file, '\ufeff' + script)
  const run = spawnSync('powershell.exe', ['-NonInteractive', '-NoProfile', '-File', file],
    { windowsHide: true, encoding: 'utf8', timeout: 12000 })
  assert.equal(run.status, 0, run.stderr || String(run.error))
})

test('Windows 等到焦点、完整草稿和发送按钮就绪才点一次，页面变化时停止', { skip: process.platform !== 'win32' }, async t => {
  const source = await readFile(join(root, 'native', 'windows.ps1'), 'utf8')
  const submit = source.slice(source.indexOf('    function submitPicture'), source.indexOf('    $apps ='))
  assert.ok(submit.includes('function submitPicture'))
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type 'public static class FeishuWindow { public static string draft; public static void typeMessage(int h,int v,string text){ draft=text; } }'",
    '$clock = [Diagnostics.Stopwatch]::StartNew()',
    '$timings = @{}',
    '$request = @{ message="模拟原文"; marker="mock" }',
    '$window=1; $view=2; $sent=0; $reads=0',
    '$editor = @{ Current=@{ HasKeyboardFocus=$false } }',
    '$button = @{ Current=@{ Name="发送"; ClassName="bg-g-send-msg-btn-bg"; IsEnabled=$false } }',
    '$state = @{ route="conversation"; page="page-a"; editor=$editor; send=@($button) }',
    'function readDraft {',
    '  if ($script:stale -and $script:sent -eq 2) { throw "不支持的模式。" }',
    '  return [FeishuWindow]::draft',
    '}',
    'function selectControl($control,$marker) {',
    '  if (!$marker) { $control.Current.HasKeyboardFocus=$true; return }',
    '  if (!$control.Current.IsEnabled -or (readDraft) -cne $request.message) { throw "early send" }',
    '  $script:sent++; [FeishuWindow]::draft=""',
    '}',
    'function inspectTask($route,$page) {',
    '  if ($route -ne "conversation" -or $page -ne $script:currentPage) { throw "page changed" }',
    '  $script:reads++; $button.Current.IsEnabled=$script:reads -ge 3',
    '  $script:state.draft=readDraft; return $script:state',
    '}',
    submit,
    '$currentPage="page-a"; $confirmed=submitPicture $state',
    'if (!$confirmed -or $sent -ne 1 -or $reads -ne 3 -or !$timings.ContainsKey("confirmMs")) { throw "bad submit" }',
    '$currentPage="page-b"; $blocked=$false',
    'try { submitPicture $state } catch { $blocked=$_.Exception.Message -eq "page changed" }',
    'if (!$blocked -or $sent -ne 1) { throw "unsafe page change" }',
    '$currentPage="page-a"; $stale=$true; $confirmed=submitPicture $state',
    'if ($confirmed -ne $false -or $sent -ne 2) { throw "stale editor after single click" }'
  ].join('\n')
  const tmp = await mkdtemp(join(tmpdir(), 'kiro-submit-'))
  t.after(() => rm(tmp, { recursive: true, force: true }))
  const file = join(tmp, 'submit.ps1')
  await writeFile(file, '\ufeff' + script)
  const run = spawnSync('powershell.exe', ['-NonInteractive', '-NoProfile', '-File', file],
    { windowsHide: true, encoding: 'utf8', timeout: 12000 })
  assert.equal(run.status, 0, run.stderr || String(run.error))
})
