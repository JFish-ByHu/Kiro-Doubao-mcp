$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
try {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $timings = @{}
    $request = [Console]::In.ReadToEnd() | ConvertFrom-Json
    Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
    Add-Type @'
using System;
using System.Runtime.InteropServices;
using System.Text;
using System.Collections.Generic;
public static class FeishuWindow {
    private delegate bool WindowVisitor(IntPtr h, IntPtr arg);
    [DllImport("user32.dll", EntryPoint="EnumChildWindows")] static extern bool visitChildren(IntPtr h, WindowVisitor visit, IntPtr arg);
    [DllImport("user32.dll", EntryPoint="GetClassNameW", CharSet=CharSet.Unicode)] static extern int readClass(IntPtr h, StringBuilder name, int max);
    [DllImport("user32.dll", EntryPoint="GetForegroundWindow")] public static extern IntPtr foreground();
    [DllImport("user32.dll", EntryPoint="GetLastInputInfo")] static extern bool readLastInput(ref LastInput info);
    [DllImport("user32.dll", EntryPoint="IsIconic")] public static extern bool minimized(IntPtr h);
    [DllImport("user32.dll", EntryPoint="IsWindowVisible")] static extern bool visible(IntPtr h);
    [DllImport("user32.dll", EntryPoint="ScreenToClient")] static extern bool convertPoint(IntPtr h, ref Point p);
    [DllImport("user32.dll", EntryPoint="GetClientRect")] static extern bool clientRect(IntPtr h, out Rect rect);
    [DllImport("user32.dll", EntryPoint="PostMessageW")] static extern bool post(IntPtr h, uint msg, IntPtr w, IntPtr l);
    struct Point { public int x, y; }
    struct Rect { public int left, top, right, bottom; }
    struct LastInput { public uint size, time; }

    public static IntPtr findView(IntPtr h) {
        var views = new List<IntPtr>();
        visitChildren(h, (child, unused) => {
            var name = new StringBuilder(128);
            readClass(child, name, 128);
            if (visible(child) && name.ToString() == "Chrome_RenderWidgetHostHWND") views.Add(child);
            return true;
        }, IntPtr.Zero);
        return views.Count == 1 ? views[0] : IntPtr.Zero;
    }
    public static void checkWindow(IntPtr h, IntPtr view) {
        if (minimized(h) || !visible(h)) throw new Exception("请展开飞书窗口，支持双屏并排，无需用 Kiro 遮挡。");
        if (view == IntPtr.Zero || findView(h) != view) throw new Exception("飞书渲染窗口不唯一或已经切换。");
    }
    // 只读检查与焦点无关。写入时仅在飞书自身位于前台时检查用户输入。
    public static bool inputReady(IntPtr h) {
        IntPtr current = foreground();
        if (current == IntPtr.Zero) return false;
        if (current != h) return true;
        var info = new LastInput { size = (uint)Marshal.SizeOf(typeof(LastInput)) };
        if (!readLastInput(ref info)) return false;
        uint elapsed = unchecked((uint)Environment.TickCount - info.time);
        return elapsed >= 1200 && elapsed < 0x80000000u;
    }
    public static void checkWrite(IntPtr h, IntPtr view) {
        checkWindow(h, view);
        if (!inputReady(h)) throw new Exception("检测到飞书正在交互或窗口正在切换，已停止，未点击发送。请检查是否留有草稿。");
    }
    public static void clickControl(IntPtr h, IntPtr view, int x, int y, string marker) {
        checkWindow(h, view);
        var p = new Point { x = x, y = y };
        Rect r;
        if (!convertPoint(view, ref p) || !clientRect(view, out r) ||
            p.x < 0 || p.y < 0 || p.x >= r.right || p.y >= r.bottom) throw new Exception("控件超出可见区域。");
        var coord = new IntPtr((p.y << 16) | p.x);
        checkWrite(h, view);
        // 通过所有检查后才写入幂等标记，避免把未点击的请求误判为已提交。
        if (!String.IsNullOrEmpty(marker))
            System.IO.File.Open(marker, System.IO.FileMode.CreateNew, System.IO.FileAccess.Write, System.IO.FileShare.None).Dispose();
        if (!post(view, 0x201, new IntPtr(1), coord) || !post(view, 0x202, IntPtr.Zero, coord))
            throw new Exception("无法向目标控件投递点击。");
    }
    public static void typeMessage(IntPtr h, IntPtr view, string text) {
        for (int i=0; i<text.Length; i++) {
            if (i % 32 == 0) checkWrite(h, view);
            if (char.IsControl(text[i]) || !post(view, 0x102, new IntPtr((int)text[i]), new IntPtr(1)))
                throw new Exception("输入中断，请检查豆包草稿。");
        }
    }
}
'@

    # FindAll 时批量取回筛选所需属性。焦点、草稿、位置和可点击状态在操作前实时读取。
    $cache = [System.Windows.Automation.CacheRequest]::new()
    $cache.Add([System.Windows.Automation.AutomationElement]::ControlTypeProperty)
    $cache.Add([System.Windows.Automation.AutomationElement]::NameProperty)
    $cache.Add([System.Windows.Automation.AutomationElement]::ClassNameProperty)
    function readControls {
        $scope = $cache.Activate()
        try {
            $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, [System.Windows.Automation.Condition]::TrueCondition)
        } finally {
            $scope.Dispose()
        }
    }

    function readDraft($editor) {
        $pattern = $editor.GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        $text = $pattern.DocumentRange.GetText(-1).Trim()
        if ($text -eq '发消息或创建任务... / 使用技能 @ 添加资料' -or $text -eq '发送消息或创建任务... / 使用技能 @ 添加资料') {
            return ''
        }
        return $text
    }


    function selectControl($control, [string]$marker = '', [switch]$newTask) {
        $props = $control.Current
        $rect = $props.BoundingRectangle
        # 飞书 8.12 的新工作任务导航项被 UIA 标成禁用，普通点击仍有效。
        # 仅对这个已核验的侧栏入口使用例外，绝不放宽输入框或发送按钮。
        $nav = $newTask -and !$marker -and $props.ClassName -match '^group/sidebar_nav_item ' -and $props.Name -match '^新工作任务(?: Ctrl J)?$'
        if ((!$props.IsEnabled -and !$nav) -or $props.IsOffscreen -or $rect.IsEmpty) { throw '控件当前不可用。' }
        [FeishuWindow]::clickControl($window, $view, [int]($rect.X + $rect.Width * 0.4), [int]($rect.Y + $rect.Height * 0.5), $marker)
    }

    function inspectTask([string]$expected = '', [string]$expectedPage = '') {
        [FeishuWindow]::checkWindow($window, $view)
        $tabs = [Collections.Generic.List[object]]::new()
        $docs = [Collections.Generic.List[object]]::new()
        $buttons = [Collections.Generic.List[object]]::new()
        $editors = [Collections.Generic.List[object]]::new()
        $headers = [Collections.Generic.List[string]]::new()
        foreach ($item in (readControls)) {
            $props = $item.Cached
            if ($props.ClassName -match '^tiptap ProseMirror(\s|$)') { $editors.Add($item) }
            switch ($props.ControlType.ProgrammaticName) {
                'ControlType.TabItem' {
                    if ($props.Name -eq '豆包工作' -and $item.GetCurrentPropertyValue([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)) {
                        $tabs.Add($item)
                    }
                }
                'ControlType.Document' { $docs.Add($item) }
                'ControlType.Button' {
                    if ($props.Name -match '^(停止|取消生成|确认执行|允许本次|仅此一次|等待确认)') { throw '豆包正在执行任务或等待确认。' }
                    $buttons.Add($item)
                }
                'ControlType.Text' { $headers.Add($props.Name) }
            }
        }
        if ($tabs.Count -ne 1) { throw '请在飞书中打开豆包工作，窗口保持展开即可。' }
        if ($docs.Count -ne 1) { throw '无法确认唯一的豆包工作页面。' }
        $doc = $docs[0]
        $uri = [uri]$doc.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
        $url = $uri.GetLeftPart([UriPartial]::Path).TrimEnd('/')
        if ($editors.Count -gt 1) { throw '输入框不唯一，已停止。' }

        $auto = $request.mode -ne 'fixed'
        $route = ''
        $title = '新工作任务'
        # 以豆包任务页面和实际标题为准。会话地址只在本次操作中比对，不写日志。
        if ($url -cmatch '^ahalet://doubao-chat/feishu-main/(?:[0-9]{8,32}|[a-fA-F0-9-]{32,36})$') {
            $title = ($doc.Current.Name -creplace ' - 豆包工作$', '').Trim()
            if (!$title -or !$headers.Contains($title)) { throw '未能核对当前豆包任务标题，未发送。' }
            if (!$auto -and $title -cne $request.conversation) { throw "当前为固定会话模式，请打开「$($request.conversation)」。" }
            $route = 'conversation'
        } elseif ($auto -and $doc.Current.Name -ceq '豆包工作') {
            $welcome = @($headers | Where-Object { $_ -eq '豆包工作，让 AI 帮你干活' })
            if ($url -eq 'ahalet://doubao-chat/feishu-main' -and $welcome.Count -eq 1) {
                $route = 'blank'
            } elseif (!$expected -and $url -eq 'ahalet://doubao-chat/feishu-main/workbench' -and !$editors.Count) {
                # 工作台没有当前对话，不根据侧栏标题猜测历史对话。
                $create = @($buttons | Where-Object {
                    $_.Cached.Name -match '^新工作任务(?: Ctrl J)?$' -and $_.Cached.ClassName -match '^group/sidebar_nav_item ' -and !$_.Current.IsOffscreen
                })
                if ($create.Count -ne 1) { throw '请展开豆包工作侧栏或打开新工作任务。' }
                return @{ doc=$doc; tab=$tabs[0]; route='blank'; entry=$create[0]; draft=''; page=$url; title=$title }
            }
        }
        if (!$route) {
            if (!$auto) { throw "当前为固定会话模式，请打开「$($request.conversation)」。" }
            throw '请进入豆包工作对话、空白新工作任务或工作台。不会向普通聊天或其他功能页面发送。'
        }
        if (($expected -and $expected -ne $route) -or ($expectedPage -and $expectedPage -cne $url)) {
            throw '当前豆包任务已切换，已停止，未发送。'
        }
        if ($editors.Count -ne 1 -or !$editors[0].Current.IsEnabled -or $editors[0].Current.IsOffscreen) { throw '无法唯一定位豆包输入框。' }
        if (!($buttons | Where-Object { $_.Cached.Name -eq '本地电脑' })) { throw '请切换到本地电脑模式。' }
        $send = @($buttons | Where-Object { $_.Cached.Name -eq '发送' -and $_.Cached.ClassName -match 'bg-g-send-msg-btn-bg' })
        return @{ doc=$doc; tab=$tabs[0]; route=$route; page=$url; title=$title; editor=$editors[0]; draft=(readDraft $editors[0]); send=$send }
    }

    function waitForIdle {
        $wait = [Diagnostics.Stopwatch]::StartNew()
        $waited = $false
        while (![FeishuWindow]::inputReady($window) -and $wait.ElapsedMilliseconds -lt 4000) {
            $waited = $true
            Start-Sleep -Milliseconds 100
            [FeishuWindow]::checkWindow($window, $view)
        }
        [FeishuWindow]::checkWrite($window, $view)
        return $waited
    }

    function prepareTask($state) {
        $current = $state
        if (waitForIdle) {
            $current = inspectTask
            if ($current.page -cne $state.page -or $current.route -ne $state.route -or [bool]$current.entry -ne [bool]$state.entry) { throw '页面已变更，未操作。' }
        } else {
            $uri = [uri]$state.doc.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern).Current.Value
            if ($uri.GetLeftPart([UriPartial]::Path).TrimEnd('/') -cne $state.page -or
                !$state.tab.GetCurrentPropertyValue([System.Windows.Automation.SelectionItemPattern]::IsSelectedProperty)) {
                throw '页面已变更，未操作。'
            }
        }
        if ($current.entry) {
            selectControl $current.entry -newTask:($current.route -eq 'blank')
            # 只导航一次；页面加载期间只读轮询，绝不再次点击或换会话。
            $delay = 75
            $deadline = $clock.ElapsedMilliseconds + 6000
            do {
                Start-Sleep -Milliseconds $delay
                try { $current = inspectTask $state.route; break }
                catch { if ($clock.ElapsedMilliseconds -ge $deadline) { throw } }
                $delay = [Math]::Min(300, $delay * 2)
            } while ($true)
        }
        if (!$current.editor -or $current.draft -or (readDraft $current.editor)) { throw '当前任务有未发送草稿，不会覆盖。' }
        return $current
    }

    function submitPicture($state) {
        $text = [string]$request.message
        if (!$text -or $text.Length -gt 4000 -or $text -match '[\p{Cc}]' -or !$request.marker) { throw '无效的生图任务。' }
        $route = $state.route
        $page = $state.page
        if (readDraft $state.editor) { throw '豆包输入框已有草稿，请处理后再试，不会覆盖。' }
        $started = $clock.ElapsedMilliseconds
        selectControl $state.editor
        $deadline = $clock.ElapsedMilliseconds + 1500
        while (!$state.editor.Current.HasKeyboardFocus -and $clock.ElapsedMilliseconds -lt $deadline) {
            Start-Sleep -Milliseconds 50
        }
        $state = inspectTask $route $page
        if ($state.draft -or !$state.editor.Current.HasKeyboardFocus) { throw '输入框有草稿或未获得内部焦点，停止输入。' }
        [FeishuWindow]::typeMessage($window, $view, $text)
        $deadline = $clock.ElapsedMilliseconds + 7500
        $ready = $false
        do {
            Start-Sleep -Milliseconds 60
            if ((readDraft $state.editor) -ceq $text) {
                $state = inspectTask $route $page
                if ($state.send.Count -eq 1 -and $state.send[0].Current.IsEnabled -and $state.draft -ceq $text) {
                    $ready = $true
                    break
                }
            }
        } while ($clock.ElapsedMilliseconds -lt $deadline)
        if (!$ready -or !$state.editor.Current.HasKeyboardFocus -or (readDraft $state.editor) -cne $text) {
            throw '输入内容或发送按钮校验失败，未发送。请检查豆包草稿。'
        }
        if ($state.send[0].Current.Name -cne '发送' -or $state.send[0].Current.ClassName -notmatch 'bg-g-send-msg-btn-bg') {
            throw '发送按钮已变化，未发送。'
        }
        $timings.inputMs = $clock.ElapsedMilliseconds - $started
        $started = $clock.ElapsedMilliseconds
        selectControl $state.send[0] $request.marker
        # 飞书发送后可能销毁原编辑器，此时 TextPattern 失效。只记录确认状态，绝不再点发送。
        $deadline = $clock.ElapsedMilliseconds + 6250
        $confirmed = $false
        do {
            try { $draft = readDraft $state.editor }
            catch { break }
            if (!$draft) {
                $confirmed = $true
                break
            }
            Start-Sleep -Milliseconds 75
        } while ($clock.ElapsedMilliseconds -lt $deadline)
        $timings.confirmMs = $clock.ElapsedMilliseconds - $started
        return $confirmed
    }

    $apps = @(Get-Process -Name Feishu -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 })
    if ($apps.Count -ne 1) { throw '未定位到唯一的飞书主窗口。' }
    $window = $apps[0].MainWindowHandle
    $view = [FeishuWindow]::findView($window)
    [FeishuWindow]::checkWindow($window, $view)
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($window)
    $started = $clock.ElapsedMilliseconds
    for ($attempt = 0; $attempt -lt 3; $attempt++) {
        try { $task = inspectTask; break } catch {
            if ($attempt -eq 2) { throw }
            Start-Sleep -Milliseconds 550
        }
    }
    $timings.locateMs = $clock.ElapsedMilliseconds - $started
    if ($task.draft) { throw '豆包输入框已有草稿，请处理后再试，不会覆盖。' }
    $confirmed = $null
    if ($request.action -in 'send','prepare') {
        $started = $clock.ElapsedMilliseconds
        $task = prepareTask $task
        $timings.readyMs = $clock.ElapsedMilliseconds - $started
        if ($request.action -eq 'send') { $confirmed = submitPicture $task }
    } elseif ($request.action -ne 'check') { throw '不支持的操作。' }
    $name = $task.title
    $local = $null
    if (!$task.entry) { $local = $true }
    @{ ok=$true; confirmed=$confirmed; timings=$timings; platform='win32'; conversation=$name; local=$local; action=$request.action; adapter='0.9.0';
        route=$task.route; needsNavigation=[bool]$task.entry } | ConvertTo-Json -Compress
} catch {
    @{ ok=$false; error=$_.Exception.GetBaseException().Message } | ConvertTo-Json -Compress
    exit 1
}
