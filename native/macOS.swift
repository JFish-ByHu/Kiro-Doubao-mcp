import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import Darwin

// 使用 macOS 公开的 Accessibility API。只定位当前窗口，不发全局按键，不更改剪贴板。
struct Request: Decodable {
    let action: String
    let conversation: String
    let message: String
    let marker: String
    let mode: String?
}

struct BridgeError: Error {
    let reason: String
    init(_ text: String) { reason = text }
}

func reply(_ fields: [String: Any], _ status: Int32 = 0) -> Never {
    let result = try! JSONSerialization.data(withJSONObject: fields)
    FileHandle.standardOutput.write(result)
    exit(status)
}

func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var value: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else { return nil }
    return value
}

func text(_ element: AXUIElement, _ key: String) -> String {
    (attribute(element, key) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
}

func label(_ element: AXUIElement) -> String {
    for key in ["AXTitle", "AXDescription", "AXHelp", "AXValue"] {
        let result = text(element, key)
        if !result.isEmpty { return result }
    }
    return ""
}

// 同一轮检查批量获取节点属性，只遍历一次窗口。写入和发送前另行读取实时状态。
struct Control {
    let element: AXUIElement
    let role: String
    let name: String
    let hint: String
    let classes: [String]
}

func scanPage(_ window: AXUIElement) throws -> (page: Control, rows: [Control]) {
    let keys = ["AXChildren", "AXRole", "AXTitle", "AXDescription", "AXHelp", "AXValue",
                "AXPlaceholderValue", "AXDOMClassList"]
    var queue = [(window, false)]
    var index = 0
    var pages = [Control]()
    var rows = [Control]()
    var foundTab = false
    while index < queue.count {
        let (element, inPage) = queue[index]
        index += 1
        var result: CFArray?
        let status = AXUIElementCopyMultipleAttributeValues(element, keys as CFArray,
                                                            AXCopyMultipleAttributeOptions(rawValue: 0), &result)
        let values: [Any]
        if status == .success, let batch = result as? [Any], batch.count == keys.count {
            values = batch
        } else {
            // 某些旧版飞书控件不支持批量读取。
            values = keys.map { attribute(element, $0) ?? NSNull() }
        }
        let strings = values[1...6].map { ($0 as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines) }
        let name = strings[1...4].first { !$0.isEmpty } ?? ""
        let node = Control(element: element, role: strings[0], name: name,
                           hint: strings[5] + " " + strings[2], classes: values[7] as? [String] ?? [])
        if name == "豆包工作" { foundTab = true }
        let isPage = node.role == "AXWebArea"
        if isPage { pages.append(node) }
        if inPage || isPage { rows.append(node) }
        let children = values[0] as? [AXUIElement] ?? []
        if queue.count + children.count > 6000 { throw BridgeError("控件过多，请打开较短的专用生图会话。") }
        for child in children { queue.append((child, inPage || isPage)) }
    }
    guard pages.count == 1, foundTab else { throw BridgeError("请在飞书中打开豆包工作。") }
    return (pages[0], rows)
}

func pagePath(_ element: AXUIElement) -> String {
    let location = attribute(element, "AXURL")
    let url = (location as? URL) ?? URL(string: (location as? String) ?? "")
    return url?.path.trimmingCharacters(in: CharacterSet(charactersIn: "/")) ?? ""
}

func checkWindow(_ app: NSRunningApplication, _ window: AXUIElement) throws {
    guard !app.isTerminated && !app.isHidden,
          (attribute(window, "AXMinimized") as? Bool) == false else {
        throw BridgeError("请展开飞书窗口，不要隐藏或最小化。支持双屏并排。")
    }
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    guard let current = attribute(ax, "AXMainWindow"), CFEqual(current, window) else {
        throw BridgeError("飞书主窗口已切换，请确认当前会话。")
    }
}

// 只查询距离上次键鼠操作的时间，不读取按键内容或申请全局输入监听。
func inputReady(_ app: NSRunningApplication) -> Bool {
    guard let active = NSWorkspace.shared.frontmostApplication else { return false }
    if active.processIdentifier != app.processIdentifier { return true }
    let kinds: [CGEventType] = [.keyDown, .keyUp, .flagsChanged, .leftMouseDown, .leftMouseUp,
        .rightMouseDown, .rightMouseUp, .otherMouseDown, .otherMouseUp, .mouseMoved,
        .leftMouseDragged, .rightMouseDragged, .otherMouseDragged, .scrollWheel]
    return kinds.allSatisfy {
        CGEventSource.secondsSinceLastEventType(.combinedSessionState, eventType: $0) >= 1.2
    }
}

func checkWrite(_ app: NSRunningApplication, _ window: AXUIElement) throws {
    try checkWindow(app, window)
    guard inputReady(app) else {
        throw BridgeError("检测到飞书正在交互或窗口正在切换，已停止，未点击发送。请检查是否留有草稿。")
    }
}

struct TaskView {
    let editor: AXUIElement
    let sendButtons: [AXUIElement]
}


enum Destination: String {
    case conversation, blank
}

struct TaskPlan {
    let route: Destination
    let entry: AXUIElement?
    let rows: [Control]
    let webArea: AXUIElement
    let pageTitle: String
    let title: String
    let page: String
    let selected: AXUIElement?

    func matchesPage(_ other: TaskPlan) -> Bool {
        guard route == other.route, page == other.page, title == other.title else { return false }
        if let active = selected, let next = other.selected { return CFEqual(active, next) }
        return selected == nil && other.selected == nil
    }
}

func locateTask(_ app: NSRunningApplication, _ window: AXUIElement, _ input: Request,
                expected: Destination? = nil) throws -> TaskPlan {
    try checkWindow(app, window)
    let (page, rows) = try scanPage(window)
    let path = pagePath(page.element)
    let pageTitle = page.name
    let suffix = " - 豆包工作"
    let title = pageTitle.hasSuffix(suffix) ? String(pageTitle.dropLast(suffix.count)) : pageTitle
    let isThread = path.range(of: "^feishu-main/(?:[0-9]{8,32}|[a-fA-F0-9-]{32,36})$", options: .regularExpression) != nil
    // 部分飞书 Mac 版本不提供 AXURL，要求侧栏选中的链接与页头一致。
    let selected = path.isEmpty ? rows.filter {
        $0.role == "AXLink" && $0.classes.contains("group/conversation-item")
            && ($0.classes.contains("e2e-test-active") || (attribute($0.element, "AXSelected") as? Bool) == true)
            && [title, title + " 更多", title + " 归档对话 更多"].contains($0.name)
    } : []
    if isThread || selected.count == 1 {
        guard (expected == nil || expected == .conversation), !title.isEmpty,
              rows.contains(where: { $0.role == "AXStaticText" && $0.name == title }) else {
            throw BridgeError("会话标题未通过校验，已停止。")
        }
        guard input.mode != "fixed" || title == input.conversation else {
            throw BridgeError("当前为固定会话模式，请打开「\(input.conversation)」。")
        }
        return TaskPlan(route: .conversation, entry: nil, rows: rows, webArea: page.element, pageTitle: pageTitle, title: title, page: path, selected: selected.first?.element)
    }
    guard input.mode != "fixed" else { throw BridgeError("当前为固定会话模式，请打开「\(input.conversation)」。") }
    guard pageTitle == "豆包工作" else { throw BridgeError("无法确认当前豆包工作任务，未发送。") }
    let welcome = rows.contains { $0.role == "AXStaticText" && $0.name == "豆包工作，让 AI 帮你干活" }
    if welcome && (path.isEmpty || path == "feishu-main") && (expected == nil || expected == .blank) {
        return TaskPlan(route: .blank, entry: nil, rows: rows, webArea: page.element, pageTitle: pageTitle, title: "新工作任务", page: path, selected: nil)
    }
    let onWorkbench = path == "feishu-main/workbench" || (path.isEmpty && rows.contains {
        $0.role == "AXStaticText" && $0.name.hasPrefix("定制专属工作台")
    })
    guard expected == nil && onWorkbench && !rows.contains(where: {
        $0.classes.contains("ProseMirror") || $0.hint.contains("创建任务")
    }) else { throw BridgeError("未确认空白任务或工作台，未操作。请打开新工作任务。") }
    let create = rows.filter {
        $0.role == "AXButton" &&
            ["新工作任务", "新工作任务 ⌘ J", "新工作任务 ⌘J", "新工作任务 Command J", "新工作任务 Ctrl J"].contains($0.name)
    }
    let inner = create.filter { $0.classes.contains("group/sidebar_nav_item") }
    let entries = inner.isEmpty ? create : inner
    guard entries.count == 1 else { throw BridgeError("无法唯一定位新工作任务，请展开侧栏或打开空白任务。") }
    return TaskPlan(route: .blank, entry: entries[0].element, rows: [], webArea: page.element, pageTitle: pageTitle, title: "新工作任务", page: path, selected: nil)
}

func inspectTask(_ plan: TaskPlan) throws -> TaskView {
    let rows = plan.rows
    let buttons = rows.filter { $0.role == "AXButton" }
    guard buttons.contains(where: { $0.name == "本地电脑" }) else {
        throw BridgeError("请切换到本地电脑模式。")
    }
    guard !buttons.contains(where: { ["停止", "停止生成", "取消生成", "允许本次", "确认执行"].contains($0.name) }) else {
        throw BridgeError("豆包工作正在执行任务或等待确认。")
    }
    let editors = rows.filter {
        $0.classes.contains("ProseMirror") ||
            (["AXTextArea", "AXTextField", "AXGroup"].contains($0.role) &&
             ($0.hint.contains("创建任务") || $0.hint.contains("发消息")))
    }.map { $0.element }
    guard editors.count == 1 else { throw BridgeError("无法唯一识别输入框，已停止。当前 Mac 版需要实机校准。") }
    var writable: DarwinBoolean = false
    guard AXUIElementIsAttributeSettable(editors[0], "AXValue" as CFString, &writable) == .success,
          writable.boolValue else { throw BridgeError("该版本飞书未提供可写的 AXValue。不会切换前台或使用剪贴板。") }
    return TaskView(editor: editors[0], sendButtons: buttons.filter { $0.name == "发送" }.map { $0.element })
}

func draft(_ editor: AXUIElement) throws -> String {
    guard let value = attribute(editor, "AXValue") as? String else { throw BridgeError("无法读取输入框内容。") }
    return value
}

func runRequest() throws {
    let input = try JSONDecoder().decode(Request.self, from: FileHandle.standardInput.readDataToEndOfFile())
    guard AXIsProcessTrusted() else {
        throw BridgeError("macOS 尚未授权辅助功能。请在系统设置的隐私与安全性中检查 Kiro 或 doubao-ax 的辅助功能权限。")
    }
    let apps = NSWorkspace.shared.runningApplications.filter {
        $0.activationPolicy == .regular &&
        (["com.electron.lark", "com.bytedance.feishu", "com.bytedance.lark"].contains($0.bundleIdentifier ?? "") ||
         ["飞书", "Feishu"].contains($0.localizedName ?? ""))
    }
    guard apps.count == 1 else { throw BridgeError("请启动一个飞书桌面客户端。") }
    let app = apps[0]
    let ax = AXUIElementCreateApplication(app.processIdentifier)
    AXUIElementSetMessagingTimeout(ax, 2.0)
    guard let item = attribute(ax, "AXMainWindow"), CFGetTypeID(item) == AXUIElementGetTypeID() else {
        throw BridgeError("无法读取飞书主窗口。")
    }
    let window = item as! AXUIElement
    guard ["check", "prepare", "send"].contains(input.action) else { throw BridgeError("不支持的操作。") }
    let clock = ProcessInfo.processInfo
    var started = clock.systemUptime
    var timings = [String: Int]()
    func recordTime(_ key: String) {
        let now = clock.systemUptime
        timings[key] = Int((now - started) * 1000)
        started = now
    }
    let initial = try locateTask(app, window, input)
    recordTime("locateMs")
    let destination = initial.route
    var result: [String: Any] = [
        "ok": true, "platform": "darwin", "action": input.action, "adapter": "0.9.0",
        "conversation": initial.title,
        "route": destination.rawValue, "timings": timings
    ]
    if input.action == "check" && initial.entry != nil {
        result["needsNavigation"] = true
        result["local"] = NSNull()
        reply(result)
    }
    var plan = initial
    if input.action != "check" {
        let deadline = clock.systemUptime + 4
        var waited = false
        while !inputReady(app) && clock.systemUptime < deadline {
            waited = true
            Thread.sleep(forTimeInterval: 0.1)
            try checkWindow(app, window)
        }
        try checkWrite(app, window)
        if waited || initial.page.isEmpty {
            let current = try locateTask(app, window, input)
            guard initial.matchesPage(current), (current.entry == nil) == (initial.entry == nil) else {
                throw BridgeError("页面已变更，未操作。")
            }
            plan = current
        } else if pagePath(initial.webArea) != initial.page || label(initial.webArea) != initial.pageTitle {
            throw BridgeError("页面已变更，未操作。")
        }
        if let entry = plan.entry {
            try checkWrite(app, window)
            guard AXUIElementPerformAction(entry, "AXPress" as CFString) == .success else {
                throw BridgeError("飞书未接受导航，请打开新工作任务。")
            }
            // 只点击一次。等待期间不再触发界面操作。
            var opened: TaskPlan?
            var delay = 0.075
            let navigationDeadline = clock.systemUptime + 6
            while clock.systemUptime < navigationDeadline {
                Thread.sleep(forTimeInterval: delay)
                delay = min(0.3, delay * 2)
                if let candidate = try? locateTask(app, window, input, expected: destination),
                   candidate.entry == nil, (try? inspectTask(candidate)) != nil {
                    opened = candidate
                    break
                }
            }
            guard let target = opened else { throw BridgeError("未能确认目标任务和本地电脑模式，未发送。") }
            plan = target
        }
    }
    let task = try inspectTask(plan)
    guard try draft(task.editor).isEmpty else { throw BridgeError("当前有未发送草稿，不会覆盖。") }
    result["needsNavigation"] = false
    result["local"] = true
    recordTime("readyMs")
    if input.action == "send" {
        guard !input.message.isEmpty, !input.marker.isEmpty,
              input.message.rangeOfCharacter(from: .controlCharacters) == nil else { throw BridgeError("请求参数无效。") }
        try checkWrite(app, window)
        guard try draft(task.editor).isEmpty else { throw BridgeError("当前有未发送草稿，不会覆盖。") }
        guard AXUIElementSetAttributeValue(task.editor, "AXValue" as CFString, input.message as CFString) == .success else {
            throw BridgeError("飞书拒绝写入输入框。")
        }
        // 先只读输入框和已知按钮。飞书可能在输入后才创建发送按钮，届时重新定位。
        let inputDeadline = clock.systemUptime + 4
        var ready: (TaskView, AXUIElement)?
        var candidates = task.sendButtons
        var refreshAt = clock.systemUptime + 0.3
        repeat {
            Thread.sleep(forTimeInterval: 0.06)
            guard try draft(task.editor) == input.message else { continue }
            if candidates.count == 1, clock.systemUptime < refreshAt,
               (attribute(candidates[0], "AXEnabled") as? Bool) == false { continue }
            let verified = try locateTask(app, window, input, expected: destination)
            guard plan.matchesPage(verified) else { throw BridgeError("豆包任务已切换，未发送。") }
            let current = try inspectTask(verified)
            guard CFEqual(task.editor, current.editor), try draft(current.editor) == input.message else {
                throw BridgeError("未能核对提示词，停止发送。请检查草稿。")
            }
            candidates = current.sendButtons
            refreshAt = clock.systemUptime + 0.3
            let send = candidates.filter { label($0) == "发送" && (attribute($0, "AXEnabled") as? Bool) == true }
            if send.count == 1 {
                ready = (current, send[0])
                break
            }
        } while clock.systemUptime < inputDeadline
        guard let (current, sendButton) = ready else {
            throw BridgeError("未能核对提示词或发送按钮，停止发送。请检查草稿。")
        }
        recordTime("inputMs")
        try checkWrite(app, window)
        guard try draft(current.editor) == input.message else { throw BridgeError("草稿已变化，停止发送。") }
        let fd = input.marker.withCString { Darwin.open($0, O_WRONLY | O_CREAT | O_EXCL, mode_t(0o600)) }
        guard fd >= 0 else { throw BridgeError("任务已处理或标志文件不可写。") }
        Darwin.close(fd)
        guard AXUIElementPerformAction(sendButton, "AXPress" as CFString) == .success else {
            throw BridgeError("发送结果未知，请检查豆包工作会话。")
        }
        // 发送后页面可能重建，旧编辑器失效只影响回执，结果仍由本地文件校验。
        let confirmDeadline = clock.systemUptime + 6
        var confirmed = false
        while clock.systemUptime < confirmDeadline {
            guard let value = try? draft(current.editor) else { break }
            if value.isEmpty {
                confirmed = true
                break
            }
            Thread.sleep(forTimeInterval: 0.075)
        }
        result["confirmed"] = confirmed
        recordTime("confirmMs")
    }
    result["timings"] = timings
    reply(result)
}

do {
    try runRequest()
} catch let e as BridgeError {
    reply(["ok": false, "error": e.reason], 1)
} catch {
    reply(["ok": false, "error": error.localizedDescription], 1)
}
