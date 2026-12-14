import AppKit
import WebKit

final class WidgetWindow: NSPanel {
    override var canBecomeKey: Bool { true }
    override var canBecomeMain: Bool { true }
}

final class WidgetWebView: WKWebView {
    var lastMouseDown: NSEvent?
    override func mouseDown(with event: NSEvent) {
        lastMouseDown = event
        if event.modifierFlags.contains(.option), let window {
            window.performDrag(with: event)
        } else {
            super.mouseDown(with: event)
        }
    }
}

final class StateStore {
    let url: URL
    private(set) var snapshot: [String: Any]?
    init(testing: Bool) {
        if testing {
            url = FileManager.default.temporaryDirectory.appendingPathComponent("liubai-test-\(ProcessInfo.processInfo.processIdentifier)/state.json")
        } else {
            url = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
                .appendingPathComponent("留白/state.json")
        }
        if let data = try? Data(contentsOf: url), data.count <= 1048576 {
            snapshot = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
        }
    }
    func save(_ value: Any) throws {
        guard let state = value as? [String: Any], JSONSerialization.isValidJSONObject(state) else {
            throw NSError(domain: "LiubaiStateStore", code: 1, userInfo: [NSLocalizedDescriptionKey: "记录格式不正确，未保存。"])
        }
        let data = try JSONSerialization.data(withJSONObject: state, options: [.sortedKeys])
        guard data.count <= 1048576 else {
            throw NSError(domain: "LiubaiStateStore", code: 2, userInfo: [NSLocalizedDescriptionKey: "记录超出本地保存容量，未保存。"])
        }
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .atomic)
        snapshot = state
    }
    var scriptValue: String {
        guard let snapshot, let data = try? JSONSerialization.data(withJSONObject: snapshot),
              let value = String(data: data, encoding: .utf8) else { return "null" }
        return value
    }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, WKScriptMessageHandler, WKNavigationDelegate, NSWindowDelegate, NSMenuDelegate {
    private let arguments = ProcessInfo.processInfo.arguments
    private var backgroundTesting: Bool { arguments.contains("--background-self-test") }
    private var diagnosticsTesting: Bool { arguments.contains("--diagnostics-fixture") }
    private var shortcutFixture: Bool { arguments.contains("--shortcut-fixture") }
    private var testing: Bool { arguments.contains("--self-test") || backgroundTesting || diagnosticsTesting || shortcutFixture }
    private lazy var store = StateStore(testing: testing)
    private let defaults = UserDefaults.standard
    private lazy var shortcuts = GlobalShortcuts()
    private lazy var preferences = NativePreferences(defaults: defaults, testing: testing, shortcuts: shortcuts, testPersistenceURL: testing ? store.url.deletingLastPathComponent().appendingPathComponent("preferences.json") : nil, registerShortcutsWhileTesting: shortcutFixture)
    private var window: WidgetWindow!
    private var webView: WidgetWebView!
    private var statusItem: NSStatusItem!
    private var statusLine: NSMenuItem!
    private var toggleItem: NSMenuItem!
    private var pinnedItem: NSMenuItem!
    private var appActionMenu: NSMenu!
    private var shortcutWarningItem: NSMenuItem!
    private var nativeTimer: Timer?
    private var health: RuntimeHealth?
    private var healthWebPending = false
    private var healthProbeGeneration = 0
    private var healthLastProbe = -Double.infinity
    private var mouseMonitor: Any?
    private var dragAreas: [NSRect] = []
    private var dragExclusions: [NSRect] = []
    private var dragRings: [(center: NSPoint, innerRadius: CGFloat, outerRadius: CGFloat)] = []
    private var dragStart: (mouse: NSPoint, origin: NSPoint)?
    private var noticePopover: NSPopover?
    private var ready = false
    private var pendingSettings = false
    private var didRunTests = false
    private var backgroundStage = "launching"
    private var backgroundChecks: [String] = []
    private var backgroundDiagnostics: [String] = []
    private var quitting = false
    private var running = false
    private var lastStatus: [String: Any] = [:]
    private var lastSleepTimestamp: Double?
    private var sleepSequence = 0
    private var saveErrorShown = false
    private var pinned: Bool { preferences.alwaysOnTop }
    private var resourceURL: URL!
    private var shortcutPressCounts: [String: Int] = [:]

    private func recordShortcutFixture() {
        guard shortcutFixture, let index = arguments.firstIndex(of: "--shortcut-fixture"), arguments.indices.contains(index + 1), !arguments[index + 1].hasPrefix("--") else { return }
        let snapshot: [String: Any] = ["version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") ?? "",
                                      "presses": shortcutPressCounts, "registered": shortcuts.registeredValues,
                                      "running": running, "visible": window?.isVisible ?? false,
                                      "error": preferences.value["error"] ?? ""]
        if let data = try? JSONSerialization.data(withJSONObject: snapshot, options: [.sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: arguments[index + 1]), options: .atomic)
        }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.accessory)
        backgroundProgress("application launched")
        shortcuts.onPress = { [weak self] identifier in
            guard let self else { return }
            switch identifier {
            case 1: self.toggleWidget()
            case 2: self.toggleTimer()
            case 3: self.showSettings()
            default: break
            }
            if self.shortcutFixture {
                self.shortcutPressCounts[String(identifier), default: 0] += 1
                self.recordShortcutFixture()
            }
        }
        installMenus()
        configureWindow()
        observeSession()
        let healthDirectory = testing ? store.url.deletingLastPathComponent().appendingPathComponent("health") : FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0].appendingPathComponent("local.liubai.attention")
        if !testing || diagnosticsTesting { health = RuntimeHealth(directory: healthDirectory) }
        nativeTimer = Timer(timeInterval: 1, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated {
                guard let self else { return }
                self.health?.mainResponded()
                self.probeWebHealth()
                if self.lastSleepTimestamp == nil { self.sendCommand("tick") }
            }
        }
        RunLoop.main.add(nativeTimer!, forMode: .common)
        if testing || preferences.showOnLaunch { showWidget() }
        if !testing, let error = preferences.value["error"] as? String, !error.isEmpty {
            showNotice("全局快捷键未全部启用。可在设置中更换组合。")
        }
        if diagnosticsTesting {
            DispatchQueue.main.asyncAfter(deadline: .now() + 43) { [weak self] in
                // Like the regression harness, finish the isolated fixture
                // directly; it must not depend on a potentially stalled save ACK.
                self?.quitting = true
                NSApp.terminate(nil)
            }
        }
        if shortcutFixture {
            DispatchQueue.main.asyncAfter(deadline: .now() + 900) { NSApp.terminate(nil) }
        }
        if testing && !diagnosticsTesting && !shortcutFixture {
            // Full UI checks now include three real five-second reminder windows.
            DispatchQueue.main.asyncAfter(deadline: .now() + (backgroundTesting ? 60 : 90)) { [weak self] in
                guard let self, !self.quitting else { return }
                self.finishTests(["ok": false, "error": "Native WebKit test timed out", "stage": self.backgroundStage, "checks": self.backgroundChecks, "diagnostics": self.backgroundDiagnostics, "ready": self.ready])
            }
        }
    }

    private func configureWindow() {
        window = WidgetWindow(contentRect: NSRect(x: 0, y: 0, width: 506, height: 278),
                              styleMask: [.borderless], backing: .buffered, defer: false)
        window.title = "留白"
        if testing { window.appearance = NSAppearance(named: .aqua) }
        window.isOpaque = false
        window.backgroundColor = .clear
        window.hasShadow = false
        window.hidesOnDeactivate = false
        window.isReleasedWhenClosed = false
        window.isMovableByWindowBackground = false
        window.level = pinned ? .floating : .normal
        window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        window.delegate = self
        let controller = WKUserContentController()
        controller.add(self, name: "native")
        controller.addUserScript(WKUserScript(source: initialScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        let configuration = WKWebViewConfiguration()
        configuration.userContentController = controller
        configuration.websiteDataStore = .nonPersistent()
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        webView = WidgetWebView(frame: window.contentView!.bounds, configuration: configuration)
        webView.autoresizingMask = [.width, .height]
        webView.underPageBackgroundColor = .clear
        webView.setValue(false, forKey: "drawsBackground")
        webView.navigationDelegate = self
        window.contentView = webView
        mouseMonitor = NSEvent.addLocalMonitorForEvents(matching: [.leftMouseDown, .leftMouseDragged, .leftMouseUp]) { [weak self] event in
            guard let self else { return event }
            if let drag = self.dragStart {
                if event.type == .leftMouseDragged {
                    let pointer = NSEvent.mouseLocation
                    self.window.setFrameOrigin(NSPoint(x: drag.origin.x + pointer.x - drag.mouse.x, y: drag.origin.y + pointer.y - drag.mouse.y))
                    return nil
                }
                if event.type == .leftMouseUp {
                    self.dragStart = nil
                    self.window.setFrame(self.clamped(self.window.frame), display: true)
                    return nil
                }
            }
            guard event.type == .leftMouseDown, event.window === self.window else { return event }
            self.webView.lastMouseDown = event
            let local = self.webView.convert(event.locationInWindow, from: nil)
            let point = NSPoint(x: local.x, y: self.webView.isFlipped ? local.y : self.webView.bounds.height - local.y)
            let movable = self.dragAreas.contains { $0.contains(point) } && !self.isInteractiveDragPoint(point)
            if event.modifierFlags.contains(.option) || movable {
                // This native drag monitor consumes mouseDown before WebKit sees it.
                // Commit the editor explicitly so clicking the surrounding surface
                // exits input in the same way as a DOM pointer event.
                self.sendCommand("finishEditing")
                self.dragStart = (NSEvent.mouseLocation, self.window.frame.origin)
                return nil
            }
            return event
        }
        resourceURL = Bundle.main.resourceURL!.appendingPathComponent("Web", isDirectory: true)
        if backgroundTesting { backgroundDiagnostics.append("resourceURL: " + resourceURL.path); backgroundProgress("loading WebKit document") }
        webView.loadFileURL(resourceURL.appendingPathComponent("index.html"), allowingReadAccessTo: resourceURL)
        if !testing, let position = defaults.string(forKey: "windowFrame") {
            var frame = NSRectFromString(position)
            frame.size = NSSize(width: 506, height: 278)
            window.setFrame(clamped(frame), display: false)
        } else {
            resetPosition()
        }
        pinnedItem.state = pinned ? .on : .off
    }

    private func installMenus() {
        let menu = NSMenu(title: "留白")
        let appRoot = NSMenuItem()
        let appMenu = NSMenu()
        appActionMenu = appMenu
        appMenu.autoenablesItems = false
        appMenu.delegate = self
        appMenu.addItem(withTitle: "关于留白", action: #selector(showAbout), keyEquivalent: "")
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "显示／隐藏小组件", action: #selector(toggleWidget), keyEquivalent: "")
        appMenu.addItem(withTitle: "开始计时", action: #selector(toggleTimer), keyEquivalent: "")
        appMenu.addItem(withTitle: "运行自检…", action: #selector(openDiagnostics), keyEquivalent: "")
        appMenu.addItem(withTitle: "设置…", action: #selector(showSettings), keyEquivalent: "")
        // Standard application-only aliases remain available without presenting
        // them as global shortcuts in the status menu.
        for (title, action, key) in [("设置…", #selector(showSettings), ","), ("隐藏小组件", #selector(hideWidget), "w")] {
            let alias = appMenu.addItem(withTitle: title, action: action, keyEquivalent: key)
            alias.isHidden = true
            alias.allowsKeyEquivalentWhenHidden = true
        }
        appMenu.addItem(.separator())
        appMenu.addItem(withTitle: "退出留白", action: #selector(quit), keyEquivalent: "q")
        appRoot.submenu = appMenu
        menu.addItem(appRoot)
        let editRoot = NSMenuItem(title: "编辑", action: nil, keyEquivalent: "")
        let edit = NSMenu(title: "编辑")
        for (title, selector, key) in [("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"), ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a")] {
            edit.addItem(withTitle: title, action: Selector(selector), keyEquivalent: key)
        }
        editRoot.submenu = edit
        menu.addItem(editRoot)
        NSApp.mainMenu = menu
        for item in appMenu.items where item.action != nil { item.target = self }

        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        statusItem.button?.image = NSImage(systemSymbolName: "circle.dotted.circle", accessibilityDescription: "留白")
        statusItem.button?.image?.isTemplate = true
        statusItem.button?.toolTip = "留白 · 注意力计时器"
        let statusMenu = NSMenu(title: "留白")
        statusMenu.autoenablesItems = false
        statusMenu.delegate = self
        statusLine = NSMenuItem(title: "留白 · 已暂停", action: nil, keyEquivalent: "")
        statusLine.isEnabled = false
        statusMenu.addItem(statusLine)
        statusMenu.addItem(.separator())
        statusMenu.addItem(withTitle: "显示／隐藏小组件", action: #selector(toggleWidget), keyEquivalent: "")
        toggleItem = statusMenu.addItem(withTitle: "开始计时", action: #selector(toggleTimer), keyEquivalent: "")
        statusMenu.addItem(withTitle: "运行自检…", action: #selector(openDiagnostics), keyEquivalent: "")
        statusMenu.addItem(withTitle: "设置…", action: #selector(showSettings), keyEquivalent: "")
        shortcutWarningItem = statusMenu.addItem(withTitle: "部分快捷键未启用…", action: #selector(showSettings), keyEquivalent: "")
        statusMenu.addItem(.separator())
        pinnedItem = statusMenu.addItem(withTitle: "置顶显示", action: #selector(togglePinned), keyEquivalent: "")
        statusMenu.addItem(withTitle: "位置归位", action: #selector(resetPosition), keyEquivalent: "")
        statusMenu.addItem(.separator())
        statusMenu.addItem(withTitle: "退出留白", action: #selector(quit), keyEquivalent: "q")
        for item in statusMenu.items where item.action != nil { item.target = self }
        statusItem.menu = statusMenu
        syncActionMenus()
    }

    private func syncActionMenus() {
        let prefs = preferences.value
        let actions: [(Selector, String)] = [(#selector(toggleWidget), "effectiveWidgetShortcut"),
                                             (#selector(toggleTimer), "effectiveTimerShortcut"),
                                             (#selector(showSettings), "effectiveSettingsShortcut")]
        let focusLocked = lastStatus["focusLocked"] as? Bool == true || lastStatus["phase"] as? String == "exhausted"
        for menu in [appActionMenu, statusItem?.menu].compactMap({ $0 }) {
            for item in menu.items where !item.isHidden && item !== shortcutWarningItem {
                guard let (_, key) = actions.first(where: { $0.0 == item.action }) else { continue }
                let definition = ShortcutDefinition.definition(for: prefs[key] as? String ?? "none")
                item.keyEquivalent = definition?.keyEquivalent ?? ""
                item.keyEquivalentModifierMask = definition?.modifiers ?? []
                item.toolTip = definition.map { "全局快捷键：\($0.display)" } ?? "未启用全局快捷键；可直接点击此菜单。"
                if item.action == #selector(toggleTimer) {
                    item.title = focusLocked ? "今日专注已用完" : running ? "暂停计时" : "开始计时"
                    item.isEnabled = ready && !focusLocked && lastStatus["canToggleTimer"] as? Bool != false
                    if !item.isEnabled { item.toolTip = lastStatus["timerBlockedReason"] as? String ?? "界面正在加载。" }
                } else if item.action == #selector(showSettings) {
                    item.isEnabled = ready && lastStatus["canOpenSettings"] as? Bool != false
                    if !item.isEnabled { item.toolTip = lastStatus["settingsBlockedReason"] as? String ?? "界面正在加载。" }
                }
            }
        }
        shortcutWarningItem?.isHidden = (prefs["error"] as? String ?? "").isEmpty
    }

    func menuWillOpen(_ menu: NSMenu) { syncActionMenus() }

    private func observeSession() {
        let center = NSWorkspace.shared.notificationCenter
        // Locking, display sleep, and switching user sessions do not mean that
        // the computer is asleep. Only actual system sleep excludes elapsed time.
        center.addObserver(self, selector: #selector(systemWillSleep), name: NSWorkspace.willSleepNotification, object: nil)
        center.addObserver(self, selector: #selector(systemDidWake), name: NSWorkspace.didWakeNotification, object: nil)
        NotificationCenter.default.addObserver(self, selector: #selector(screenChanged), name: NSApplication.didChangeScreenParametersNotification, object: nil)
    }

    @objc private func systemWillSleep() {
        guard lastSleepTimestamp == nil else { return }
        sleepSequence += 1
        health?.sleep()
        lastSleepTimestamp = Date().timeIntervalSince1970 * 1000
        sendCommand("sleep", payload: ["timestamp": lastSleepTimestamp!, "id": sleepSequence])
    }
    @objc private func systemDidWake() {
        health?.wake()
        guard let timestamp = lastSleepTimestamp else { sendCommand("tick"); return }
        // Resend the same sleep boundary in case WebKit could not run before
        // the machine slept. The bridge treats duplicate sleep events as no-ops.
        sendCommand("sleep", payload: ["timestamp": timestamp, "id": sleepSequence])
        sendCommand("wake", payload: ["timestamp": Date().timeIntervalSince1970 * 1000, "id": sleepSequence])
        lastSleepTimestamp = nil
    }
    @objc private func screenChanged() {
        window.setFrame(clamped(window.frame), display: true)
        syncAvailableHeight()
    }

    // Screen capacity is independent of the self-sizing window's current height.
    private var availableContentHeight: Double {
        let screen = window?.screen ?? NSScreen.main ?? NSScreen.screens.first
        return max(1, Double((screen?.visibleFrame.height ?? 916) - 16))
    }

    private func syncAvailableHeight() {
        guard ready else { return }
        webView.evaluateJavaScript("window.attentionNative?.setAvailableHeight(\(availableContentHeight))", completionHandler: nil)
    }

    private func clamped(_ frame: NSRect) -> NSRect {
        let screen = NSScreen.screens.first { $0.visibleFrame.intersects(frame) } ?? NSScreen.main ?? NSScreen.screens.first
        guard let visible = screen?.visibleFrame else { return frame }
        var result = frame
        result.size.width = min(result.width, visible.width - 16)
        result.size.height = min(result.height, visible.height - 16)
        result.origin.x = max(visible.minX, min(result.minX, visible.maxX - result.width))
        result.origin.y = max(visible.minY, min(result.minY, visible.maxY - result.height))
        return result
    }

    private var initialScript: String {
        let diagnostics = backgroundTesting ? "window.addEventListener(\"error\", e => window.webkit.messageHandlers.native.postMessage({type: \"testDiagnostic\", message: String(e.message || \"resource error\") + \" at \" + String(e.filename || \"\") + \":\" + String(e.lineno || 0)}));" : ""
        return diagnostics + "window.__nativeInitialState = \(store.scriptValue); window.__nativePreferences = \(preferences.scriptValue); window.__nativeAvailableHeight = \(availableContentHeight);"
    }

    private func resize(to contentHeight: Double, width: Double?) {
        guard contentHeight.isFinite, contentHeight > 100, contentHeight < 3000 else { return }
        let height = max(278, ceil(contentHeight))
        var frame = window.frame
        frame.origin.y += frame.height - height
        frame.size.height = height
        if let width, [506.0, 720.0, 920.0].contains(width) { frame.size.width = width }
        frame = clamped(frame)
        if frame != window.frame { window.setFrame(frame, display: true) }
    }

    @objc private func showWidget() {
        guard window != nil else { return }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
    }
    private func isInteractiveDragPoint(_ point: NSPoint) -> Bool {
        if dragExclusions.contains(where: { $0.contains(point) }) { return true }
        return dragRings.contains { ring in
            let radius = hypot(point.x - ring.center.x, point.y - ring.center.y)
            return radius >= ring.innerRadius && radius <= ring.outerRadius
        }
    }
    @objc private func hideWidget() { window.orderOut(nil) }
    @objc private func toggleWidget() {
        guard window != nil else { return }
        if window.isVisible && window.isKeyWindow && NSApp.isActive { hideWidget() }
        else { showWidget() }
    }
    private func closeWidget() {
        if preferences.closeBehavior == "pause" { sendCommand("pause") }
        hideWidget()
    }
    @objc private func toggleTimer() {
        guard ready else { showWidget(); showNotice("界面正在加载，请稍后再试。"); return }
        if lastStatus["canToggleTimer"] as? Bool == false {
            showWidget()
            showNotice(lastStatus["timerBlockedReason"] as? String ?? "请先完成当前操作。")
            return
        }
        sendCommand("toggle")
    }
    @objc private func showSettings() {
        let isInFront = window?.isVisible == true && window?.isKeyWindow == true && NSApp.isActive
        showWidget()
        guard ready else { pendingSettings = true; return }
        if lastStatus["canOpenSettings"] as? Bool == false {
            showNotice(lastStatus["settingsBlockedReason"] as? String ?? "请先完成当前操作。")
            return
        }
        sendCommand(isInFront ? "toggleSettings" : "settings")
    }
    @objc private func togglePinned() {
        preferences.setAlwaysOnTop(!pinned)
        applyWindowPreferences()
        if ready { webView.evaluateJavaScript("window.attentionNative.updatePreferences(\(preferences.scriptValue))", completionHandler: nil) }
    }
    private func applyWindowPreferences() {
        window.level = pinned ? .floating : .normal
        pinnedItem.state = pinned ? .on : .off
    }
    @objc private func resetPosition() {
        guard window != nil, let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let visible = screen.visibleFrame
        window.setFrameOrigin(NSPoint(x: max(visible.minX, visible.maxX - window.frame.width - 32), y: max(visible.minY, visible.maxY - window.frame.height - 32)))
    }
    @objc private func openDiagnostics() {
        guard let url = Bundle.main.url(forResource: "留白自检", withExtension: "app") else {
            showNotice("未找到自检工具，请从安装包打开「留白自检」。")
            return
        }
        NSWorkspace.shared.openApplication(at: url, configuration: NSWorkspace.OpenConfiguration()) { _, error in
            if error != nil { DispatchQueue.main.async { self.showNotice("自检工具未能打开，请从安装包单独打开「留白自检」。") } }
        }
    }
    private func probeWebHealth() {
        guard health != nil, lastSleepTimestamp == nil, !healthWebPending,
              ProcessInfo.processInfo.systemUptime - healthLastProbe >= 5 else { return }
        healthWebPending = true
        healthLastProbe = ProcessInfo.processInfo.systemUptime
        let generation = healthProbeGeneration
        webView.evaluateJavaScript("Boolean(window.attentionNative && document.querySelector('.timer-switch'))") { [weak self] value, error in
            guard let self, self.healthProbeGeneration == generation else { return }
            self.healthWebPending = false
            if error == nil { self.health?.webResponded(ready: self.ready && value as? Bool == true) }
        }
    }
    func applicationWillTerminate(_ notification: Notification) { health?.stop() }

    @objc private func showAbout() {
        NSApp.orderFrontStandardAboutPanel(options: [.applicationName: "留白", .applicationVersion: Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.1", .version: "桌面注意力小组件", .credits: NSAttributedString(string: "一次只做一件事，也记得休息。")])
        NSApp.activate(ignoringOtherApps: true)
    }
    @objc private func quit() { NSApp.terminate(nil) }
    @objc private func dismissNotice() { noticePopover?.performClose(nil) }

    private func showNotice(_ text: String) {
        guard let button = statusItem.button else { return }
        noticePopover?.performClose(nil)
        let controller = NSViewController()
        controller.view = NSView(frame: NSRect(x: 0, y: 0, width: 260, height: 110))
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: 13)
        label.frame = NSRect(x: 18, y: 48, width: 204, height: 45)
        controller.view.addSubview(label)
        let close = NSButton(title: "×", target: self, action: #selector(dismissNotice))
        close.identifier = NSUserInterfaceItemIdentifier("notice-close")
        close.isBordered = false
        close.font = .systemFont(ofSize: 19, weight: .medium)
        close.frame = NSRect(x: 230, y: 80, width: 22, height: 22)
        close.toolTip = "关闭提示"
        close.setAccessibilityLabel("关闭提示")
        close.keyEquivalent = "\u{1b}"
        close.keyEquivalentModifierMask = []
        controller.view.addSubview(close)
        let dismiss = NSButton(title: "知道了", target: self, action: #selector(dismissNotice))
        dismiss.bezelStyle = .rounded
        dismiss.frame = NSRect(x: 168, y: 12, width: 74, height: 28)
        controller.view.addSubview(dismiss)
        let popover = NSPopover()
        popover.contentViewController = controller
        popover.behavior = .transient
        noticePopover = popover
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        DispatchQueue.main.asyncAfter(deadline: .now() + 12) { [weak popover] in popover?.performClose(nil) }
    }

    private func showRestNotice() {
        guard let button = statusItem.button else { return }
        noticePopover?.performClose(nil)
        let controller = NSViewController()
        controller.view = NSView(frame: NSRect(x: 0, y: 0, width: 156, height: 50))
        let label = NSTextField(labelWithString: "注意休息了")
        label.font = .systemFont(ofSize: 13, weight: .medium)
        label.alignment = .center
        label.frame = NSRect(x: 16, y: 16, width: 124, height: 18)
        controller.view.addSubview(label)
        let popover = NSPopover()
        popover.contentViewController = controller
        popover.behavior = .transient
        popover.animates = false
        noticePopover = popover
        popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY)
        controller.view.window?.alphaValue = 1
        DispatchQueue.main.asyncAfter(deadline: .now() + 5) { [weak self, weak popover] in
            guard let self, let popover, self.noticePopover === popover, popover.isShown else { return }
            NSAnimationContext.runAnimationGroup { context in
                context.duration = NSWorkspace.shared.accessibilityDisplayShouldReduceMotion ? 0 : 0.3
                popover.contentViewController?.view.window?.animator().alphaValue = 0
            } completionHandler: { [weak popover] in
                popover?.performClose(nil)
            }
        }
    }

    private func sendCommand(_ command: String, payload: [String: Any]? = nil) {
        guard ready else { return }
        let data = try? JSONSerialization.data(withJSONObject: payload ?? [:])
        let value = data.flatMap { String(data: $0, encoding: .utf8) } ?? "{}"
        webView.evaluateJavaScript("window.attentionNative?.command('\(command)', \(value))", completionHandler: nil)
    }

    private func save(_ value: Any) -> Result<Void, Error> {
        do { try store.save(value); health?.saved(ok: true); return .success(()) }
        catch {
            health?.saved(ok: false)
            if !saveErrorShown {
                saveErrorShown = true
                if !testing {
                    let alert = NSAlert()
                    alert.messageText = "当前记录未能保存"
                    alert.informativeText = "\(error.localizedDescription)"
                    alert.beginSheetModal(for: window)
                }
            }
            return .failure(error)
        }
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let body = message.body as? [String: Any], let type = body["type"] as? String else { return }
        switch type {
        case "dailyCheckIn":
            // An explicit start shortcut must show the unanswered daily form.
            // Passive midnight ticks never send this request or steal focus.
            showWidget()
        case "testDiagnostic":
            if backgroundTesting, let message = body["message"] as? String { backgroundDiagnostics.append(message); backgroundProgress(backgroundStage) }
        case "ready":
            ready = true
            syncAvailableHeight()
            syncActionMenus()
            recordShortcutFixture()
            if pendingSettings { pendingSettings = false; showSettings() }
            if let timestamp = lastSleepTimestamp { sendCommand("sleep", payload: ["timestamp": timestamp, "id": sleepSequence]) }
            backgroundProgress("WebKit ready received")
            if diagnosticsTesting && !didRunTests {
                didRunTests = true
                // Fault injection exists only in an isolated test store, never the user's state.
                if arguments.contains("--diagnostics-block-main") {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { Thread.sleep(forTimeInterval: 28) }
                } else if arguments.contains("--diagnostics-block-web") {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
                        self?.webView.evaluateJavaScript("(() => { const end = Date.now()+28000; while(Date.now()<end) {} })()", completionHandler: nil)
                    }
                }
            }
            if testing && !diagnosticsTesting && !shortcutFixture && !didRunTests {
                didRunTests = true
                Task { if backgroundTesting { await runBackgroundTests() } else { await runTests() } }
            }
        case "save":
            let result = save(body["state"] ?? NSNull())
            if let requestID = body["requestId"] as? String {
                var reply: [String: Any] = ["requestId": requestID]
                switch result {
                case .success: reply["ok"] = true
                case .failure(let error): reply["ok"] = false; reply["error"] = error.localizedDescription
                }
                if let data = try? JSONSerialization.data(withJSONObject: reply), let json = String(data: data, encoding: .utf8) {
                    webView.evaluateJavaScript("window.attentionNative.resolveStateSave(\(json))", completionHandler: nil)
                }
            }
        case "resize":
            if let height = body["height"] as? Double { resize(to: height, width: body["width"] as? Double) }
        case "widgetAction":
            if let action = body["action"] as? String {
                if action == "close" { closeWidget() }
                else if ["hide", "suspend"].contains(action) { hideWidget() }
                else if action == "resetPosition" { resetPosition() }
            }
        case "preferences":
            guard let requestID = body["requestId"], let candidate = body["preferences"] as? [String: Any] else { return }
            var reply: [String: Any] = ["requestId": requestID]
            do {
                reply["preferences"] = try preferences.apply(candidate)
                applyWindowPreferences()
                reply["ok"] = true
            }
            catch { reply["ok"] = false; reply["error"] = error.localizedDescription; reply["preferences"] = preferences.value }
            syncActionMenus()
            recordShortcutFixture()
            if let data = try? JSONSerialization.data(withJSONObject: reply), let json = String(data: data, encoding: .utf8) {
                webView.evaluateJavaScript("window.attentionNative.resolvePreferences(\(json))", completionHandler: nil)
            }
        case "drag":
            if NSEvent.pressedMouseButtons & 1 != 0, let event = webView.lastMouseDown { window.performDrag(with: event) }
        case "dragRegions":
            func rectangles(_ value: Any?) -> [NSRect] {
                ((value as? [[String: Double]]) ?? []).compactMap { item in
                    guard let x = item["x"], let y = item["y"], let width = item["width"], let height = item["height"],
                          x.isFinite, y.isFinite, width > 0, height > 0 else { return nil }
                    return NSRect(x: x, y: y, width: width, height: height)
                }
            }
            dragAreas = rectangles(body["areas"])
            dragExclusions = rectangles(body["excluded"])
            dragRings = ((body["rings"] as? [[String: Double]]) ?? []).compactMap { item in
                guard let x = item["x"], let y = item["y"], let inner = item["innerRadius"], let outer = item["outerRadius"],
                      x.isFinite, y.isFinite, inner.isFinite, outer.isFinite, inner >= 0, outer > inner else { return nil }
                return (center: NSPoint(x: x, y: y), innerRadius: CGFloat(inner), outerRadius: CGFloat(outer))
            }
        case "status":
            lastStatus = body
            running = body["running"] as? Bool ?? false
            let focusLocked = body["focusLocked"] as? Bool ?? false
            let seconds = focusLocked ? 0 : (body["remainingSeconds"] as? Double ?? 0)
            let minutes = seconds.isFinite ? Int(floor(max(0, seconds) / 60)) : 0
            let time = String(format: "%d:%02d", minutes / 60, minutes % 60)
            let phase = body["phase"] as? String ?? "focus"
            let label = focusLocked || phase == "exhausted" ? "今日专注已用完" : running ? "计时中" : "已暂停"
            statusLine.title = "留白 · \(time) · \(label)"
            statusItem.button?.toolTip = statusLine.title
            toggleItem.title = focusLocked || phase == "exhausted" ? "今日专注已用完" : running ? "暂停计时" : "开始计时"
            toggleItem.isEnabled = !focusLocked && phase != "exhausted"
            syncActionMenus()
            recordShortcutFixture()
        case "restReminder":
            if !testing && preferences.visualReminder { showRestNotice() }
            if !testing && preferences.soundReminder { NSSound.beep() }
        case "notice":
            if let text = body["text"] as? String {
                if preferences.visualReminder {
                    statusItem.button?.toolTip = "留白 · \(text)"
                    if !testing { showNotice(text) }
                }
                if preferences.soundReminder && !testing { NSSound.beep() }
            }
        default: break
        }
    }

    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        decisionHandler(url.isFileURL && url.standardizedFileURL.path.hasPrefix(resourceURL.path + "/") ? .allow : .cancel)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard backgroundTesting else { return }
        backgroundDiagnostics.append("navigation finished")
        backgroundProgress(backgroundStage)
        webView.evaluateJavaScript("JSON.stringify({document: document.readyState, core: typeof AttentionTimerCore, bridge: typeof window.attentionNative, switchPresent: Boolean(document.querySelector('.timer-switch'))})") { [weak self] value, error in
            guard let self else { return }
            self.backgroundDiagnostics.append("navigation JS: " + String(describing: value ?? error?.localizedDescription ?? "empty"))
            self.backgroundProgress(self.backgroundStage)
        }
    }

    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        if testing { finishTests(["ok": false, "error": error.localizedDescription]); return }
        let alert = NSAlert()
        alert.messageText = "小组件未能加载"
        alert.informativeText = error.localizedDescription
        alert.beginSheetModal(for: window)
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        health?.webTerminated()
        healthProbeGeneration += 1
        healthWebPending = false
        ready = false
        webView.configuration.userContentController.removeAllUserScripts()
        webView.configuration.userContentController.addUserScript(WKUserScript(source: initialScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
        webView.reload()
    }
    func windowDidMove(_ notification: Notification) {
        if !testing { defaults.set(NSStringFromRect(window.frame), forKey: "windowFrame") }
    }
    func windowDidChangeScreen(_ notification: Notification) { syncAvailableHeight() }
    func windowDidResignKey(_ notification: Notification) { sendCommand("finishEditing") }
    func windowShouldClose(_ sender: NSWindow) -> Bool { closeWidget(); return false }
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool { showWidget(); return true }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting || !ready { return .terminateNow }
        quitting = true
        Task { @MainActor in
            _ = try? await webView.callAsyncJavaScript("window.attentionNative.command('pause'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();", arguments: [:], in: nil, contentWorld: .page)
            NSApp.reply(toApplicationShouldTerminate: true)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    private func js(_ source: String) async throws -> Any? { try await webView.evaluateJavaScript(source) }
    private func jsAsync(_ source: String) async throws -> Any? {
        try await webView.callAsyncJavaScript(source, arguments: [:], in: nil, contentWorld: .page)
    }
    private var passedChecks: [String] = []
    private func check(_ condition: Bool, _ message: String) throws {
        if !condition { throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: message]) }
        passedChecks.append(message)
    }
    private func wait(_ milliseconds: UInt64) async { try? await Task.sleep(nanoseconds: milliseconds * 1_000_000) }

    private func runNoticeCloseTests() async throws {
        func waitUntilClosed(_ popover: NSPopover) async -> Bool {
            for _ in 0..<60 {
                if !popover.isShown { return true }
                await wait(50)
            }
            return !popover.isShown
        }
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let before = try Data(contentsOf: store.url)
        do {
            showNotice("今天的注意力预算已用完，休息一下吧。")
            // Interact only once AppKit has finished presenting the popover.
            await wait(600)
            guard let popover = noticePopover,
                  let content = popover.contentViewController?.view,
                  let close = content.subviews.first(where: { $0.identifier?.rawValue == "notice-close" }) as? NSButton else {
                throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Every native notice needs a close button"])
            }
            try check(popover.isShown && close.isEnabled && content.bounds.contains(close.frame), "Native notice close button is visible and inside the popover")
            close.performClick(nil)
            // Wait for actual completion before showing another status-item popover.
            try check(await waitUntilClosed(popover), "Native notice close dismisses without selecting a reminder action")
            showNotice("Esc关闭验收")
            await wait(600)
            guard let keyboardPopover = noticePopover,
                  let keyboardContent = keyboardPopover.contentViewController?.view,
                  let event = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0,
                      windowNumber: keyboardContent.window?.windowNumber ?? 0, context: nil,
                      characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) else {
                throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Native notice keyboard fixture unavailable"])
            }
            try check(keyboardContent.performKeyEquivalent(with: event), "Native notice handles Escape")
            try check(await waitUntilClosed(keyboardPopover), "Escape dismisses the native notice")
        }
        _ = try await jsAsync("await window.attentionNative.whenStateSaved();")
        try check(try Data(contentsOf: store.url) == before, "Closing native notices never saves timer, rest or reminder changes")
    }

    private func runManualAccountingTests() async throws {
        _ = try await jsAsync("window.attentionNative.command('toggle'); document.querySelector('.manual-add-launcher').click(); await window.attentionNative.whenStateSaved();")
        try check(try await js("!document.querySelector('.manual-entry-overlay').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true, "Opening manual entry pauses the timer")
        let beforeCancel = try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String
        _ = try await js("document.querySelector('#manual-task').click()")
        try check(try await js("!document.querySelector('#manual-task-history').hidden && document.activeElement === document.querySelector('#manual-task')") as? Bool == true, "Clicking manual task input opens its history while keeping input focus")
        try check(try await js("(() => { const recent = window.openai.widgetState.privateContent.journal.recent; const options = [...document.querySelectorAll('.manual-task-history-option')]; return recent.length > 0 && options.length === recent.length && options[0].textContent.includes(recent[0].text); })()") as? Bool == true, "Manual task history shows the existing recent inputs in order")
        try check(try await js("(() => { const list = document.querySelector('#manual-task-history'), style = getComputedStyle(list); const gutter = list.offsetWidth-list.clientWidth-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth); return style.overflowY === 'scroll' && (getComputedStyle(list,'::-webkit-scrollbar').width === '8px' || gutter >= 7.5); })()") as? Bool == true, "Manual task history keeps an eight-pixel scrollbar track")
        _ = try await js("window.__manualHistoryExpected = window.openai.widgetState.privateContent.journal.recent[0].text; document.querySelector('.manual-task-history-option').click()")
        try check(try await js("document.querySelector('#manual-task').value === window.__manualHistoryExpected && document.querySelector('#manual-task-history').hidden") as? Bool == true, "Selecting manual history fills only the draft and closes the list")
        try check(try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String == beforeCancel, "Manual history selection changes neither current task, usage nor recent-input ordering")
        _ = try await js("document.querySelector('#manual-task').click(); document.querySelector('#manual-task').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));")
        try check(try await js("document.querySelector('#manual-task-history').hidden && !document.querySelector('.manual-entry-overlay').hidden") as? Bool == true, "The first Escape closes manual history without closing the form")
        _ = try await js("document.querySelector('#manual-task').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))")
        try check(try await js("document.querySelector('.manual-entry-overlay').hidden") as? Bool == true, "The second Escape cancels the manual entry form")
        try check(try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String == beforeCancel, "Cancelling a selected manual history draft preserves the original accounting and history")
        _ = try await js("document.querySelector('.analysis-add').click(); document.querySelector('.manual-entry-close').click()")
        try check(try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String == beforeCancel, "Closing manual entry changes neither usage nor records")
        try check(try await js("document.querySelector('.manual-entry-overlay').hidden && document.activeElement === document.querySelector('.analysis-add') && !document.querySelector('#manual-task').value") as? Bool == true, "Manual close discards the unsaved draft and returns focus")
        let beforeManualUsed = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double ?? 0
        let beforeManualTask = try await js("window.openai.widgetState.privateContent.timer.task") as? String
        let beforeManualBudget = try await js("window.openai.widgetState.privateContent.timer.settings.budgetMinutes") as? Int
        _ = try await js("document.querySelector('.analysis-add').click()")
        try check(try await jsAsync("""
            const state = window.openai.widgetState.privateContent;
            const lastMinute = Math.floor(Date.now() / 60000) * 60000;
            let start = Math.ceil(state.timer.cycleStartMs / 60000) * 60000;
            while (start + 60000 <= lastMinute && state.journal.entries.some(row => start < row.endMs && start + 60000 > row.startMs)) start += 60000;
            if (start + 60000 > lastMinute) throw new Error('Manual-entry native test needs one unrecorded past minute in this cycle.');
            const format = timestamp => { const date = new Date(timestamp), pad = value => String(value).padStart(2, '0'); return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; };
            document.querySelector('#manual-task').value = '原生补记自检';
            document.querySelector('#manual-start').value = format(start);
            document.querySelector('#manual-end').value = format(start + 60000);
            document.querySelector('.manual-entry-save').click();
            await window.attentionNative.whenStateSaved();
            return document.querySelector('.manual-entry-overlay').hidden && window.openai.widgetState.privateContent.journal.entries.some(row => row.task === '原生补记自检' && row.source === 'manual' && row.focusSeconds === 60);
            """) as? Bool == true, "Manual entry saves one real past minute with its source through native acknowledgment")
        let expectedUsed = beforeManualUsed + 60
        let afterManualUsed = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double ?? 0
        try check(abs(afterManualUsed - expectedUsed) < 0.000001, "Manual entry adds to the independent daily used total")
        try check(try await js("window.openai.widgetState.privateContent.timer.manualFocusUsedSeconds") as? Double == 60, "Manual focus is tracked separately")
        try check(try await js("window.openai.widgetState.privateContent.timer.task") as? String == beforeManualTask, "Manual entry does not replace the current task")
        try check(try await js("window.openai.widgetState.privateContent.timer.settings.budgetMinutes") as? Int == beforeManualBudget, "Manual entry preserves the future daily budget")
        try check(try await js("!document.querySelector('.today-balance, .analysis-metrics') && document.querySelector('.analysis-filters').nextElementSibling === document.querySelector('.analysis-sections')") as? Bool == true, "Analysis opens directly on the charts below the range controls")
        _ = try await js("document.querySelector('#analysis-range').value='today'; document.querySelector('#analysis-range').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#heading-timeline').scrollIntoView({block:'start'})")
        try check(try await js("(() => { const rows = window.openai.widgetState.privateContent.journal.entries.filter(row => row.cycleStartMs === window.openai.widgetState.privateContent.timer.cycleStartMs); const expected = rows.reduce((sum,row) => sum + row.focusSeconds + row.recoverySeconds,0); const buckets = [...document.querySelectorAll('.timeline-bucket')]; const total = buckets.reduce((sum,bucket) => sum + Number(bucket.dataset.seconds),0); const manual = buckets.reduce((sum,bucket) => sum + Number(bucket.dataset.manualSeconds),0); return buckets.length >= 23 && buckets.length <= 25 && document.querySelectorAll('.duration-axis').length === 3 && [...document.querySelectorAll('.duration-axis')].every(axis=>axis.textContent.includes('小时')) && Math.abs(total-expected)<0.000001 && Math.abs(manual-60)<0.000001 && buckets.every(bucket => Math.abs(Number(bucket.dataset.seconds)-Number(bucket.dataset.macSeconds)-Number(bucket.dataset.manualSeconds))<0.000001); })()") as? Bool == true, "Hourly histogram conserves recorded Mac and manual usage")
        try check(try await js("[...document.querySelectorAll('.timeline-bucket')].filter(bucket => Number(bucket.dataset.seconds)>0).every(bucket => bucket.querySelector('.timeline-stack').getBoundingClientRect().height>0)") as? Bool == true, "Nonempty histogram stacks have visible height in native WebKit")
        _ = try await js("[...document.querySelectorAll('.timeline-bucket')].find(bucket => Number(bucket.dataset.manualSeconds)>0).click()")
        try check(try await js("document.querySelector('.timeline-detail').textContent.includes('补记')") as? Bool == true, "Selecting a histogram bucket shows its source breakdown")
        _ = try await js("document.querySelector('.analysis-close').click(); document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));")
        _ = try await jsAsync("await window.attentionNative.whenStateSaved(); document.querySelector('.activity-launcher').click();")
        try check(try await js("document.querySelector('.budget-reconcile').hidden") as? Bool == false, "Manual ring changes expose the state-budget reconciliation action")
        try check(try await jsAsync("document.querySelector('.budget-reconcile').click(); await window.attentionNative.whenStateSaved(); const state = window.openai.widgetState.privateContent; return document.querySelector('.budget-reconcile').hidden && state.timer.activeSettings.budgetMinutes === state.stateMinutes[state.selectedState] && state.timer.manualFocusUsedSeconds === 60;") as? Bool == true, "Reconciliation restores the selected state budget while keeping manual usage")
        try check(try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double == afterManualUsed, "Budget reconciliation does not refund used time")
        _ = try await jsAsync("document.querySelector('.analysis-close').click(); document.querySelector('.status-choice[data-state=red]').click(); await window.attentionNative.whenStateSaved();")
        try check(try await js("window.openai.widgetState.privateContent.timer.activeSettings.budgetMinutes") as? Int == 60, "State selection still changes the current budget")
        try check(try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double == afterManualUsed, "State selection does not reset accumulated usage")
        _ = try await jsAsync("document.querySelector('.status-choice[data-state=green]').click(); await window.attentionNative.whenStateSaved();")
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("window.openai.widgetState.privateContent.timer.manualFocusUsedSeconds === 60 && window.openai.widgetState.privateContent.journal.entries.some(row => row.task === '原生补记自检' && row.source === 'manual' && row.focusSeconds === 60)") as? Bool == true, "Manual accounting and its record survive WebKit reload")
        try check(try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double == afterManualUsed, "Reload preserves the independent used total")
        _ = try await js("document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click(); const id = window.openai.widgetState.privateContent.journal.entries.find(row => row.task === '原生补记自检').id; [...document.querySelectorAll('.record-delete-button')].find(button => button.dataset.recordId === id).click();")
        try check(try await jsAsync("document.querySelector('.record-delete-confirm').click(); await window.attentionNative.whenStateSaved(); return document.querySelector('.record-delete-overlay').hidden && !window.openai.widgetState.privateContent.journal.entries.some(row => row.task === '原生补记自检');") as? Bool == true, "A manual record can be durably deleted from the records tab")
        try check(try await js("window.openai.widgetState.privateContent.timer.manualFocusUsedSeconds") as? Double == 0, "Deleting a manual record refunds its manual usage ledger")
        try check(abs((try await js("new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer, Date.now()).view().usedSeconds") as? Double ?? -1) - beforeManualUsed) < 0.000001, "Daily used balance refunds the deleted manual minute")
        _ = try await js("document.querySelector('#heading-timeline').scrollIntoView({block:'start'})")
        try check(try await js("[...document.querySelectorAll('.timeline-bucket')].every(bucket => Number(bucket.dataset.manualSeconds) === 0)") as? Bool == true, "Histogram and daily balance both reflect the deleted manual minute")
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("window.openai.widgetState.privateContent.timer.manualFocusUsedSeconds === 0 && !window.openai.widgetState.privateContent.journal.entries.some(row => row.task === '原生补记自检')") as? Bool == true, "Deleted manual records and their refunded usage survive reload")
        try check(abs((try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds + window.openai.widgetState.privateContent.timer.recoveryUsedSeconds") as? Double ?? -1) - beforeManualUsed) < 0.000001, "Final reload preserves the refunded manual time")
    }

    private func runManualOverageTests() async throws {
        try check(testing, "Manual overage fixtures must use the isolated native test store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        let baselinePrivate = baseline["privateContent"] as! [String: Any]
        var fixture = baseline
        var fixturePrivate = baselinePrivate
        var fixtureTimer = baselinePrivate["timer"] as! [String: Any]
        // A valid isolated 24-hour cycle leaves 8 past hours available at any
        // time of day. The 182-minute seed and 270-minute manual entry touch,
        // never overlap, and both end before the real current clock.
        let cycleStart = floor(Date().timeIntervalSince1970 / 60) * 60000 - 8 * 3600000
        let seedEnd = cycleStart + 182 * 60000
        fixtureTimer["settings"] = ["budgetMinutes": 240, "resetTime": "04:00"]
        fixtureTimer["activeSettings"] = ["budgetMinutes": 240, "resetTime": "04:00"]
        fixtureTimer["cycleStartMs"] = cycleStart
        fixtureTimer["cycleEndMs"] = cycleStart + 24 * 3600000
        fixtureTimer["task"] = "超额补记原生基线"
        fixtureTimer["focusUsedSeconds"] = 182 * 60
        fixtureTimer["recoveryUsedSeconds"] = 0
        fixtureTimer["manualFocusUsedSeconds"] = 0
        fixtureTimer["manualRecoveryUsedSeconds"] = 0
        fixtureTimer["focusLocked"] = false
        fixtureTimer["running"] = false
        fixturePrivate["timer"] = fixtureTimer
        fixturePrivate["journal"] = ["version": 1, "recent": [], "entries": [[
            "id": "native-overage-seed", "task": "已计时182分钟", "phase": "focus",
            "cycleStartMs": cycleStart, "startMs": cycleStart, "endMs": seedEnd,
            "focusSeconds": 182 * 60, "recoverySeconds": 0, "source": "mac"
        ]]]
        fixturePrivate["workRest"] = ["version": 1, "continuousSeconds": 0,
            "nextReminderSeconds": 3000, "resting": false, "restSeconds": 0, "restLastObservedMs": NSNull()]
        fixturePrivate["selectedState"] = "green"
        fixture["privateContent"] = fixturePrivate
        do {
            try store.save(fixture)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("(() => { const view = new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer,Date.now()).view(); return view.focusBudgetSeconds === 240*60 && view.focusUsedSeconds === 182*60 && view.focusRemainingSeconds === 58*60 && view.recoveryRemainingSeconds === 0 && view.phase === 'focus' && !view.running; })()") as? Bool == true, "Four-hour focus budget retains 182 used minutes and 58 minutes of allowance")
            _ = try await js("document.querySelector('.manual-add-launcher').click()")
            try check(try await js("""
                (() => {
                  const state = window.openai.widgetState.privateContent, start = state.timer.cycleStartMs + 182*60000;
                  const format = timestamp => { const date = new Date(timestamp), pad = value => String(value).padStart(2, '0'); return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`; };
                  document.querySelector('#manual-task').value = '原生完整补记四个半小时';
                  document.querySelector('#manual-start').value = format(start);
                  document.querySelector('#manual-end').value = format(start + 270*60000);
                  document.querySelector('#manual-end').dispatchEvent(new Event('input',{bubbles:true}));
                  const preview = document.querySelector('.manual-entry-preview').textContent;
                  return preview.includes('4 小时 30 分钟') && preview.includes('58 分钟') && preview.includes('3 小时 32 分钟') && preview.includes('仍可完整保存') && !document.querySelector('.manual-entry-save').disabled && document.querySelectorAll('.manual-entry-dialog select').length === 0;
                })()
                """) as? Bool == true, "Focus-only manual preview accepts all 4.5 hours and explains 58 charged / 212 excess minutes")
            try check(try await jsAsync("document.querySelector('.manual-entry-save').click(); await window.attentionNative.whenStateSaved(); return document.querySelector('.manual-entry-overlay').hidden && window.openai.widgetState.privateContent.timer.focusUsedSeconds === 452*60 && window.openai.widgetState.privateContent.journal.entries.some(row => row.task === '原生完整补记四个半小时' && row.source === 'manual' && row.focusSeconds === 270*60);") as? Bool == true, "Over-budget manual entry succeeds through the native save acknowledgment")
            let saved = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let savedPrivate = saved["privateContent"] as! [String: Any]
            let savedTimer = savedPrivate["timer"] as! [String: Any]
            let savedEntries = (savedPrivate["journal"] as? [String: Any])?["entries"] as? [[String: Any]]
            try check(savedTimer["focusLocked"] as? Bool == true, "Focus exhaustion is committed to the native disk file")
            try check(savedTimer["focusUsedSeconds"] as? Double == 452 * 60 && savedTimer["manualFocusUsedSeconds"] as? Double == 270 * 60 && savedTimer["recoveryUsedSeconds"] as? Double == 0 && savedTimer["running"] as? Bool == false, "Native disk preserves all 452 actual focus minutes and 270 manual minutes without inventing other use")
            try check(savedEntries?.count == 2 && savedEntries?.contains(where: { $0["source"] as? String == "manual" && $0["focusSeconds"] as? Double == 270 * 60 }) == true, "Native disk preserves the complete 4.5-hour manual journal segment")
            try check(try await js("(() => { const view = new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer,Date.now()).view(); return view.focusRemainingSeconds === 0 && view.recoveryRemainingSeconds === 0 && view.remainingSeconds === 0 && view.phase === 'exhausted' && view.focusOverBudgetSeconds === 212*60 && view.usedSeconds === 452*60 && Number(document.querySelector('.usage-overage').dataset.seconds) === 212*60 && document.querySelector('.dial-time').textContent === '0:00' && document.querySelector('.timer-switch').disabled; })()") as? Bool == true, "Native UI shows all 452 actual focus minutes, zero balance and 212 excess minutes with no reserved phase")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            let reloadedTimer = try await js("window.openai.widgetState.privateContent.timer") as? NSDictionary
            let reloadedJournal = try await js("window.openai.widgetState.privateContent.journal") as? NSDictionary
            try check(reloadedTimer?.isEqual(savedPrivate["timer"]) == true && reloadedJournal?.isEqual(savedPrivate["journal"]) == true, "WebKit reload retains the full over-budget timer and journal without clamping or starting")
            try check(try await js("document.querySelector('.dial-time').textContent === '0:00' && document.querySelector('.timer-dial').textContent.trim() === '0:00' && document.querySelector('.dial-time').disabled && document.querySelector('.timer-switch').disabled && [...document.querySelectorAll('.status-choice')].every(button => button.disabled) && document.querySelector('.ring-adjust').getAttribute('aria-disabled') === 'true'") as? Bool == true, "Reload shows only the zero time, with no labels below the switch, and disables timing and budget controls")
            try check(lastStatus["focusLocked"] as? Bool == true && lastStatus["remainingSeconds"] as? Double == 0 && statusLine.title == "留白 · 0:00 · 今日专注已用完" && toggleItem.title == "今日专注已用完" && !toggleItem.isEnabled, "Native status and menu show locked zero time with no additional timing action")
            try check(try await jsAsync("const ordered = value => value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value; const stable = value => JSON.stringify(ordered(value)); const before = stable(window.openai.widgetState.privateContent.timer); document.querySelector('[data-state=green]').click(); document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true})); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved(); return stable(window.openai.widgetState.privateContent.timer) === before && document.querySelector('.ring-confirmation').hidden;") as? Bool == true, "State selection and ring keyboard input cannot replenish locked focus")
            _ = try await js("window.__lockedBeforeToggle = JSON.stringify([window.openai.widgetState.privateContent.timer, window.openai.widgetState.privateContent.journal, window.openai.widgetState.privateContent.workRest])")
            let beforeLockedToggle = try Data(contentsOf: store.url)
            toggleTimer()
            await wait(150)
            try check(try await jsAsync("await window.attentionNative.whenStateSaved(); const state = window.openai.widgetState.privateContent; return JSON.stringify([state.timer,state.journal,state.workRest]) === window.__lockedBeforeToggle && !state.timer.running && state.timer.focusLocked && !state.workRest.resting && state.timer.recoveryUsedSeconds === 0;") as? Bool == true, "The native timer shortcut cannot restart timing after focus exhaustion")
            try check(try Data(contentsOf: store.url) == beforeLockedToggle, "A blocked native toggle leaves the persisted timer, journal and rest state unchanged")
            _ = try await js("window.__lockedRestTimer = JSON.stringify(window.openai.widgetState.privateContent.timer); document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});")
            try check(try await js("!document.querySelector('.insight-rest-start').disabled && document.querySelector('.insight-rest-start').textContent === '开始休息'") as? Bool == true, "An independent explicit-rest entry remains available after focus exhaustion")
            try check(try await jsAsync("document.querySelector('.insight-rest-start').click(); await window.attentionNative.whenStateSaved(); const state = window.openai.widgetState.privateContent; return state.workRest.resting && !state.timer.running && state.timer.focusLocked && JSON.stringify(state.timer) === window.__lockedRestTimer;") as? Bool == true, "Explicit rest remains available without consuming or restoring timer allowance")
            _ = try await jsAsync("document.querySelector('.rest-resume').click(); await window.attentionNative.whenStateSaved();")
            let lockedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let lockedTimer = (lockedDisk["privateContent"] as? [String: Any])?["timer"] as? [String: Any]
            try check(lockedTimer?["focusLocked"] as? Bool == true && lockedTimer?["focusUsedSeconds"] as? Double == 452 * 60 && lockedTimer?["recoveryUsedSeconds"] as? Double == 0 && lockedTimer?["running"] as? Bool == false, "Ending explicit rest retains locked zero availability and unchanged historical accounting")

        } catch {
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        let restoredTimer = try await js("window.openai.widgetState.privateContent.timer") as? NSDictionary
        let restoredJournal = try await js("window.openai.widgetState.privateContent.journal") as? NSDictionary
        // Compare the persisted JSON representation: WebKit bridges nested
        // fractional NSNumber values differently from JSONSerialization.
        let expectedTimerJSON = try JSONSerialization.data(withJSONObject: baselinePrivate["timer"]!, options: [.sortedKeys])
        let restoredTimerJSON = try JSONSerialization.data(withJSONObject: restoredTimer ?? [:], options: [.sortedKeys])
        let expectedJournalJSON = try JSONSerialization.data(withJSONObject: baselinePrivate["journal"]!, options: [.sortedKeys])
        let restoredJournalJSON = try JSONSerialization.data(withJSONObject: restoredJournal ?? [:], options: [.sortedKeys])
        try check(restoredTimerJSON == expectedTimerJSON && restoredJournalJSON == expectedJournalJSON, "Overage tests restore the original preview task, timer and journal fixture")
    }

    private func backgroundProgress(_ stage: String, checks: [String]? = nil) {
        guard backgroundTesting else { return }
        backgroundStage = stage
        if let checks { backgroundChecks = checks }
        let progress: [String: Any] = ["stage": stage, "checks": backgroundChecks, "diagnostics": backgroundDiagnostics, "ready": ready]
        if let index = arguments.firstIndex(of: "--background-self-test"), arguments.indices.contains(index + 1), !arguments[index + 1].hasPrefix("--"),
           let data = try? JSONSerialization.data(withJSONObject: progress, options: [.prettyPrinted, .sortedKeys]) {
            try? data.write(to: URL(fileURLWithPath: arguments[index + 1] + ".progress.json"), options: .atomic)
        }
        print("Background test: " + stage)
    }

    /// Uses only the isolated test store. No physical lock, sleep, or private state.
    private func runBackgroundTests() async {
        var checks: [String] = []
        var result: [String: Any]
        do {
            backgroundProgress("starting isolated timer")
            await wait(400)
            try check(testing && store.url.path.contains("liubai-test-"), "Background checks require the isolated test store")
            _ = try await jsAsync("document.querySelector('#daily-sleep').value='8'; document.querySelector('[name=daily-feeling][value=good]').click(); document.querySelector('.daily-checkin-save').click(); await window.attentionNative.whenStateSaved();")
            _ = try await jsAsync("window.attentionNative.command('toggle'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            try check(running, "Isolated focus timer starts")
            backgroundProgress("timer started; reading initial usage")
            let initialUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            let hiddenAt = ProcessInfo.processInfo.systemUptime
            hideWidget()
            backgroundProgress("window hidden; waiting 11.5 seconds")
            await wait(11500)
            backgroundProgress("checking live hidden status and disk")
            try check(!window.isVisible && running, "A window hidden longer than ten seconds keeps timing")
            let disk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let diskTimer = (disk["privateContent"] as? [String: Any])?["timer"] as? [String: Any]
            let diskUsed = diskTimer?["focusUsedSeconds"] as? Double ?? -1
            let diskJournal = (disk["privateContent"] as? [String: Any])?["journal"] as? [String: Any]
            let recordedSeconds = (diskJournal?["entries"] as? [[String: Any]] ?? [])
                .reduce(0.0) { $0 + ($1["focusSeconds"] as? Double ?? 0) }
            try check(abs(recordedSeconds - diskUsed) < 0.001, "Hidden disk journal matches accrued focus time")
            try check(diskTimer?["running"] as? Bool == true && diskUsed - initialUsed >= 5,
                      "Hidden focus time reaches disk before any foreground snapshot")
            backgroundProgress("hidden disk verified; reading menu status")
            let remaining = lastStatus["remainingSeconds"] as? Double ?? 14400
            let hiddenElapsed = ProcessInfo.processInfo.systemUptime - hiddenAt
            try check(abs((14400 - remaining - initialUsed) - hiddenElapsed) < 2,
                      "Hidden native ticks keep live status within two seconds of elapsed time")
            backgroundProgress("requesting hidden WebKit snapshot and save acknowledgment")
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let hiddenUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            try check(abs(hiddenUsed - initialUsed - hiddenElapsed) < 2, "Hidden elapsed time is neither skipped nor doubled")
            checks.append("actual hidden window >10 seconds: timer, menu status, live disk persistence and elapsed accounting")

            backgroundProgress("testing default close behavior and preference persistence", checks: checks)
            try check(preferences.closeBehavior == "pause", "Missing close preference defaults to pause")
            showWidget()
            await wait(250)
            _ = try await js("document.querySelector('.widget-close').click()")
            await wait(250)
            try check(!window.isVisible && !running, "Default red close pauses and hides")
            showWidget()
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let defaultClosedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            try check(((defaultClosedDisk["privateContent"] as? [String: Any])?["timer"] as? [String: Any])?["running"] as? Bool == false,
                      "Default red close persists its paused state")
            _ = try await js("window.attentionNative.command('toggle')")
            await wait(100)
            let defaultShouldClose = windowShouldClose(window)
            await wait(200)
            try check(!defaultShouldClose && !window.isVisible && !running, "Native close delegate honors default pause")
            showWidget()
            let prefsURL = store.url.deletingLastPathComponent().appendingPathComponent("preferences.json")
            try check(try await jsAsync("await window.attentionNative.savePreferences({...window.attentionNative.getPreferences(), closeBehavior:'hide'}); return window.attentionNative.getPreferences().closeBehavior === 'hide';") as? Bool == true,
                      "Close behavior saves through the native preferences acknowledgment")
            let reloadedPreferences = NativePreferences(defaults: defaults, testing: true, shortcuts: GlobalShortcuts(), testPersistenceURL: prefsURL)
            try check(reloadedPreferences.closeBehavior == "hide", "Close behavior survives isolated preferences reload")
            let beforeInvalidPrefs = try Data(contentsOf: prefsURL)
            try check(try await jsAsync("let rejected=false; try { await window.attentionNative.savePreferences({...window.attentionNative.getPreferences(),closeBehavior:'invalid'}); } catch { rejected=true; } return rejected && window.attentionNative.getPreferences().closeBehavior === 'hide';") as? Bool == true,
                      "Invalid close behavior rejects and restores the confirmed bridge preference")
            try check(preferences.closeBehavior == "hide" && (try Data(contentsOf: prefsURL)) == beforeInvalidPrefs,
                      "Rejected close preference preserves native memory and disk")
            try check(try await jsAsync("const candidate={...window.attentionNative.getPreferences()}; delete candidate.closeBehavior; await window.attentionNative.savePreferences(candidate); return window.attentionNative.getPreferences().closeBehavior === 'hide';") as? Bool == true,
                      "Older preference payloads preserve the saved close behavior")
            let blockedDirectory = store.url.deletingLastPathComponent().appendingPathComponent("blocked-preferences")
            try Data("test-only".utf8).write(to: blockedDirectory)
            let failedPreferences = NativePreferences(defaults: defaults, testing: true, shortcuts: GlobalShortcuts(), testPersistenceURL: blockedDirectory.appendingPathComponent("preferences.json"))
            var failedCandidate = failedPreferences.value
            failedCandidate["closeBehavior"] = "hide"
            var rejectedWrite = false
            do { _ = try failedPreferences.apply(failedCandidate) } catch { rejectedWrite = true }
            try check(rejectedWrite && failedPreferences.closeBehavior == "pause", "Failed preference storage leaves the previously confirmed close behavior intact")
            try FileManager.default.removeItem(at: blockedDirectory)
            checks.append("red close defaults to pause and hide; its preference persists, accepts old payloads and rolls back invalid or failed writes")
            _ = try await js("window.attentionNative.command('toggle')")
            await wait(100)

            for (selector, label) in [(".widget-suspend", "orange hide button"), (".widget-close", "red close button")] {
                backgroundProgress("testing " + label, checks: checks)
                showWidget()
                await wait(250)
                _ = try await js("document.querySelector('\(selector)').click()")
                await wait(250)
                try check(!window.isVisible && running, "\(label) preserves active timing")
                checks.append(label + " preserves active timing")
            }
            showWidget()
            await wait(250)
            backgroundProgress("testing window-close delegate", checks: checks)
            // A borderless panel has no standard close control; exercise its
            // delegate directly. The actual red button is verified above.
            let shouldClose = windowShouldClose(window)
            await wait(250)
            try check(!shouldClose && !window.isVisible && running, "Window-close delegate preserves active timing")
            checks.append("window-close delegate hides without stopping active timing")

            showWidget()
            await wait(250)
            backgroundProgress("testing menu hide", checks: checks)
            let menu = statusItem.menu!
            guard let hideIndex = menu.items.firstIndex(where: { $0.action == #selector(toggleWidget) }) else {
                throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Hide menu item missing"])
            }
            menu.performActionForItem(at: hideIndex)
            await wait(250)
            try check(!window.isVisible && running, "Menu hide preserves active timing")
            checks.append("menu hide preserves active timing")

            showWidget()
            await wait(300)
            backgroundProgress("testing widget shortcut route", checks: checks)
            try check(window.isKeyWindow && NSApp.isActive, "Shortcut route begins with the widget in front")
            shortcuts.onPress?(1)
            await wait(250)
            try check(!window.isVisible && running, "Widget shortcut hide route preserves active timing")
            shortcuts.onPress?(1)
            await wait(250)
            try check(window.isVisible && running, "Widget shortcut show route preserves active timing")
            checks.append("widget shortcut callback hides and shows without changing active timing")

            backgroundProgress("testing key focus resignation", checks: checks)
            window.resignKey()
            await wait(300)
            try check(!window.isKeyWindow && running, "Resigning key focus preserves active timing")
            _ = try await js("window.attentionNative.command('snapshot')")
            try check(try await js("window.openai.widgetState.privateContent.timer.running") as? Bool == true,
                      "Focus loss keeps the Web timer running")
            checks.append("actual native key-window focus loss preserves active timing")

            backgroundProgress("testing lock, display and user-session notifications", checks: checks)
            let workspaceNotifications = NSWorkspace.shared.notificationCenter
            // These posts stay inside this test process. Never broadcast a fake
            // system lock to DistributedNotificationCenter or lock the Mac.
            for name in [NSWorkspace.screensDidSleepNotification, NSWorkspace.sessionDidResignActiveNotification,
                         NSWorkspace.screensDidWakeNotification, NSWorkspace.sessionDidBecomeActiveNotification] {
                workspaceNotifications.post(name: name, object: nil)
            }
            NotificationCenter.default.post(name: NSNotification.Name("com.apple.screenIsLocked"), object: nil)
            NotificationCenter.default.post(name: NSNotification.Name("com.apple.screenIsUnlocked"), object: nil)
            await wait(350)
            _ = try await js("window.attentionNative.command('snapshot')")
            try check(running, "Display sleep, user-session changes and process-local lock notifications do not pause")
            checks.append("process-local display sleep/user-session notifications keep timing; no distributed lock-pause observer is registered")

            backgroundProgress("testing actual system-sleep callback policy", checks: checks)
            workspaceNotifications.post(name: NSWorkspace.willSleepNotification, object: nil)
            await wait(100)
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let sleepingUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            workspaceNotifications.post(name: NSWorkspace.willSleepNotification, object: nil)
            await wait(550)
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let stillSleepingUsed = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double
            try check(running && stillSleepingUsed == sleepingUsed, "System sleep retains running intent but repeated sleep and ticks add no time")
            let wakeAt = Date().timeIntervalSince1970 * 1000
            workspaceNotifications.post(name: NSWorkspace.didWakeNotification, object: nil)
            await wait(350)
            _ = try await js("window.attentionNative.command('snapshot')")
            let resumedUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            try check(running && resumedUsed > sleepingUsed && resumedUsed - sleepingUsed < 1,
                      "Waking resumes previous active timing and excludes the sleeping interval")
            let resumedEntries = try await js("window.openai.widgetState.privateContent.journal.entries") as? [[String: Any]] ?? []
            try check(resumedEntries.contains { ($0["startMs"] as? Double ?? 0) >= wakeAt - 10 },
                      "Post-wake journal starts a new segment instead of spanning system sleep")
            await wait(250)
            workspaceNotifications.post(name: NSWorkspace.didWakeNotification, object: nil)
            _ = try await js("window.attentionNative.command('snapshot')")
            let duplicateWakeUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            try check(duplicateWakeUsed > resumedUsed + 0.1, "Duplicate wake does not erase ordinary elapsed work")
            checks.append("system-sleep notifications exclude elapsed time, retain active intent, split the journal and tolerate duplicate sleep/wake")

            workspaceNotifications.post(name: NSWorkspace.willSleepNotification, object: nil)
            await wait(100)
            _ = try await jsAsync("window.attentionNative.command('pause'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let pausedUsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? -1
            workspaceNotifications.post(name: NSWorkspace.didWakeNotification, object: nil)
            await wait(300)
            _ = try await js("window.attentionNative.command('snapshot')")
            let pausedAfterWake = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double
            try check(!running && pausedAfterWake == pausedUsed, "A manual pause during sleep is not undone by wake")
            workspaceNotifications.post(name: NSWorkspace.willSleepNotification, object: nil)
            await wait(100)
            workspaceNotifications.post(name: NSWorkspace.didWakeNotification, object: nil)
            await wait(250)
            _ = try await js("window.attentionNative.command('snapshot')")
            let alreadyPausedAfterWake = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double
            try check(!running && alreadyPausedAfterWake == pausedUsed, "A timer paused before sleep stays paused after waking")
            checks.append("manual pause during sleep and an already-paused timer both remain stopped after waking")

            showWidget()
            await wait(250)
            backgroundProgress("testing paused window hide/show", checks: checks)
            for selector in [".widget-suspend", ".widget-close"] {
                _ = try await js("document.querySelector('\(selector)').click()")
                await wait(200)
                try check(!window.isVisible && !running, "Hiding an already paused timer does not start it")
                showWidget()
                await wait(200)
                try check(window.isVisible && !running, "Showing an already paused timer does not start it")
            }
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            try check((try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) == pausedUsed,
                      "Paused hide/show does not add recorded time")
            checks.append("paused red/orange hide and show preserve stopped state and exact usage")
            result = ["ok": true, "checks": checks, "hiddenSeconds": hiddenElapsed, "hiddenCreditedSeconds": hiddenUsed - initialUsed, "stateFile": store.url.path]
        } catch {
            result = ["ok": false, "checks": checks, "error": error.localizedDescription, "stage": backgroundStage, "diagnostics": backgroundDiagnostics]
        }
        // A failed hidden-WebKit operation must not hide the original failure
        // behind another unbounded wait during test cleanup.
        backgroundProgress("cleaning up isolated test", checks: checks)
        showWidget()
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [weak self] in
            guard let self, !self.quitting else { return }
            var final = result
            final["cleanupError"] = "Isolated final pause/save did not acknowledge within two seconds"
            if result["ok"] as? Bool == true { final["ok"] = false }
            self.nativeTimer?.invalidate()
            self.finishTests(final)
        }
        _ = try? await jsAsync("window.attentionNative.command('pause'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        nativeTimer?.invalidate()
        finishTests(result)
    }

    /// Exercises the real first-use UI and disk bridge using only the isolated store.
    private func runDailyCheckInTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Daily check-in checks require an isolated native store")
        try check(try await js("!document.querySelector('.daily-checkin-overlay').hidden && document.querySelector('#daily-sleep').value === '' && document.querySelectorAll('[name=daily-feeling]:checked').length === 0") as? Bool == true, "First use asks for sleep and feeling without inventing answers")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        try check(try await js("window.attentionNative.command('toggle'); !window.openai.widgetState.privateContent.timer.running && !document.querySelector('.daily-checkin-overlay').hidden") as? Bool == true, "Native timer command cannot bypass an unanswered daily check-in")
        hideWidget()
        _ = try await js("window.attentionNative.command('toggle')")
        await wait(250)
        try check(window.isVisible && !running, "An explicit start command reveals the unanswered daily form without starting work")
        try check(try await js("(() => { const root = document.querySelector('#attention-timer').getBoundingClientRect(), save = document.querySelector('.daily-checkin-save').getBoundingClientRect(); return save.width > 0 && save.bottom <= innerHeight && save.right <= root.right; })()") as? Bool == true, "Native compact window fits the first-use form and save button")
        let saved = try await jsAsync("""
            const sleep = document.querySelector('#daily-sleep'), feeling = document.querySelector('[name=daily-feeling][value=tired]');
            sleep.value = '5.5'; sleep.dispatchEvent(new Event('input',{bubbles:true})); sleep.dispatchEvent(new Event('change',{bubbles:true}));
            feeling.click();
            document.querySelector('.daily-checkin-save').click(); await window.attentionNative.whenStateSaved();
            const state = window.openai.widgetState.privateContent;
            return document.querySelector('.daily-checkin-overlay').hidden && state.dailyCheckIn.entries.length === 1
              && state.workRest.reminderMinutes === 25 && state.workRest.nextReminderSeconds === 1500
              && !state.timer.running && state.timer.focusUsedSeconds === 0 && state.timer.activeSettings.budgetMinutes === 240;
            """) as? Bool == true
        let disk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        let content = disk["privateContent"] as? [String: Any]
        let rows = (content?["dailyCheckIn"] as? [String: Any])?["entries"] as? [[String: Any]]
        try check(saved && rows?.count == 1 && rows?.first?["sleepHours"] as? Double == 5.5 && rows?.first?["feeling"] as? String == "tired" && rows?.first?["task"] == nil, "Daily check-in waits for native disk acknowledgment and changes only the reminder cadence")
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.daily-checkin-overlay').hidden && window.openai.widgetState.privateContent.workRest.reminderMinutes === 25 && !window.openai.widgetState.privateContent.timer.running") as? Bool == true, "Same-day WebKit reload retains the choice without asking again or starting work")
        try check(try await jsAsync("""
            document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
            document.querySelector('.daily-checkin-edit').click(); document.querySelector('#daily-sleep').value='8'; document.querySelector('[name=daily-feeling][value=good]').click(); document.querySelector('.daily-checkin-save').click();
            await window.attentionNative.whenStateSaved();
            const state = window.openai.widgetState.privateContent;
            const result = !document.querySelector('.daily-checkin-skip') && document.querySelector('.daily-checkin-save').textContent==='↵' && state.dailyCheckIn.entries[0].status === 'completed' && state.workRest.reminderMinutes === 50
              && state.workRest.nextReminderSeconds === 3000 && !state.timer.running && state.timer.focusUsedSeconds === 0;
            if (!document.querySelector('.analysis-panel').hidden) document.querySelector('.analysis-close').click();
            return result;
            """) as? Bool == true, "Return button saves an edited answer and updates reminders without changing usage")
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.daily-checkin-overlay').hidden && window.openai.widgetState.privateContent.dailyCheckIn.entries[0].sleepHours === 8") as? Bool == true, "The edited check-in survives native reload")
    }

    private func runShortcutMenuTests() throws {
        let baseline = preferences.value
        defer { _ = try? preferences.apply(baseline); syncActionMenus() }
        let selectors = [#selector(toggleWidget), #selector(toggleTimer), #selector(showSettings)]
        func verify(_ values: [String]) throws {
            for menu in [appActionMenu!, statusItem.menu!] {
                for (index, selector) in selectors.enumerated() {
                    let matches = menu.items.filter { !$0.isHidden && $0.action == selector && $0 !== shortcutWarningItem }
                    try check(matches.count == 1, "One visible menu action per global shortcut")
                    let definition = ShortcutDefinition.definition(for: values[index])
                    try check(matches[0].keyEquivalent == (definition?.keyEquivalent ?? "") && matches[0].keyEquivalentModifierMask == (definition?.modifiers ?? []), "Menu shortcuts match effective native preferences")
                }
            }
        }
        syncActionMenus()
        try verify(ShortcutDefinition.defaults)
        var candidate = baseline
        for (key, value) in zip(ShortcutDefinition.preferenceKeys, ["ctrl-alt-l", "ctrl-alt-t", "ctrl-alt-s"]) { candidate[key] = value }
        _ = try preferences.apply(candidate)
        syncActionMenus()
        try verify(["ctrl-alt-l", "ctrl-alt-t", "ctrl-alt-s"])
        let reloaded = NativePreferences(defaults: defaults, testing: true, shortcuts: GlobalShortcuts(), testPersistenceURL: store.url.deletingLastPathComponent().appendingPathComponent("preferences.json"))
        try check(reloaded.value["settingsShortcut"] as? String == "ctrl-alt-s", "Third shortcut persists in the isolated native preferences")
        candidate["settingsShortcut"] = "invalid"
        do { _ = try preferences.apply(candidate); try check(false, "Invalid shortcut must fail") } catch PreferenceError.invalidShortcut { }
        syncActionMenus()
        try verify(["ctrl-alt-l", "ctrl-alt-t", "ctrl-alt-s"])
        for key in ShortcutDefinition.preferenceKeys { candidate[key] = "none" }
        _ = try preferences.apply(candidate)
        syncActionMenus()
        try verify(["none", "none", "none"])
        try check(!statusItem.menu!.items.contains { $0.keyEquivalent == "1" }, "Status menu does not advertise the unregistered Command-1 shortcut")
        try check(appActionMenu.items.contains { $0.action == #selector(showSettings) && $0.isHidden && $0.allowsKeyEquivalentWhenHidden && $0.keyEquivalent == "," && $0.keyEquivalentModifierMask == .command }, "Command-comma remains an application-only alias")
        try check(appActionMenu.items.contains { $0.action == #selector(quit) && $0.keyEquivalent == "q" && $0.keyEquivalentModifierMask == .command }, "Quit retains the application-only Command-Q shortcut")
    }

    /// Refund UI, ACK rollback and reload checks use only synthetic, isolated records.
    private func runRecordRefundTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Refund checks require an isolated store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String) async throws {
            guard let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: directory.appendingPathComponent("留白-\(version)\(suffix).png"), options: .atomic)
        }
        do {
            try check(try await jsAsync("""
                const now = Date.now(), fixture = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));
                delete fixture.writer;
                const timer = new AttentionTimerCore.Timer(undefined, now).serialize(), cycle = now - 6 * 3600000;
                timer.settings.budgetMinutes = 60; timer.activeSettings.budgetMinutes = 60;
                timer.cycleStartMs = cycle; timer.cycleEndMs = cycle + 86400000;
                timer.task = '读几页书'; timer.focusUsedSeconds = 3600; timer.manualFocusUsedSeconds = 1800;
                timer.focusLocked = true; timer.running = false;
                fixture.timer = timer;
                fixture.selectedState = 'red'; fixture.stateMinutes = {green:240,orange:180,yellow:120,red:60};
                const row = (id, task, source, start, end, cycleStartMs) => ({id, task, source, phase:'focus', cycleStartMs,
                    startMs:start, endMs:end, focusSeconds:(end-start)/1000, recoverySeconds:0});
                fixture.journal = {version:1, recent:[{text:'误开的计时',at:now}], entries:[
                    row('refund-mac', '误开的计时', 'mac', cycle, cycle+1800000, cycle),
                    row('refund-manual', '读几页书', 'manual', cycle+1800000, cycle+3600000, cycle),
                    row('refund-past', '昨天的阅读', 'mac', cycle-86400000, cycle-84600000, cycle-86400000)
                ]};
                fixture.focusForecast = {version:1,entries:[{id:'refund-day',state:'red',outcome:'enough',
                    cycleStartMs:cycle,cycleEndMs:cycle+86400000,atMs:now,focusSeconds:3600}]};
                fixture.workRest = new AttentionWorkRest.Tracker(undefined, now).serialize();
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                window.__refundFields = () => { const s = window.openai.widgetState.privateContent; return JSON.stringify([s.timer,s.journal,s.focusForecast,s.workRest]); };
                window.__refundBefore = window.__refundFields();
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click();
                document.querySelector('.record-delete-button[data-record-id="refund-mac"]').click();
                return !document.querySelector('.record-delete-overlay').hidden
                    && window.openai.widgetState.privateContent.timer.focusLocked;
                """) as? Bool == true, "Locked refund fixture opens an actual record deletion confirmation")
            await wait(250)
            try await capture("")
            try check(try await js("""
                window.__refundNormalSave = window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState = state => new Promise((resolve,reject) => { window.__refundReject = reject; });
                document.querySelector('.record-delete-confirm').click();
                document.querySelector('.record-delete-confirm').click();
                document.querySelector('.record-delete-close').click();
                window.__refundFields() === window.__refundBefore && !document.querySelector('.record-delete-overlay').hidden
                  && document.querySelector('.record-delete-confirm').disabled && document.querySelector('.record-delete-close').disabled;
                """) as? Bool == true, "Pending refund keeps confirmed accounting intact and blocks duplicate submit and close")
            _ = try await js("window.openai.setWidgetState = window.__refundNormalSave; window.__refundReject(new Error('isolated refund save failure'));")
            await wait(200)
            try check(try await jsAsync("await window.attentionNative.whenStateSaved(); return window.__refundFields() === window.__refundBefore && !document.querySelector('.record-delete-error').hidden && !document.querySelector('.record-delete-confirm').disabled;") as? Bool == true, "Rejected refund preserves records, usage, lock, sample and rest, and permits retry")
            let rejectedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let rejectedPrivate = rejectedDisk["privateContent"] as! [String: Any]
            try check((rejectedPrivate["timer"] as? [String: Any])?["focusUsedSeconds"] as? Double == 3600
                      && ((rejectedPrivate["journal"] as? [String: Any])?["entries"] as? [[String: Any]])?.count == 3,
                      "Rejected refund preserves the native disk accounting and records")
            try check(try await jsAsync("""
                window.__refundRestBefore = JSON.stringify(window.openai.widgetState.privateContent.workRest);
                document.querySelector('.record-delete-confirm').click(); document.querySelector('.record-delete-confirm').click();
                await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent;
                return document.querySelector('.record-delete-overlay').hidden && s.timer.focusUsedSeconds === 1800
                    && s.timer.manualFocusUsedSeconds === 1800 && s.timer.activeSettings.budgetMinutes === 60
                    && s.timer.settings.budgetMinutes === 60 && !s.timer.focusLocked && !s.timer.running
                    && !s.journal.entries.some(row => row.id === 'refund-mac')
                    && !s.journal.recent.some(row => row.text === '误开的计时')
                    && s.focusForecast.entries.length === 0 && JSON.stringify(s.workRest) === window.__refundRestBefore
                    && new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer, Date.now()).view().remainingSeconds === 1800;
                """) as? Bool == true, "Retry refunds exactly thirty Mac minutes once, unlocks without starting and invalidates the daily sample")
            let refundedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let refundedPrivate = refundedDisk["privateContent"] as! [String: Any]
            let refundedTimer = refundedPrivate["timer"] as! [String: Any]
            try check(refundedTimer["focusUsedSeconds"] as? Double == 1800 && refundedTimer["focusLocked"] as? Bool == false
                      && ((refundedPrivate["journal"] as? [String: Any])?["entries"] as? [[String: Any]])?.count == 2,
                      "Native disk commits the refunded timer and removed journal entry together")
            await wait(250)
            try await capture("-返还后")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("(() => { const s = window.openai.widgetState.privateContent; return s.timer.focusUsedSeconds === 1800 && s.timer.manualFocusUsedSeconds === 1800 && !s.timer.focusLocked && !s.timer.running && !s.journal.entries.some(row => row.id === 'refund-mac') && s.focusForecast.entries.length === 0 && document.querySelector('.dial-time').textContent === '0:30' && !document.querySelector('.timer-switch').disabled; })()") as? Bool == true, "Refund and unlocked thirty-minute balance survive WebKit reload without auto start")
            try check(lastStatus["focusLocked"] as? Bool == false && lastStatus["remainingSeconds"] as? Double == 1800 && toggleItem.isEnabled,
                      "Native menu and status receive the refunded available balance")
            try check(try await jsAsync("""
                const stable = value => JSON.stringify(value, (key,item) => item && typeof item === 'object' && !Array.isArray(item)
                    ? Object.fromEntries(Object.entries(item).sort(([a],[b]) => a.localeCompare(b))) : item);
                const before = stable(window.openai.widgetState.privateContent.timer);
                document.querySelector('.activity-launcher').click();
                document.querySelector('#analysis-range').value = 'month'; document.querySelector('#analysis-range').dispatchEvent(new Event('change',{bubbles:true}));
                document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click();
                document.querySelector('.record-delete-button[data-record-id="refund-past"]').click(); document.querySelector('.record-delete-confirm').click();
                await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent;
                return stable(s.timer) === before && !s.journal.entries.some(row => row.id === 'refund-past');
                """) as? Bool == true, "Deleting a previous-cycle record never adds time to the current cycle")
            try check(try await jsAsync("""
                document.querySelector('.record-delete-button[data-record-id="refund-manual"]').click(); document.querySelector('.record-delete-confirm').click();
                await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent;
                return s.timer.focusUsedSeconds === 0 && s.timer.manualFocusUsedSeconds === 0 && !s.timer.focusLocked && !s.timer.running
                    && s.timer.activeSettings.budgetMinutes === 60 && s.journal.entries.length === 0
                    && new AttentionTimerCore.Timer(window.openai.widgetState.privateContent.timer, Date.now()).view().remainingSeconds === 3600;
                """) as? Bool == true, "Deleting the manual remainder restores the entire original hour and clears its source ledger")
            _ = try await js("document.querySelector('.analysis-close').click(); window.attentionNative.command('toggle');")
            await wait(250)
            try check(try await jsAsync("""
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent, id = s.journal.entries[0]?.id;
                if (!s.timer.running || !id) return false;
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click();
                document.querySelector(`.record-delete-button[data-record-id="${id}"]`).click();
                return !document.querySelector('.record-delete-running').hidden;
                """) as? Bool == true, "Deleting an active recording explains that its timer will pause")
            try check(try await jsAsync("""
                document.querySelector('.record-delete-confirm').click(); await window.attentionNative.whenStateSaved();
                await window.attentionNative.whenStateSaved(); window.attentionNative.command('tick');
                const s = window.openai.widgetState.privateContent;
                return !s.timer.running && s.timer.focusUsedSeconds < 0.000001 && s.journal.entries.length === 0;
                """) as? Bool == true, "Deleting the active record pauses it and refunds the full measured fragment without recreating it")
            _ = try await jsAsync("""
                document.querySelector('.analysis-close').click();
                const now = Date.now(), fixture = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));
                delete fixture.writer;
                fixture.timer.task = '正在阅读'; fixture.timer.focusUsedSeconds = 60;
                const cycle = fixture.timer.cycleStartMs;
                fixture.journal = {version:1,recent:[],entries:[{id:'refund-concurrent',task:'早些时候误开',source:'mac',phase:'focus',
                    cycleStartMs:cycle,startMs:cycle,endMs:cycle+60000,focusSeconds:60,recoverySeconds:0}]};
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                window.attentionNative.command('toggle');
                """)
            await wait(250)
            _ = try await jsAsync("""
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click();
                document.querySelector('.record-delete-button[data-record-id="refund-concurrent"]').click();
                window.__refundNormalSave = window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState = state => new Promise((resolve,reject) => {
                    window.__refundRelease = () => window.__refundNormalSave(state).then(resolve,reject);
                });
                document.querySelector('.record-delete-confirm').click();
                """)
            await wait(1100)
            try check(try await jsAsync("""
                window.attentionNative.command('tick');
                const stayedRunning = document.querySelector('.timer-switch').getAttribute('aria-checked') === 'true';
                window.openai.setWidgetState = window.__refundNormalSave; window.__refundRelease();
                await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved();
                document.querySelector('.settings-button').click(); document.querySelector('.cancel-button').click();
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent;
                const recorded = s.journal.entries.reduce((sum,row) => sum + row.focusSeconds,0);
                return stayedRunning && !s.journal.entries.some(row => row.id === 'refund-concurrent')
                    && s.timer.focusUsedSeconds >= 1.1 && s.timer.focusUsedSeconds < 8
                    && Math.abs(s.timer.focusUsedSeconds - recorded) < 0.000001;
                """) as? Bool == true, "Refund ACK preserves all seconds from another recording that continues during the save")
        } catch {
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.dial-time').textContent === '4:00' && !window.openai.widgetState.privateContent.timer.running") as? Bool == true,
                  "Refund integration tests restore the original paused preview fixture")
    }

    /// Real WebKit/AppKit deadlines, with synthetic data in the isolated test store.
    private func runRestToastTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Rest toast checks require an isolated store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String) async throws {
            guard let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: directory.appendingPathComponent("留白-\(version)\(suffix).png"), options: .atomic)
        }
        try check(try await jsAsync("""
            const now = Date.now(), fixture = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));
            delete fixture.writer;
            fixture.timer = new AttentionTimerCore.Timer(undefined, now).serialize();
            fixture.timer.task = '读几页书'; fixture.timer.focusUsedSeconds = 3600;
            const journal = new AttentionTaskJournal.Journal(undefined, now); journal.remember('读几页书', now);
            journal.credit({task:'读几页书',phase:'focus',cycleStartMs:fixture.timer.cycleStartMs,startMs:now-7200000,endMs:now-3600000,seconds:3600}); journal.stop();
            fixture.journal = journal.serialize();
            const rest = new AttentionWorkRest.Tracker(undefined, now); rest.tick(now, 3000); fixture.workRest = rest.serialize();
            window.__toastStartedAt = performance.now();
            window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
            window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
            window.__toastFields = () => { const s = window.openai.widgetState.privateContent; return JSON.stringify([s.timer,s.journal,s.workRest,s.ratings]); };
            window.__toastBaseline = window.__toastFields();
            const banner = document.querySelector('.rest-banner');
            return !banner.hidden && banner.innerText.trim() === '注意休息了'
              && [...banner.querySelectorAll('button,details')].every(e => e.getClientRects().length === 0)
              && banner.getBoundingClientRect().height <= 64;
            """) as? Bool == true, "Due reminder is a compact single sentence with no visible controls or explanation")
        await wait(250)
        try await capture("-休息提醒")
        try check(try await jsAsync("""
            window.attentionNative.command('tick');
            await new Promise(resolve => setTimeout(resolve, Math.max(0, 4500 - (performance.now() - window.__toastStartedAt))));
            const banner = document.querySelector('.rest-banner');
            return !banner.hidden && !banner.classList.contains('is-fading') && banner.innerText.trim() === '注意休息了';
            """) as? Bool == true, "The due reminder remains visible before its five-second deadline")
        try check(try await jsAsync("""
            window.attentionNative.command('tick');
            await new Promise(resolve => setTimeout(resolve, Math.max(0, 5650 - (performance.now() - window.__toastStartedAt))));
            window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
            return document.querySelector('.rest-banner').hidden && window.__toastFields() === window.__toastBaseline;
            """) as? Bool == true, "Five-second timeout and fade hide the reminder without changing timer, history, rest or ratings")
        await wait(250)
        try await capture("-自动收起")
        try check(try await js("window.attentionNative.command('tick'); document.querySelector('.rest-banner').hidden") as? Bool == true, "Later render ticks do not reopen an expired reminder")
        try check(try await js("""
            document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
            const entry = document.querySelector('.insight-rest-start'), label = entry.textContent;
            entry.click();
            const banner = document.querySelector('.rest-banner');
            label === '查看提醒' && !banner.hidden && document.querySelector('.analysis-panel').hidden
              && document.querySelector('.rest-start').getClientRects().length > 0
              && document.querySelector('.rest-snooze').getClientRects().length > 0
              && window.__toastFields() === window.__toastBaseline;
            """) as? Bool == true, "Explicit review restores rest and snooze actions without changing any saved state")
        await wait(5600)
        try check(try await js("!document.querySelector('.rest-banner').hidden") as? Bool == true, "Explicit review remains open until the user acts")
        try check(try await jsAsync("""
            document.querySelector('.rest-snooze').click(); await window.attentionNative.whenStateSaved();
            const state = window.openai.widgetState.privateContent;
            return document.querySelector('.rest-banner').hidden && !state.workRest.resting
              && state.workRest.nextReminderSeconds === 3600 && !state.timer.running;
            """) as? Bool == true, "Explicit snooze still postpones the next reminder without starting rest or work")

        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let beforeNotice = try Data(contentsOf: store.url)
        showRestNotice()
        let shownAt = ProcessInfo.processInfo.systemUptime
        await wait(300)
        guard let popover = noticePopover, let content = popover.contentViewController?.view else {
            throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Native rest toast unavailable"])
        }
        let labels = content.subviews.compactMap { $0 as? NSTextField }
        try check(popover.isShown && labels.count == 1 && labels.first?.stringValue == "注意休息了"
                  && !content.subviews.contains(where: { $0 is NSButton }) && content.bounds.height <= 50,
                  "Native rest notice also contains only the one sentence and no action buttons")
        let remaining = max(0, 4.5 - (ProcessInfo.processInfo.systemUptime - shownAt))
        await wait(UInt64(remaining * 1000))
        try check(popover.isShown && (content.window?.alphaValue ?? 0) == 1, "Native rest toast remains fully visible before five seconds")
        await wait(1200)
        try check(!popover.isShown, "Native rest toast automatically fades and closes after five seconds")
        try check(try Data(contentsOf: store.url) == beforeNotice, "Native automatic dismissal never changes durable timer or rest data")

        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.rest-banner').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true, "Toast test restores the original paused fixture")
    }

    /// Controlled clocks exercise the real WebKit controls and native persistence.
    /// The fixture is synthetic and the original isolated snapshot is restored.
    private func runShortCancellationTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Short cancellation checks require an isolated store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        do {
            _ = try await js("""
                window.__cancelRealNow = Date.now;
                window.__cancelPerfDescriptor = Object.getOwnPropertyDescriptor(performance, 'now');
                window.__cancelBase = structuredClone(window.openai.widgetState.privateContent);
                window.__cancelClock = {wall:Date.now(), mono:10000};
                Date.now = () => window.__cancelClock.wall;
                Object.defineProperty(performance, 'now', {configurable:true, value:() => window.__cancelClock.mono});
                window.__cancelFixture = (continuous = 120) => {
                    const clock = window.__cancelClock;
                    clock.wall = window.__cancelRealNow() - 120000; clock.mono = 10000;
                    const now = clock.wall, cycle = now - 3600000;
                    const fixture = structuredClone(window.__cancelBase); delete fixture.writer;
                    fixture.timer = new AttentionTimerCore.Timer(undefined, now).serialize();
                    Object.assign(fixture.timer, {task:'短时误触',cycleStartMs:cycle,cycleEndMs:cycle+86400000,
                        focusUsedSeconds:120,manualFocusUsedSeconds:100});
                    const row = (id,source,seconds,start) => ({id,source,task:'已有记录',phase:'focus',cycleStartMs:cycle,
                        startMs:start,endMs:start+seconds*1000,focusSeconds:seconds,recoverySeconds:0});
                    fixture.journal = {version:1,recent:[{text:'保留的任务',at:now-500000}],entries:[
                        row('cancel-old-mac','mac',20,now-500000),row('cancel-old-manual','manual',100,now-400000)]};
                    fixture.workRest = {...new AttentionWorkRest.Tracker(undefined,now).serialize(),continuousSeconds:continuous};
                    fixture.focusForecast = {version:1,entries:[]};
                    fixture.ratings = {version:1,ratings:[]};
                    const daily = new AttentionDailyCheckIn.History(undefined,now); daily.record({skip:true},now);
                    fixture.dailyCheckIn = daily.serialize(now);
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');
                };
                window.__cancelAdvance = ms => {
                    window.__cancelClock.wall += ms; window.__cancelClock.mono += ms;
                    window.attentionNative.command('tick');
                };
                window.__cancelIntact = (used = 120, continuous = 120, count = 2) => {
                    const s = window.openai.widgetState.privateContent;
                    return !s.timer.running && Math.abs(s.timer.focusUsedSeconds-used)<1e-6
                        && s.timer.manualFocusUsedSeconds===100 && s.timer.activeSettings.budgetMinutes===240
                        && s.journal.entries.length===count && s.journal.entries.some(row=>row.id==='cancel-old-mac')
                        && s.journal.entries.some(row=>row.id==='cancel-old-manual')
                        && s.journal.recent.some(row=>row.text==='保留的任务') && s.timer.task==='短时误触'
                        && Math.abs(s.workRest.continuousSeconds-continuous)<1e-6;
                };
                true;
                """)
            for (milliseconds, command) in [(0, "document.querySelector('.timer-switch').click()"),
                                             (29999, "document.querySelector('.timer-switch').click()"),
                                             (30000, "window.attentionNative.command('pause')")] {
                try check(try await jsAsync("""
                    window.__cancelFixture(); await window.attentionNative.whenStateSaved();
                    document.querySelector('.timer-switch').click(); window.__cancelAdvance(\(milliseconds));
                    \(command); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                    return window.__cancelIntact();
                    """) as? Bool == true, "Explicit cancellation at \(milliseconds) milliseconds restores usage, records and rest while retaining prior and manual data")
            }
            let canceledDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let canceledPrivate = canceledDisk["privateContent"] as! [String: Any]
            try check((canceledPrivate["timer"] as? [String: Any])?["focusUsedSeconds"] as? Double == 120
                      && ((canceledPrivate["journal"] as? [String: Any])?["entries"] as? [[String: Any]])?.count == 2
                      && (canceledPrivate["workRest"] as? [String: Any])?["continuousSeconds"] as? Double == 120,
                      "Short cancellation commits corrected ledger, journal and rest together on native disk")
            try check(try await jsAsync("""
                window.__cancelFixture(); await window.attentionNative.whenStateSaved();
                window.attentionNative.command('toggle'); window.__cancelAdvance(30001);
                window.attentionNative.command('toggle'); window.attentionNative.command('snapshot');
                await window.attentionNative.whenStateSaved(); return window.__cancelIntact(150.001,150.001,3);
                """) as? Bool == true, "A run one millisecond longer than thirty seconds is fully retained")
            try check(try await jsAsync("""
                window.__cancelFixture(); await window.attentionNative.whenStateSaved();
                window.attentionNative.command('toggle'); window.__cancelAdvance(10000);
                window.attentionNative.command('sleep',{timestamp:Date.now(),id:1001}); window.__cancelAdvance(60000);
                window.attentionNative.command('wake',{timestamp:Date.now(),id:1001}); window.__cancelAdvance(10000);
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const split = window.openai.widgetState.privateContent.journal.entries.length === 4;
                window.attentionNative.command('pause'); window.attentionNative.command('snapshot');
                await window.attentionNative.whenStateSaved(); return split && window.__cancelIntact();
                """) as? Bool == true, "Cancellation removes both short-run fragments around sleep and never counts the sleeping minute")
            try check(try await jsAsync("""
                window.__cancelFixture(); await window.attentionNative.whenStateSaved();
                window.attentionNative.command('toggle'); window.__cancelAdvance(5000);
                document.querySelector('.widget-suspend').click(); window.__cancelAdvance(5000);
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const s = window.openai.widgetState.privateContent;
                return s.timer.running && s.timer.focusUsedSeconds===130 && s.journal.entries.length===3;
                """) as? Bool == true, "Hiding a short run keeps it active and counted until an explicit cancellation")
            showWidget()
            try check(try await jsAsync("""
                document.querySelector('.widget-close').click(); window.attentionNative.command('snapshot');
                await window.attentionNative.whenStateSaved(); return window.__cancelIntact();
                """) as? Bool == true, "Default red close cancels the short run and restores all three ledgers")
            showWidget()
            try check(try await jsAsync("""
                window.__cancelFixture(); await window.attentionNative.whenStateSaved();
                window.attentionNative.command('toggle'); window.__cancelAdvance(10000);
                window.attentionNative.command('sleep',{timestamp:Date.now(),id:1002}); window.__cancelAdvance(1000);
                window.attentionNative.command('wake',{timestamp:Date.now(),id:1002}); window.__cancelAdvance(10000);
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const first = window.openai.widgetState.privateContent.journal.entries.find(row=>row.task==='短时误触');
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click();
                document.querySelector(`.record-delete-button[data-record-id="${first.id}"]`).click();
                document.querySelector('.record-delete-confirm').click(); await window.attentionNative.whenStateSaved();
                await window.attentionNative.whenStateSaved();
                window.attentionNative.command('pause'); window.attentionNative.command('snapshot');
                await window.attentionNative.whenStateSaved();
                const intact = window.__cancelIntact(130,140,3);
                document.querySelector('.analysis-close').click(); return intact;
                """) as? Bool == true, "Deleting a pre-sleep fragment ends its run so later cancellation cannot refund the remaining fragment twice")
            for (succeeds, action) in [(false, "snooze"), (true, "snooze")] {
                try check(try await jsAsync("""
                    window.__cancelFixture(3000); await window.attentionNative.whenStateSaved();
                    window.attentionNative.command('toggle'); window.__cancelAdvance(10000);
                    window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                    window.__cancelNormalSave = window.openai.setWidgetState.bind(window.openai);
                    window.openai.setWidgetState = state => new Promise((resolve,reject) => {
                        window.__cancelRelease = () => window.__cancelNormalSave(state).then(resolve,reject);
                        window.__cancelReject = () => reject(new Error('isolated short cancellation save failure'));
                    });
                    window.attentionNative.command('snooze');
                    window.attentionNative.command('toggle');
                    const stopped = document.querySelector('.timer-switch').getAttribute('aria-checked')==='false';
                    window.openai.setWidgetState = window.__cancelNormalSave;
                    \(succeeds ? "window.__cancelRelease()" : "window.__cancelReject()");
                    await new Promise(resolve=>setTimeout(resolve,0));
                    await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved();
                    window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                    const intact = stopped && window.__cancelIntact(120,3000,2);
                    if (!document.querySelector('.analysis-panel').hidden) document.querySelector('.analysis-close').click();
                    return intact;
                    """) as? Bool == true, "Short cancellation survives \(action) acknowledgment \(succeeds ? "success" : "failure") without resurrecting usage, records or rest")
            }
            _ = try await jsAsync("window.__cancelFixture(); await window.attentionNative.whenStateSaved(); window.attentionNative.command('toggle'); window.__cancelAdvance(20000); window.attentionNative.command('toggle'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            if let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) {
                let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
                let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
                let image = try await webView.takeSnapshot(configuration: nil)
                if let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]) {
                    try png.write(to: directory.appendingPathComponent("留白-\(version)-误触取消.png"), options: .atomic)
                }
            }
            _ = try await js("Date.now=window.__cancelRealNow; if(window.__cancelPerfDescriptor) Object.defineProperty(performance,'now',window.__cancelPerfDescriptor); else delete performance.now; true;")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("(() => { const s=window.openai.widgetState.privateContent; return !s.timer.running && s.timer.focusUsedSeconds===120 && s.journal.entries.length===2 && s.workRest.continuousSeconds===120; })()") as? Bool == true,
                      "Short cancellation survives a real WebKit reload without restoring the discarded run")
        } catch {
            _ = try? await js("if (window.__cancelNormalSave) window.openai.setWidgetState=window.__cancelNormalSave; if(window.__cancelRealNow) Date.now=window.__cancelRealNow; if(window.__cancelPerfDescriptor) Object.defineProperty(performance,'now',window.__cancelPerfDescriptor); else delete performance.now; true;")
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.dial-time').textContent==='4:00' && !window.openai.widgetState.privateContent.timer.running") as? Bool == true,
                  "Short cancellation integration restores the original paused preview fixture")
    }

    /// Energy reports exercise the production UI with synthetic check-ins only.
    private func runEnergyReportTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Energy reports require an isolated native store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String) async throws {
            guard let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            _ = try await js("document.activeElement?.blur(); document.querySelector('#heading-energy').scrollIntoView({block:'start'});")
            await wait(180)
            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: directory.appendingPathComponent("留白-\(version)\(suffix).png"), options: .atomic)
        }
        do {
            _ = try await js("""
                window.__energyBase = structuredClone(window.openai.widgetState.privateContent);
                window.__energySeed = (mode = 'full', theme = 'light', skin = 'classic') => {
                    const now = Date.now(), fixture = structuredClone(window.__energyBase); delete fixture.writer;
                    fixture.timer = new AttentionTimerCore.Timer(undefined, now).serialize();
                    fixture.timer.task = '看见长一点的节奏'; fixture.timer.focusUsedSeconds = 1200;
                    fixture.journal = {version:1,recent:[],entries:[]};
                    fixture.ratings = {version:1,ratings:[]}; fixture.focusForecast = {version:1,entries:[]};
                    fixture.workRest = new AttentionWorkRest.Tracker(undefined, now).serialize();
                    fixture.appearance = {...AttentionTimerAppearance.defaults(),theme,skin};
                    const history = new AttentionDailyCheckIn.History(undefined, now);
                    if (mode === 'full') for (let i = 75; i >= 1; i--) {
                        const date = new Date(now); date.setDate(date.getDate() - i); date.setHours(9,0,0,0);
                        history.record({sleepHours:i % 13 === 0 ? 5 : 7.5, feeling:i % 13 === 0 ? 'exhausted' : i % 7 === 0 ? 'energized' : 'good'},date.getTime());
                    }
                    if (mode === 'sparse') history.record({sleepHours:0,feeling:'exhausted'},now);
                    else history.record({skip:true},now);
                    fixture.dailyCheckIn = history.serialize(now);
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');
                    if (document.querySelector('.analysis-panel').hidden) document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-energy').scrollIntoView({block:'start'});
                    document.querySelector('.energy-current').click();
                };
                window.__energyFields = () => {
                    const s = window.openai.widgetState.privateContent;
                    const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,ordered(value[key])])) : value;
                    return JSON.stringify(ordered([s.timer,s.journal,s.dailyCheckIn,s.ratings,s.focusForecast,s.workRest,s.stateMinutes,s.selectedState]));
                };
                window.__energySeed(); true;
                """)
            await wait(300)
            try check(try await jsAsync("""
                await window.attentionNative.whenStateSaved(); window.__energyBefore = window.__energyFields();
                document.querySelector('.energy-prev').click();
                return !document.querySelector('#analysis-energy-view').hidden
                    && document.querySelectorAll('.energy-table tbody tr').length >= 28
                    && document.querySelector('.energy-summary').textContent === '还不错'
                    && [...document.querySelectorAll('.energy-count')].reduce((n,el)=>n+Number(el.textContent),0) === document.querySelectorAll('.energy-table tbody tr').length
                    && document.querySelectorAll('.energy-column').length === 4 && !document.querySelector('.energy-period, .week-strip')
                    && document.querySelector('.energy-context').textContent.includes('咖啡')
                    && !document.querySelector('.energy-next').disabled;
                """) as? Bool == true, "Monthly energy chart counts one state per recorded date in four columns")
            try check(try await js("""
                (() => {
                document.querySelector('.energy-current').click();
                document.querySelector('.energy-prev').click();
                const rows = document.querySelectorAll('.energy-table tbody tr');
                return rows.length >= 28 && rows.length <= 31 && document.querySelector('.energy-table th').textContent === '日期'
                    && document.querySelector('.energy-summary').textContent === '还不错'
                    && window.__energyFields() === window.__energyBefore;
                })()
                """) as? Bool == true, "Monthly report shows daily details while navigation preserves all saved business data")
            try await capture("-月精力")
            try check(try await js("""
                (() => {
                document.querySelector('.energy-current').click();
                const current = document.querySelector('.energy-period-label').textContent;
                document.querySelector('.energy-next').click();
                const latest = document.querySelector('.energy-next').disabled && document.querySelector('.energy-current').disabled
                    && document.querySelector('.energy-period-label').textContent === current;
                for (let i=0;i<12;i++) document.querySelector('.energy-prev').click();
                return latest && document.querySelector('.energy-prev').disabled
                    && document.querySelector('.energy-context').textContent.includes('180天')
                    && window.__energyFields() === window.__energyBefore;
                })()
                """) as? Bool == true, "Energy navigation stops at today and the retention boundary without changing records")
            try check(try await jsAsync("""
                window.__energySeed('empty'); await window.attentionNative.whenStateSaved();
                return document.querySelector('.energy-summary').textContent === '等你留下感受'
                    && document.querySelector('.energy-coverage').textContent.includes('已记录 0 /')
                    && [...document.querySelectorAll('.energy-count')].every(el=>el.textContent==='0')
                    && document.querySelector('.energy-table tbody').textContent.includes('已跳过')
                    && !document.querySelector('.analysis-sections').hidden;
                """) as? Bool == true, "Empty energy history remains visible and skipped days never become low-energy scores")
            try await capture("-精力空状态")
            try check(try await jsAsync("""
                window.__energySeed('sparse'); await window.attentionNative.whenStateSaved();
                const sparseMonth = document.querySelector('.energy-summary').textContent === '还在积累记录'
                    && document.querySelector('.energy-context').textContent.includes('至少记录 7 天')
                    && document.querySelector('.energy-table tbody').textContent.includes('0 小时');
                document.querySelector('.energy-current').click();
                return sparseMonth && [...document.querySelectorAll('.energy-count')].map(el=>Number(el.textContent)).join(',') === '0,0,0,1'
                    && document.querySelector('.energy-context').textContent.includes('至少记录 7 天');
                """) as? Bool == true, "Sparse months keep all four counts and preserve a genuine zero-hour sleep entry")
            _ = try await jsAsync("window.__energySeed(); await window.attentionNative.whenStateSaved();")
            let seededDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let seededDaily = (seededDisk["privateContent"] as? [String: Any])?["dailyCheckIn"] as? NSDictionary
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("""
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-energy').scrollIntoView({block:'start'});
                document.querySelector('.energy-prev').click();
                window.openai.widgetState.privateContent.dailyCheckIn.entries.length === 76
                    && document.querySelector('.energy-summary').textContent === '还不错'
                    && document.querySelector('.daily-checkin-overlay').hidden;
                """) as? Bool == true, "Native reload retains more than thirty daily check-ins and rebuilds the monthly report")
            let reloadedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            try check(seededDaily?.isEqual((reloadedDisk["privateContent"] as? [String: Any])?["dailyCheckIn"]) == true, "Reload keeps the saved daily history byte-equivalent by value")
            try check(try await jsAsync("""
                const before = structuredClone(window.openai.widgetState.privateContent);
                window.attentionNative.command('toggle');
                document.querySelector('.energy-current').click();
                document.querySelector('.energy-prev').click(); document.querySelector('.energy-next').click();
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const after = window.openai.widgetState.privateContent;
                const ordered = value => Array.isArray(value) ? value.map(ordered) : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key,ordered(value[key])])) : value;
                const same = (a,b) => JSON.stringify(ordered(a)) === JSON.stringify(ordered(b));
                const checks = {running:after.timer.running,
                    budget:after.timer.activeSettings.budgetMinutes === before.timer.activeSettings.budgetMinutes,
                    usage:after.timer.focusUsedSeconds >= before.timer.focusUsedSeconds && after.timer.focusUsedSeconds < before.timer.focusUsedSeconds + 3,
                    daily:same(after.dailyCheckIn,before.dailyCheckIn),states:same(after.stateMinutes,before.stateMinutes),forecast:same(after.focusForecast,before.focusForecast)};
                window.attentionNative.command('pause'); await window.attentionNative.whenStateSaved();
                if(!Object.values(checks).every(Boolean)) throw new Error('Energy running navigation: '+JSON.stringify(checks));
                return true;
                """) as? Bool == true, "Viewing months while timing preserves the running intent, budget and daily evidence")
            for (theme, skin, suffix) in [("dark", "classic", "-精力深色"), ("light", "blue-whale", "-精力蓝鲸"), ("dark", "blue-whale", "-精力蓝鲸深色")] {
                _ = try await jsAsync("""
                    const fixture = structuredClone(window.openai.widgetState.privateContent); delete fixture.writer;
                    fixture.appearance = {...AttentionTimerAppearance.defaults(),theme:'\(theme)',skin:'\(skin)'};
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                    if(document.querySelector('.analysis-panel').hidden) document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-energy').scrollIntoView({block:'start'});
                    document.querySelector('.energy-current').click();
                    document.querySelector('.energy-prev').click();
                    """)
                await wait(250)
                try check(try await js("""
                    (() => { document.querySelector('.energy-details').open=true; const panel=document.querySelector('#analysis-energy-view').getBoundingClientRect();
                    return ['.energy-chart','.energy-prev','.energy-next','.energy-current','.energy-table'].every(selector=>{
                        const r=document.querySelector(selector).getBoundingClientRect(); return r.width>0 && r.left>=panel.left-1 && r.right<=panel.right+1;
                    }) && document.querySelector('.energy-summary').textContent === '还不错'; })()
                    """) as? Bool == true, "Energy report controls fit the native \(theme) \(skin) view")
                try await capture(suffix)
            }
            for width in [506, 380] {
                _ = try await js("document.querySelector('#attention-timer').style.setProperty('width','\(width)px','important'); document.querySelector('.energy-method').open=true;")
                await wait(200)
                try check(try await js("""
                    (() => { const root=document.querySelector('#attention-timer'), panel=document.querySelector('#analysis-energy-view');
                    const charts=[...document.querySelectorAll('.chart-heading')];
                    const wrap=document.querySelector('.energy-table-wrap'), scroll=document.querySelector('.analysis-scroll');
                    scroll.scrollTop=scroll.scrollHeight;
                    return Math.abs(root.getBoundingClientRect().width-\(width))<1
                        && charts.length===5 && charts.every(chart=>chart.clientHeight>0 || (document.querySelector('.time-empty').clientHeight>0 && ['heading-timeline','heading-focus-hours'].includes(chart.id)))
                        && wrap.scrollWidth<=wrap.clientWidth+1 && panel.scrollWidth<=panel.clientWidth+1
                        && scroll.scrollTop>0 && getComputedStyle(scroll).overflowY==='auto'; })()
                    """) as? Bool == true, "Energy table and five stacked charts fit \(width)px and long content remains scrollable")
            }
            _ = try await js("document.querySelector('#attention-timer').style.removeProperty('width'); document.querySelector('.energy-method').open=false;")
        } catch {
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.analysis-panel').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true, "Energy report tests restore the original paused native fixture")
    }

    /// Beverage evidence is exercised only in the isolated native store, never in personal history.
    private func runBeverageTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Beverage checks require an isolated native store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String, groups: Bool = false) async throws {
            guard let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            _ = try await js("document.activeElement?.blur();")
            if groups {
                _ = try await js("""
                    (()=>{const scroll=document.querySelector('.analysis-scroll'),groups=document.querySelector('.energy-beverage-groups');
                    const inset=document.querySelector('#attention-timer').getBoundingClientRect().width<420?0:38;
                    scroll.scrollTop=0; scroll.scrollTop=Math.max(0,groups.getBoundingClientRect().top-scroll.getBoundingClientRect().top-inset);})();
                    """)
            }
            await wait(200)
            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: directory.appendingPathComponent("留白-\(version)\(suffix).png"), options: .atomic)
        }
        do {
            _ = try await jsAsync("""
                const now=Date.now(),fixture=structuredClone(window.openai.widgetState.privateContent); delete fixture.writer;
                fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize(); fixture.timer.task='留一点时间给自己';
                fixture.workRest=new AttentionWorkRest.Tracker(undefined,now).serialize();
                fixture.dailyCheckIn={version:1,entries:[]}; fixture.appearance={...AttentionTimerAppearance.defaults(),theme:'light',skin:'classic'};
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                """)
            await wait(250)
            try check(try await js("""
                !document.querySelector('.daily-checkin-overlay').hidden
                    && document.querySelector('#daily-beverage').hidden && !document.querySelector('.daily-add-items').hidden
                    && document.querySelectorAll('[name=daily-beverage]').length===4
                    && document.querySelectorAll('[name=daily-beverage]:checked').length===0
                    && [...document.querySelectorAll('[name=daily-beverage]')].every(input=>!input.required)
                    && document.querySelector('#daily-beverage').textContent.includes('感受前');
                """) as? Bool == true, "Native beverage choices are optional and never default unknown history to no drink")
            _ = try await js("""
                const sleep=document.querySelector('#daily-sleep'); sleep.value='7.5'; sleep.dispatchEvent(new Event('input',{bubbles:true}));
                document.querySelector('[name=daily-feeling][value=good]').click();
                document.querySelector('.daily-add-items').open=true; document.querySelector('.daily-add-beverage').click(); document.querySelector('[name=daily-beverage][value=coffee]').click();
                """)
            await wait(180)
            try await capture("-饮料问候")
            _ = try await js("""
                window.__beverageNormalSave=window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState=state=>new Promise((resolve,reject)=>{window.__beverageReject=reject;});
                document.querySelector('.daily-checkin-save').click();
                """)
            await wait(150)
            try check(try await js("""
                window.attentionNative.command('toggle');
                document.querySelector('.manual-add-launcher').click();
                !document.querySelector('.daily-checkin-overlay').hidden
                    && [...document.querySelectorAll('[name=daily-beverage]')].every(input=>input.disabled)
                    && document.querySelector('.daily-beverage-clear').disabled
                    && document.querySelector('.daily-checkin-save').disabled
                    && document.querySelector('.manual-entry-overlay').hidden
                    && !window.openai.widgetState.privateContent.timer.running
                    && window.openai.widgetState.privateContent.dailyCheckIn.entries.length===0;
                """) as? Bool == true, "Pending beverage save locks inputs and competing timer or manual-entry actions")
            _ = try await js("window.openai.setWidgetState=window.__beverageNormalSave; window.__beverageReject(new Error('isolated beverage save failure'));")
            await wait(200)
            try check(try await jsAsync("""
                await window.attentionNative.whenStateSaved();
                return !document.querySelector('.daily-checkin-overlay').hidden
                    && !document.querySelector('.daily-checkin-error').hidden
                    && document.querySelector('[name=daily-beverage]:checked').value==='coffee'
                    && document.querySelector('[name=daily-feeling]:checked').value==='good'
                    && document.querySelector('#daily-sleep').value==='7.5'
                    && !document.querySelector('.daily-checkin-save').disabled
                    && window.openai.widgetState.privateContent.dailyCheckIn.entries.length===0;
                """) as? Bool == true, "Rejected beverage save retains the complete draft and previous committed daily evidence for retry")
            try check(try await jsAsync("""
                document.querySelector('.daily-checkin-save').click(); await window.attentionNative.whenStateSaved();
                const s=window.openai.widgetState.privateContent,e=s.dailyCheckIn.entries[0];
                return document.querySelector('.daily-checkin-overlay').hidden && e.beverage==='coffee'
                    && e.feelingAtMs===e.atMs && s.workRest.reminderMinutes===50
                    && s.timer.activeSettings.budgetMinutes===240 && s.timer.focusUsedSeconds===0 && !s.timer.running;
                """) as? Bool == true, "Native coffee save preserves timing, allowance and cadence and records a distinct feeling time")
            let firstDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let firstEntries = ((firstDisk["privateContent"] as? [String: Any])?["dailyCheckIn"] as? [String: Any])?["entries"] as? [[String: Any]]
            let firstFeelingTime = firstEntries?.first?["feelingAtMs"] as? Double
            try check(firstEntries?.first?["beverage"] as? String == "coffee" && firstFeelingTime != nil, "Coffee and feeling time reach the actual isolated native disk")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("document.querySelector('.daily-checkin-overlay').hidden && window.openai.widgetState.privateContent.dailyCheckIn.entries[0].beverage==='coffee'") as? Bool == true,
                      "Coffee survives native reload without reopening the daily question")
            try check(try await jsAsync("""
                document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                document.querySelector('.daily-checkin-edit').click();
                const explained=document.querySelector('.daily-feeling-context').textContent.includes('修正')
                    && !document.querySelector('#daily-beverage').hidden
                    && document.querySelector('#daily-feeling legend').textContent.includes('当时')
                    && document.querySelector('[name=daily-beverage]:checked').value==='coffee';
                document.querySelector('[name=daily-beverage][value=both]').click();
                document.querySelector('.daily-checkin-save').click(); await window.attentionNative.whenStateSaved();
                return explained && window.openai.widgetState.privateContent.dailyCheckIn.entries[0].beverage==='both';
                """) as? Bool == true, "Editing explains the original feeling context and supports both drinks as one choice")
            let editedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let editedEntry = (((editedDisk["privateContent"] as? [String: Any])?["dailyCheckIn"] as? [String: Any])?["entries"] as? [[String: Any]])?.first
            try check(editedEntry?["beverage"] as? String == "both" && editedEntry?["feelingAtMs"] as? Double == firstFeelingTime
                      && (editedEntry?["atMs"] as? Double ?? 0) > (firstFeelingTime ?? 0),
                      "A same-day correction changes save time while keeping the original feeling time on disk")
            try check(try await jsAsync("""
                if(document.querySelector('.analysis-panel').hidden) document.querySelector('.insights-launcher').click();
                document.querySelector('#analysis-actions').scrollIntoView({block:'start'}); document.querySelector('.daily-checkin-edit').click();
                document.querySelector('.daily-beverage-clear').click();
                const cleared=document.querySelectorAll('[name=daily-beverage]:checked').length===0;
                document.querySelector('.daily-checkin-cancel').click(); await window.attentionNative.whenStateSaved();
                const unchanged=window.openai.widgetState.privateContent.dailyCheckIn.entries[0].beverage==='both';
                if(document.querySelector('.analysis-panel').hidden) document.querySelector('.insights-launcher').click();
                document.querySelector('#analysis-actions').scrollIntoView({block:'start'}); document.querySelector('.daily-checkin-edit').click();
                document.querySelector('.daily-beverage-clear').click(); document.querySelector('.daily-checkin-save').click();
                await window.attentionNative.whenStateSaved();
                return cleared && unchanged && window.openai.widgetState.privateContent.dailyCheckIn.entries[0].beverage===null;
                """) as? Bool == true, "Beverage clear and cancel distinguish an unknown answer from a committed no-drink answer")
            try check(try await jsAsync("""
                if(!document.querySelector('.analysis-panel').hidden) document.querySelector('.analysis-close').click();
                const fixture=structuredClone(window.openai.widgetState.privateContent); delete fixture.writer;
                delete fixture.dailyCheckIn.entries[0].beverage; delete fixture.dailyCheckIn.entries[0].feelingAtMs;
                const legacyTime=fixture.dailyCheckIn.entries[0].atMs;
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const entry=window.openai.widgetState.privateContent.dailyCheckIn.entries[0];
                return entry.beverage===null && entry.feelingAtMs===legacyTime && entry.feeling==='good' && entry.sleepHours===7.5;
                """) as? Bool == true, "Legacy daily records preserve their feeling and sleep and migrate drink evidence to unknown")
            for (theme, skin, suffix) in [("dark", "classic", "-饮料问候深色"), ("light", "blue-whale", "-饮料问候蓝鲸"), ("dark", "blue-whale", "-饮料问候蓝鲸深色")] {
                _ = try await jsAsync("""
                    const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                    fixture.dailyCheckIn={version:1,entries:[]};fixture.appearance={...AttentionTimerAppearance.defaults(),theme:'\(theme)',skin:'\(skin)'};
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                    const sleep=document.querySelector('#daily-sleep');sleep.value='7.5';sleep.dispatchEvent(new Event('input',{bubbles:true}));
                    document.querySelector('[name=daily-feeling][value=good]').click();document.querySelector('.daily-add-items').open=true; document.querySelector('.daily-add-beverage').click(); document.querySelector('[name=daily-beverage][value=coffee]').click();
                    """)
                await wait(220)
                try check(try await js("""
                    (()=>{const form=document.querySelector('.daily-checkin-form'),r=form.getBoundingClientRect(),save=document.querySelector('.daily-checkin-save').getBoundingClientRect();
                    return !document.querySelector('.daily-checkin-overlay').hidden && form.scrollWidth<=form.clientWidth+1
                        && save.width>0&&save.bottom<=innerHeight+1
                        &&[...document.querySelectorAll('[name=daily-beverage]')].every(input=>{const b=input.closest('label').getBoundingClientRect();return b.width>=44&&b.left>=r.left&&b.right<=r.right;});})()
                    """) as? Bool == true, "Beverage question and save control fit the native \(theme) \(skin) form")
                try await capture(suffix)
            }
            _ = try await js("document.querySelector('#attention-timer').style.setProperty('width','380px','important');")
            await wait(180)
            try check(try await js("""
                (()=>{const form=document.querySelector('.daily-checkin-form'),r=form.getBoundingClientRect();
                return Math.abs(document.querySelector('#attention-timer').getBoundingClientRect().width-380)<1
                    &&form.scrollWidth<=form.clientWidth+1&&[...document.querySelectorAll('[name=daily-beverage]')].every(input=>{
                        const b=input.closest('label').getBoundingClientRect();return b.width>=44&&b.left>=r.left&&b.right<=r.right;});})()
                """) as? Bool == true, "All four native beverage choices remain within the narrow 380px question form")
            try await capture("-饮料问候窄屏")
            _ = try await js("document.querySelector('#attention-timer').style.removeProperty('width');document.querySelector('#daily-sleep').value='8'; document.querySelector('[name=daily-feeling][value=good]').click(); document.querySelector('.daily-checkin-save').click();")
            _ = try await jsAsync("await window.attentionNative.whenStateSaved();")
            _ = try await js("""
                window.__beverageBase=structuredClone(window.openai.widgetState.privateContent);
                window.__beverageSeed=(theme='light',skin='classic')=>{
                    const now=Date.now(),fixture=structuredClone(window.__beverageBase); delete fixture.writer;
                    fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize(); fixture.timer.task='观察自己的精力节奏';
                    fixture.workRest=new AttentionWorkRest.Tracker(undefined,now).serialize();
                    fixture.appearance={...AttentionTimerAppearance.defaults(),theme,skin};
                    const history=new AttentionDailyCheckIn.History(undefined,now);
                    for(let ago=75;ago>=1;ago--){
                        const date=new Date(now);date.setDate(date.getDate()-ago);date.setHours(9,0,0,0);
                        const weekday=(date.getDay()+6)%7,beverage=['coffee','coffee','coffee','none','redbull','both',null][weekday];
                        history.record({sleepHours:weekday===4?6.5:7.5,feeling:weekday===4?'tired':'good',beverage},date.getTime());
                    }
                    history.record({skip:true},now);fixture.dailyCheckIn=history.serialize(now);
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');
                    if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-energy').scrollIntoView({block:'start'});
                    document.querySelector('.energy-current').click(); document.querySelector('.energy-prev').click();
                };
                window.__beverageOrdered=value=>Array.isArray(value)?value.map(window.__beverageOrdered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,window.__beverageOrdered(value[key])])):value;
                window.__beverageFields=()=>{const s=window.openai.widgetState.privateContent;return JSON.stringify(window.__beverageOrdered([s.timer,s.journal,s.dailyCheckIn,s.ratings,s.workRest,s.stateMinutes,s.selectedState,s.focusForecast]));};
                window.__beverageSeed(); true;
                """)
            await wait(250)
            try check(try await jsAsync("""
                await window.attentionNative.whenStateSaved(); window.__beverageBefore=window.__beverageFields();
                const group=key=>document.querySelector('.energy-beverage-group[data-beverage="'+key+'"]');
                const totalDays = document.querySelectorAll('.energy-table tbody tr').length;
                return document.querySelectorAll('.energy-beverage-group').length===5
                    && group('coffee').querySelector('.energy-beverage-summary').textContent.includes('还不错')
                    && [...document.querySelectorAll('.energy-beverage-count')].reduce((sum,e)=>sum+Number(e.textContent.match(/[0-9]+/)[0]),0)===totalDays
                    && document.querySelectorAll('.energy-day-beverage').length===totalDays
                    && document.querySelector('.energy-table tbody').textContent.includes('两种都喝')
                    && document.querySelector('.energy-table tbody').textContent.includes('未记录');
                """) as? Bool == true, "Monthly drink groups count each date once and daily details retain drink labels")
            try check(try await js("""
                (()=>{document.querySelector('.energy-current').click();
                document.querySelector('.energy-prev').click();
                const group=key=>document.querySelector('.energy-beverage-group[data-beverage="'+key+'"]');
                return group('coffee').querySelector('.energy-beverage-summary').textContent.includes('还不错')
                    && ['none','redbull','both','unknown'].every(key=>!group(key).querySelector('.energy-beverage-summary'))
                    && document.querySelector('.energy-summary').textContent==='还不错'
                    && window.__beverageFields()===window.__beverageBefore;})()
                """) as? Bool == true, "Monthly drink comparisons use their own seven-day threshold while the complete trend and stored evidence stay unchanged")
            try await capture("-饮料月分析", groups: true)
            for (theme, skin, suffix) in [("dark", "classic", "-饮料分析深色"), ("light", "blue-whale", "-饮料分析蓝鲸"), ("dark", "blue-whale", "-饮料分析蓝鲸深色")] {
                _ = try await jsAsync("""
                    window.__beverageSeed('\(theme)','\(skin)'); await window.attentionNative.whenStateSaved();
                    document.querySelector('.energy-current').click();
                    document.querySelector('.energy-prev').click();
                    """)
                await wait(200)
                try check(try await js("""
                    (()=>{document.querySelector('.energy-details').open=true;const panel=document.querySelector('#analysis-energy-view'),r=panel.getBoundingClientRect();
                    return document.querySelectorAll('.energy-beverage-group').length===5 && panel.scrollWidth<=panel.clientWidth+1
                        &&[...document.querySelectorAll('.energy-beverage-group')].every(group=>{const b=group.getBoundingClientRect();return b.width>0&&b.left>=r.left-1&&b.right<=r.right+1;});})()
                    """) as? Bool == true, "Drink groups fit the native \(theme) \(skin) appearance")
                try await capture(suffix, groups: true)
            }
            for width in [506,380] {
                _ = try await js("document.querySelector('#attention-timer').style.setProperty('width','\(width)px','important');")
                await wait(200)
                try check(try await js("""
                    (()=>{const panel=document.querySelector('#analysis-energy-view'),scroll=document.querySelector('.analysis-scroll'),groups=document.querySelector('.energy-beverage-groups');
                    scroll.scrollTop=scroll.scrollHeight;
                    return Math.abs(document.querySelector('#attention-timer').getBoundingClientRect().width-\(width))<1
                        &&panel.scrollWidth<=panel.clientWidth+1&&groups.scrollWidth<=groups.clientWidth+1
                        &&[...groups.querySelectorAll('.energy-beverage-distribution')].every(item=>item.scrollWidth<=item.clientWidth+1)
                        &&scroll.scrollTop>0&&getComputedStyle(scroll).overflowY==='auto';})()
                    """) as? Bool == true, "Drink comparisons fit \(width)px and remain reachable by native scrolling")
                if width == 380 { try await capture("-饮料分析窄屏", groups: true) }
            }
            _ = try await js("document.querySelector('#attention-timer').style.removeProperty('width');")
            let groupedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let groupedDaily = (groupedDisk["privateContent"] as? [String: Any])?["dailyCheckIn"] as? NSDictionary
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("""
                document.querySelector('.activity-launcher').click();document.querySelector('#heading-energy').scrollIntoView({block:'start'});
                document.querySelector('.energy-prev').click();
                const saved = window.openai.widgetState.privateContent.dailyCheckIn.entries;
                const month = new Date(); month.setDate(1); month.setMonth(month.getMonth()-1);
                const prefix = AttentionDailyCheckIn.dayKey(month.getTime()).slice(0,7);
                const records = saved.filter(row=>row.day.startsWith(prefix) && row.status==='completed');
                saved.length===76 && ['coffee','unknown'].every(key=>{
                    const expected=records.filter(row=>(row.beverage || 'unknown')===key).length;
                    const count=document.querySelector('.energy-beverage-group[data-beverage="'+key+'"] .energy-beverage-count');
                    return expected>0 && count && Number(count.textContent.match(/[0-9]+/)[0])===expected;
                });
                """) as? Bool == true, "Native reload rebuilds known and unknown drink comparisons from durable daily history")
            let reloadedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            try check(groupedDaily?.isEqual((reloadedDisk["privateContent"] as? [String: Any])?["dailyCheckIn"]) == true,
                      "Beverage comparison navigation and reload keep all historical feeling and drink evidence equal by value")
        } catch {
            _ = try? await js("document.querySelector('#attention-timer').style.removeProperty('width');")
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.analysis-panel').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true,
                  "Beverage integration restores the original paused native fixture")
    }

    /// Hour-of-day reports exercise synthetic journals and self-ratings only.
    private func runFocusDistributionTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Focus distribution requires an isolated native store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String) async throws {
            guard let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[index + 1]).deletingLastPathComponent()
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            _ = try await js("document.activeElement?.blur(); document.querySelector('#heading-focus-hours').scrollIntoView({block:'start'});")

            let image = try await webView.takeSnapshot(configuration: nil)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else { return }
            try png.write(to: directory.appendingPathComponent("留白-\(version)\(suffix).png"), options: .atomic)
        }
        do {
            _ = try await js("""
                window.__focusBase = structuredClone(window.openai.widgetState.privateContent);
                window.__focusRange = range => { const select=document.querySelector('#analysis-range'); select.value=range; select.dispatchEvent(new Event('change',{bubbles:true})); };
                window.__focusFields = () => {
                    const s=window.openai.widgetState.privateContent;
                    const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
                    return JSON.stringify(ordered([s.timer,s.journal,s.ratings,s.dailyCheckIn,s.focusForecast,s.workRest,s.stateMinutes,s.selectedState]));
                };
                window.__focusSeed = (mode='full',theme='light',skin='classic') => {
                    const now=Date.now(), fixture=structuredClone(window.__focusBase); delete fixture.writer;
                    fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize(); fixture.timer.task='找到自己的专注节奏';
                    fixture.workRest=new AttentionWorkRest.Tracker(undefined,now).serialize();
                    fixture.focusForecast={version:1,entries:[]};
                    fixture.appearance={...AttentionTimerAppearance.defaults(),theme,skin};
                    const history=new AttentionDailyCheckIn.History(undefined,now); history.record({skip:true},now); fixture.dailyCheckIn=history.serialize(now);
                    const at=(ago,hour,minute=0)=>{const date=new Date(now);date.setDate(date.getDate()-ago);date.setHours(hour,minute,0,0);return date.getTime();};
                    const entries=[], ratings=[];
                    const row=(id,ago,source,h1,m1,h2,m2)=>({id,task:'示例阅读',source,phase:'focus',cycleStartMs:at(ago,0),startMs:at(ago,h1,m1),endMs:at(ago,h2,m2),focusSeconds:(at(ago,h2,m2)-at(ago,h1,m1))/1000,recoverySeconds:0});
                    if(mode!=='empty') {
                        for(let day=1;day<=3;day++) {
                            entries.push(row('hours-mac-'+day,day,'mac',9,30,10,30),row('hours-manual-'+day,day,'manual',15,45,16,15));
                            if(mode==='full') for(let i=0;i<2;i++) ratings.push({id:'hours-rating-'+day+'-'+i,state:'smooth',atMs:at(day,10,5+i*10),continuousSeconds:1800});
                        }
                        entries.push(row('hours-older',10,'mac',9,0,10,0));
                        if(mode==='sparse') for(let i=0;i<4;i++) ratings.push({id:'hours-sparse-'+i,state:'smooth',atMs:at(1,10,5+i*10),continuousSeconds:1800});
                    }
                    fixture.journal={version:1,recent:[],entries}; fixture.ratings={version:1,ratings};
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');
                    if(document.querySelector('.analysis-panel').hidden) document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-focus-hours').scrollIntoView({block:'start'}); window.__focusRange('week');
                };
                window.__focusSeed(); true;
                """)
            await wait(250)
            try check(try await jsAsync("""
                await window.attentionNative.whenStateSaved(); window.__focusBefore=window.__focusFields();
                const bars=[...document.querySelectorAll('.focus-hour')], hour=n=>bars.find(button=>Number(button.dataset.hour)===n);
                return !document.querySelector('.analysis-focus-hours-section').hidden && bars.length===24
                    && Math.abs(bars.reduce((sum,button)=>sum+Number(button.dataset.seconds),0)-16200)<.001
                    && Number(hour(9).dataset.macSeconds)===5400 && Number(hour(10).dataset.macSeconds)===5400
                    && Number(hour(15).dataset.manualSeconds)===2700 && Number(hour(16).dataset.manualSeconds)===2700
                    && document.querySelectorAll('.focus-rating-slot').length===0
                    && !document.querySelector('[data-rating]');
                """) as? Bool == true, "Focus hours split cross-hour Mac and manual time without time-slot self-rating cards")
            try await capture("-专注时段")
            _ = try await js("document.querySelector('#heading-focus-hours').scrollIntoView({block:'start'});")
            try check(try await js("""
                (()=>{ window.__focusRange('month');
                const month=[...document.querySelectorAll('.focus-hour')].reduce((sum,button)=>sum+Number(button.dataset.seconds),0);
                window.__focusRange('today');
                const today=[...document.querySelectorAll('.focus-hour')].reduce((sum,button)=>sum+Number(button.dataset.seconds),0);
                window.__focusRange('week');
                return Math.abs(month-19800)<.001 && today===0 && window.__focusFields()===window.__focusBefore; })()
                """) as? Bool == true, "Focus today, seven-day and thirty-day filters use local dates and preserve saved business data")
            try check(try await js("""
                (()=>{ const headings=[...document.querySelectorAll('.chart-heading')];
                const time=headings[0].getBoundingClientRect(), hours=headings[1].getBoundingClientRect();
                const paired=headings.length===5 && time.width>0 && Math.abs(time.width-hours.width)<2
                    && Math.abs(hours.top-time.top)<2 && hours.left>=time.right;
                const bars=[...document.querySelectorAll('.focus-hour')], button=bars.find(item=>item.dataset.hour==='15');
                button.focus(); button.click();
                button.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}));
                const nextHour=document.activeElement?.dataset.hour==='16';
                document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
                return paired&&nextHour&&document.activeElement===button&&bars.every(item=>item.tagName==='BUTTON'&&item.getAttribute('aria-label'))
                    &&document.querySelector('.focus-hours-detail').textContent.includes('15:00')
                    &&document.querySelector('.focus-hours-detail').textContent.includes('补记')
                    &&window.__focusFields()===window.__focusBefore; })()
                """) as? Bool == true, "The two time charts share a row and every hour exposes accessible source details without changing records")
            try check(try await jsAsync("""
                window.__focusSeed('empty'); await window.attentionNative.whenStateSaved();
                return !document.querySelector('.analysis-sections').hidden
                    &&[...document.querySelectorAll('.focus-hour')].every(button=>Number(button.dataset.seconds)===0)
                    &&!document.querySelector('.focus-rating-slot')
                    &&document.querySelector('.focus-hours-summary').textContent.length>0;
                """) as? Bool == true, "Empty focus history renders a readable chart without requesting self-ratings")
            try await capture("-专注空状态")
            try check(try await jsAsync("""
                window.__focusSeed('sparse'); await window.attentionNative.whenStateSaved();
                return !document.querySelector('.focus-rating-slot')
                    &&!document.querySelector('.focus-rating-open')
                    &&window.openai.widgetState.privateContent.ratings.ratings.length===4;
                """) as? Bool == true, "Legacy self-ratings remain stored without restoring retired self-rating UI")
            _ = try await jsAsync("window.__focusSeed(); await window.attentionNative.whenStateSaved();")
            let seededDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let seededPrivate = seededDisk["privateContent"] as! [String: Any]
            let seededJournal = seededPrivate["journal"] as? NSDictionary
            let seededRatings = seededPrivate["ratings"] as? NSDictionary
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("""
                document.querySelector('.activity-launcher').click(); document.querySelector('#heading-focus-hours').scrollIntoView({block:'start'});
                const select=document.querySelector('#analysis-range'); select.value='week'; select.dispatchEvent(new Event('change',{bubbles:true}));
                window.openai.widgetState.privateContent.journal.entries.length===7
                    &&window.openai.widgetState.privateContent.ratings.ratings.length===6
                    &&!document.querySelector('.focus-rating-slot')
                    &&[...document.querySelectorAll('.focus-hour')].reduce((sum,item)=>sum+Number(item.dataset.seconds),0)===16200;
                """) as? Bool == true, "Native WebKit reload rebuilds the focus distribution from durable journal and self-rating records")
            let reloadedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let reloadedPrivate = reloadedDisk["privateContent"] as! [String: Any]
            try check(seededJournal?.isEqual(reloadedPrivate["journal"]) == true && seededRatings?.isEqual(reloadedPrivate["ratings"]) == true,
                      "Focus distribution reload keeps both native journal and self-rating histories equal by value")
            try check(try await jsAsync("""
                const before=structuredClone(window.openai.widgetState.privateContent);
                window.attentionNative.command('toggle');
                const range=document.querySelector('#analysis-range');
                for(const value of ['month','today','week']) {range.value=value;range.dispatchEvent(new Event('change',{bubbles:true}));}
                document.querySelector('.focus-hour[data-hour="10"]').click();
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                const after=window.openai.widgetState.privateContent;
                const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
                const same=(a,b)=>JSON.stringify(ordered(a))===JSON.stringify(ordered(b));
                const checks={running:after.timer.running,budget:after.timer.activeSettings.budgetMinutes===before.timer.activeSettings.budgetMinutes,
                    usage:after.timer.focusUsedSeconds>=before.timer.focusUsedSeconds&&after.timer.focusUsedSeconds<before.timer.focusUsedSeconds+3,
                    ratings:same(after.ratings,before.ratings),daily:same(after.dailyCheckIn,before.dailyCheckIn),states:same(after.stateMinutes,before.stateMinutes),forecast:same(after.focusForecast,before.focusForecast)};
                window.attentionNative.command('pause'); await window.attentionNative.whenStateSaved();
                if(!Object.values(checks).every(Boolean)) throw new Error('Focus running navigation: '+JSON.stringify(checks)); return true;
                """) as? Bool == true, "Viewing focus hours while timing preserves the running intent, allowance and self-reported evidence")
            for (theme, skin, suffix) in [("dark", "classic", "-专注深色"), ("light", "blue-whale", "-专注蓝鲸"), ("dark", "blue-whale", "-专注蓝鲸深色")] {
                _ = try await jsAsync("""
                    const fixture=structuredClone(window.openai.widgetState.privateContent); delete fixture.writer;
                    fixture.appearance={...AttentionTimerAppearance.defaults(),theme:'\(theme)',skin:'\(skin)'};
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                    if(document.querySelector('.analysis-panel').hidden) document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-focus-hours').scrollIntoView({block:'start'});
                    const range=document.querySelector('#analysis-range');range.value='week';range.dispatchEvent(new Event('change',{bubbles:true}));
                    """)
                await wait(180)
                try check(try await js("""
                    (()=>{const panel=document.querySelector('.analysis-focus-hours-section'),r=panel.getBoundingClientRect();
                    return panel.scrollWidth<=panel.clientWidth+1&&[...document.querySelectorAll('.focus-hour')].every(button=>{
                        const b=button.getBoundingClientRect();return b.width>0&&b.left>=r.left-1&&b.right<=r.right+1;
                    })&&!document.querySelector('.focus-rating-slot');})()
                    """) as? Bool == true, "Focus hour chart fits the native \(theme) \(skin) appearance")
                try await capture(suffix)
            }
            for width in [506, 380] {
                _ = try await js("document.querySelector('#attention-timer').style.setProperty('width','\(width)px','important');")
                await wait(180)
                try check(try await js("""
                    (()=>{const panel=document.querySelector('.analysis-focus-hours-section'),scroll=document.querySelector('.analysis-scroll'),charts=[...document.querySelectorAll('.chart-heading')];
                    scroll.scrollTop=scroll.scrollHeight;
                    return Math.abs(document.querySelector('#attention-timer').getBoundingClientRect().width-\(width))<1
                        &&charts.length===5&&charts.every(chart=>chart.clientHeight>0 || (document.querySelector('.time-empty').clientHeight>0 && ['heading-timeline','heading-focus-hours'].includes(chart.id)))
                        &&panel.scrollWidth<=panel.clientWidth+1&&scroll.scrollWidth<=scroll.clientWidth+1
                        &&scroll.scrollTop>0&&getComputedStyle(scroll).overflowY==='auto';})()
                    """) as? Bool == true, "Focus report, five charts and long evidence fit \(width)px with usable vertical scrolling")
                if width == 380 { try await capture("-专注窄屏") }
            }
            _ = try await js("document.querySelector('#attention-timer').style.removeProperty('width');")
        } catch {
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.analysis-panel').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true,
                  "Focus distribution tests restore the original paused native fixture")
    }

    /// Layout checks and release images use a fresh isolated fixture, never personal history.
    private func runAnalysisLayoutTests() async throws {
        try check(testing && store.url.path.contains("liubai-test-"), "Analysis layout requires an isolated native store")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        let baselineAutoresizingMask = webView.autoresizingMask
        var narrowOriginalFrame: NSRect?
        func restoreViewport() {
            webView.autoresizingMask = baselineAutoresizingMask
            if let frame = narrowOriginalFrame {
                webView.removeFromSuperview()
                window.contentView = webView
                webView.frame = frame
                narrowOriginalFrame = nil
            }
        }
        func capture(_ suffix: String) async throws {
            guard let index = arguments.firstIndex(of: "--analysis-layout-screenshots"), arguments.indices.contains(index + 1) else { return }
            let destination = URL(fileURLWithPath: arguments[index + 1])
            let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "test"
            _ = try await js("document.activeElement?.blur(); window.scrollTo(0,0);")
            await wait(100)
            let configuration = WKSnapshotConfiguration()
            if let rect = try await js("(()=>{const r=document.querySelector('#attention-timer').getBoundingClientRect();return {x:r.left,y:0,width:r.width,height:Math.min(innerHeight,r.bottom)};})()") as? [String: Double],
               let x = rect["x"], let y = rect["y"], let width = rect["width"], let height = rect["height"] {
                configuration.rect = NSRect(x: x, y: y, width: width, height: height)
            }
            let image = try await webView.takeSnapshot(configuration: configuration)
            guard let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff),
                  let png = bitmap.representation(using: .png, properties: [:]) else {
                throw NSError(domain: "LiubaiSelfTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "Analysis layout image encoding failed"])
            }
            let output = suffix.isEmpty ? destination : destination.deletingLastPathComponent().appendingPathComponent("留白-\(version)\(suffix).png")
            try png.write(to: output, options: .atomic)
        }
        do {
            _ = try await js("""
                window.__analysisLayoutBase=structuredClone(window.openai.widgetState.privateContent);
                window.__analysisLayoutFields=()=>{
                    const s=window.openai.widgetState.privateContent;
                    const ordered=value=>Array.isArray(value)?value.map(ordered):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(key=>[key,ordered(value[key])])):value;
                    return JSON.stringify(ordered([s.timer,s.journal,s.ratings,s.dailyCheckIn,s.focusForecast,s.workRest,s.stateMinutes,s.selectedState]));
                };
                window.__analysisLayoutSeed=(theme='light',skin='classic')=>{
                    const now=Date.now(),fixture=structuredClone(window.__analysisLayoutBase);delete fixture.writer;
                    fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize();
                    fixture.timer.task='读几页书';fixture.timer.focusUsedSeconds=2700;
                    fixture.workRest=new AttentionWorkRest.Tracker(undefined,now).serialize();
                    fixture.ratings={version:1,ratings:[]};fixture.focusForecast={version:1,entries:[]};
                    fixture.appearance={...AttentionTimerAppearance.defaults(),theme,skin};
                    fixture.selectedState='green';fixture.stateMinutes={green:240,orange:180,yellow:120,red:60};
                    const history=new AttentionDailyCheckIn.History(undefined,now);history.record({skip:true},now);fixture.dailyCheckIn=history.serialize(now);
                    fixture.journal={version:1,recent:[],entries:[
                        {id:'layout-read',task:'读几页书',source:'mac',phase:'focus',cycleStartMs:fixture.timer.cycleStartMs,startMs:now-3600000,endMs:now-1800000,focusSeconds:1800,recoverySeconds:0},
                        {id:'layout-note',task:'整理想法',source:'mac',phase:'focus',cycleStartMs:fixture.timer.cycleStartMs,startMs:now-1500000,endMs:now-600000,focusSeconds:900,recoverySeconds:0}
                    ]};
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');
                    if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();
                    document.querySelector('#heading-timeline').scrollIntoView({block:'start'});
                };
                window.__analysisLayoutSeed();true;
                """)
            await wait(220)
            try check(try await jsAsync("""
                await window.attentionNative.whenStateSaved();window.__analysisLayoutBefore=window.__analysisLayoutFields();
                const main=document.querySelector('.timer-main'),panel=document.querySelector('.analysis-panel'),footer=document.querySelector('.analysis-footnote');
                const p=panel.getBoundingClientRect(),m=main.getBoundingClientRect(),f=footer.getBoundingClientRect();
                return getComputedStyle(main).display!=='none'&&Math.abs(p.top-m.bottom-18)<1
                    &&p.height<=440.5&&p.height>150&&f.bottom<=innerHeight+1
                    &&document.querySelector('.activity-launcher').getAttribute('aria-expanded')==='true';
                """) as? Bool == true, "Analysis expands below the timer with bounded height and a reachable footer")
            try check(dragAreas.count == 3, "Expanded analysis has the timer, task and analysis titlebar drag areas")
            for (theme, skin, suffix) in [("light", "classic", ""), ("dark", "classic", "-分析深色"), ("light", "blue-whale", "-分析蓝鲸"), ("dark", "blue-whale", "-分析蓝鲸深色")] {
                _ = try await jsAsync("window.__analysisLayoutSeed('\(theme)','\(skin)');await window.attentionNative.whenStateSaved();")
                await wait(120)
                try check(try await js("""
                    (()=>{const root=document.querySelector('#attention-timer'),panel=document.querySelector('.analysis-panel'),main=document.querySelector('.timer-main');
                    const r=root.getBoundingClientRect(),p=panel.getBoundingClientRect(),m=main.getBoundingClientRect();
                    return root.scrollWidth<=root.clientWidth+1&&p.left>=r.left&&p.right<=r.right
                        &&getComputedStyle(main).display!=='none'&&Math.abs(p.top-m.bottom-18)<1
                        &&document.querySelector('.analysis-footnote').getBoundingClientRect().bottom<=innerHeight+1;})()
                    """) as? Bool == true, "Inline analysis fits the \(theme) \(skin) appearance")
                try await capture(suffix)
            }
            _ = try await jsAsync("window.__analysisLayoutSeed();await window.attentionNative.whenStateSaved();window.__analysisLayoutBefore=window.__analysisLayoutFields();document.querySelector('.analysis-zoom').click();")
            await wait(180)
            try check(try await js("""
                getComputedStyle(document.querySelector('.timer-main')).display==='none'
                    &&document.querySelector('.analysis-zoom').getAttribute('aria-pressed')==='true'
                    &&parseFloat(getComputedStyle(document.querySelector('.analysis-panel')).marginTop)===0
                    &&document.querySelector('.analysis-footnote').getBoundingClientRect().bottom<=innerHeight+1;
                """) as? Bool == true && dragAreas.count == 1, "Zoomed analysis occupies the available window and retains only its titlebar drag area")
            try await capture("-分析放大")
            _ = try await js("document.querySelector('.analysis-zoom').click();")
            await wait(160)
            try check(try await js("getComputedStyle(document.querySelector('.timer-main')).display!=='none'&&document.querySelector('.analysis-zoom').getAttribute('aria-pressed')==='false'") as? Bool == true && dragAreas.count == 3,
                      "Restoring analysis brings back the visible timer and its drag areas")

            // Resize the real WebKit viewport so narrow media queries are exercised.
            narrowOriginalFrame = webView.frame
            let narrowHost = NSView(frame: webView.frame)
            window.contentView = narrowHost
            narrowHost.addSubview(webView)
            webView.autoresizingMask = [.height]
            webView.setFrameSize(NSSize(width: 380, height: webView.frame.height))
            await wait(220)
            try check(try await js("""
                (()=>{const root=document.querySelector('#attention-timer'),charts=[...document.querySelectorAll('.chart-heading')],p=document.querySelector('.analysis-panel').getBoundingClientRect();
                const r=root.getBoundingClientRect();
                if(Math.abs(innerWidth-380)>=1)throw new Error('Narrow WebKit viewport reset to '+innerWidth);
                return Math.abs(r.width-380)<1&&root.scrollWidth<=root.clientWidth+1
                    &&getComputedStyle(document.querySelector('.timer-main')).flexDirection==='column'
                    &&['.widget-close','.widget-suspend','.settings-button','.day-status','.timer-switch'].every(selector=>{
                        const b=document.querySelector(selector).getBoundingClientRect();return b.width>0&&b.left>=r.left&&b.right<=r.right;
                    })
                    &&charts.length===5&&charts.every(chart=>{const b=chart.getBoundingClientRect();return (b.width>0&&b.left>=r.left-1&&b.right<=r.right+1) || (document.querySelector('.time-empty').clientHeight>0 && ['heading-timeline','heading-focus-hours'].includes(chart.id));})
                    &&p.left>=r.left&&p.right<=r.right&&document.querySelector('.analysis-footnote').getBoundingClientRect().bottom<=innerHeight+1;})()
                """) as? Bool == true, "The real 380px WebKit viewport keeps all timer controls, five analysis charts and footer within bounds")
            try await capture("-分析窄屏")
            restoreViewport()
            await wait(180)
            let shortHeight = min(600, availableContentHeight)
            _ = try await js("window.attentionNative.setAvailableHeight(\(shortHeight));")
            await wait(220)
            let shortFrame = window.frame
            try check(try await js("""
                (()=>{const main=document.querySelector('.timer-main').getBoundingClientRect(),panel=document.querySelector('.analysis-panel'),scroll=document.querySelector('.analysis-scroll');
                const p=panel.getBoundingClientRect(),footer=document.querySelector('.analysis-footnote').getBoundingClientRect();
                scroll.scrollTop=scroll.scrollHeight;
                return p.top>=main.bottom+17&&p.height<440&&footer.bottom<=innerHeight+1
                    &&scroll.scrollTop>0&&getComputedStyle(scroll).overflowY==='auto'
                    &&document.querySelector('.analysis-titlebar').getBoundingClientRect().top>=0;})()
                """) as? Bool == true && window.frame.height <= shortHeight + 1,
                      "A short available screen keeps the timer and analysis controls visible while report content scrolls")
            await wait(200)
            try check(abs(window.frame.height - shortFrame.height) < 1, "Analysis layout settles without a self-sizing feedback loop")
            _ = try await js("document.querySelector('.analysis-scroll').scrollTop=document.querySelector('.analysis-scroll').scrollHeight;")
            try await capture("-分析短屏")
            _ = try await js("window.attentionNative.setAvailableHeight(\(availableContentHeight));document.querySelector('.activity-launcher').click();")
            await wait(180)
            try check(try await js("document.querySelector('.analysis-panel').hidden&&document.querySelector('.activity-launcher').getAttribute('aria-expanded')==='false'&&document.activeElement===document.querySelector('.activity-launcher')") as? Bool == true,
                      "Clicking the visible gray analysis launcher again collapses the panel and restores focus")
            try await capture("-分析收起")
            try check(try await js("window.__analysisLayoutFields()===window.__analysisLayoutBefore") as? Bool == true,
                      "Analysis expansion, zoom, themes and short-screen checks preserve the paused fixture's business state")

            try check(try await jsAsync("""
                document.querySelector('.settings-button').click();document.querySelector('[data-page=fonts]').click();
                const field=document.querySelector('[data-size=time]');field.value='60';field.dispatchEvent(new Event('input',{bubbles:true}));
                document.querySelector('.activity-launcher').click();
                if(!document.querySelector('.settings-panel').hidden||document.querySelector('.analysis-panel').hidden)throw new Error('Analysis must replace only the lower settings panel');
                document.querySelector('.settings-button').click();
                if(document.querySelector('[data-size=time]').value!=='60'||!document.querySelector('.analysis-panel').hidden)throw new Error('Analysis navigation lost the unsaved settings draft');
                document.querySelector('.cancel-button').click();await window.attentionNative.whenStateSaved();return true;
                """) as? Bool == true, "Switching the lower panel between analysis and settings retains the unsaved settings draft")
            try check(try await jsAsync("""
                const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                fixture.ringDragConfirmed=false;fixture.timer.running=false;fixture.timer.focusLocked=false;
                fixture.timer.settings.budgetMinutes=240;fixture.timer.activeSettings.budgetMinutes=240;
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const before=structuredClone(window.openai.widgetState.privateContent);
                if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();
                const ring=document.querySelector('.ring-adjust');ring.focus();ring.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}));
                const exclusive=document.querySelector('.analysis-panel').hidden&&!document.querySelector('.ring-confirmation').hidden
                    &&document.querySelector('.timer-main').inert&&document.activeElement===document.querySelector('.ring-cancel');
                document.querySelector('.ring-cancel').click();await window.attentionNative.whenStateSaved();
                const after=window.openai.widgetState.privateContent;
                return exclusive&&document.querySelector('.analysis-panel').hidden&&document.querySelector('.ring-confirmation').hidden
                    &&!document.querySelector('.timer-main').inert&&document.activeElement===ring&&!after.ringDragConfirmed
                    &&!after.timer.running&&after.timer.activeSettings.budgetMinutes===before.timer.activeSettings.budgetMinutes
                    &&after.timer.focusUsedSeconds===before.timer.focusUsedSeconds&&JSON.stringify(after.journal)===JSON.stringify(before.journal);
                """) as? Bool == true, "Keyboard ring adjustment closes analysis before confirmation and cancellation restores an interactive timer without changing usage")
            _ = try await jsAsync("window.attentionNative.command('toggle');await window.attentionNative.whenStateSaved();window.__analysisLayoutRunningBefore=window.openai.widgetState.privateContent.timer.focusUsedSeconds;document.querySelector('.activity-launcher').click();")
            await wait(150)
            _ = try await js("document.querySelector('.analysis-zoom').click();")
            await wait(120)
            _ = try await js("document.querySelector('.analysis-zoom').click();")
            await wait(120)
            try check(try await jsAsync("""
                document.querySelector('.activity-launcher').click();window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const s=window.openai.widgetState.privateContent;
                return document.querySelector('.analysis-panel').hidden&&s.timer.running&&s.timer.task==='读几页书'
                    &&s.timer.focusUsedSeconds>window.__analysisLayoutRunningBefore&&s.timer.activeSettings.budgetMinutes===240;
                """) as? Bool == true, "Expanded, zoomed, restored and collapsed analysis continuously preserves active timing")
            _ = try await jsAsync("window.attentionNative.command('pause');await window.attentionNative.whenStateSaved();")
        } catch {
            restoreViewport()
            try? store.save(baseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            throw error
        }
        restoreViewport()
        try store.save(baseline)
        webViewWebContentProcessDidTerminate(webView)
        await wait(900)
        try check(try await js("document.querySelector('.analysis-panel').hidden&&!window.openai.widgetState.privateContent.timer.running&&getComputedStyle(document.querySelector('.timer-main')).display!=='none'") as? Bool == true,
                  "Analysis layout checks restore the original paused native fixture")
    }

    private func runDailyFocusReviewTests() async throws {
        try check(testing, "Daily review fixtures use isolated storage")
        _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
        let baseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
        func capture(_ suffix: String) async throws {
            guard let i = arguments.firstIndex(of: "--daily-review-screenshots"), arguments.indices.contains(i + 1) else { return }
            let directory = URL(fileURLWithPath: arguments[i + 1])
            try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
            _ = try await js("document.activeElement?.blur();")
            await wait(200)
            let config = WKSnapshotConfiguration()
            if let r = try await js("(()=>{const r=document.querySelector('#attention-timer').getBoundingClientRect();return {x:r.left,y:0,width:r.width,height:Math.min(innerHeight,r.bottom)};})()") as? [String: Double] {
                config.rect = NSRect(x:r["x"]!,y:r["y"]!,width:r["width"]!,height:r["height"]!)
            }
            let image = try await webView.takeSnapshot(configuration:config)
            guard let tiff=image.tiffRepresentation,let bitmap=NSBitmapImageRep(data:tiff),let png=bitmap.representation(using:.png,properties:[:]) else { throw NSError(domain:"LiubaiSelfTest",code:1,userInfo:[NSLocalizedDescriptionKey:"Review screenshot failed"]) }
            try png.write(to:directory.appendingPathComponent("留白-1.37\(suffix).png"),options:.atomic)
        }
        do {
            _ = try await js("""
                window.__reviewBase=structuredClone(window.openai.widgetState.privateContent);
                window.__reviewSeed=async(used,budget=240)=>{
                    const now=Date.now(),fixture=structuredClone(window.__reviewBase);delete fixture.writer;
                    fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize();
                    fixture.timer.task='模拟验证 · 专注后的回看';fixture.timer.cycleStartMs=now-8*3600000;fixture.timer.cycleEndMs=now+16*3600000;
                    fixture.timer.focusUsedSeconds=used;fixture.timer.settings.budgetMinutes=budget;fixture.timer.activeSettings.budgetMinutes=budget;
                    fixture.journal={version:1,recent:[],entries:[]};fixture.ratings={version:1,ratings:[]};fixture.focusForecast={version:1,entries:[]};fixture.forecastUndo=null;
                    fixture.workRest=new AttentionWorkRest.Tracker(undefined,now).serialize();fixture.appearance=AttentionTimerAppearance.defaults();
                    const history=new AttentionDailyCheckIn.History(undefined,now);history.record({skip:true},now);fixture.dailyCheckIn=history.serialize(now);
                    window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                    window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                    if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();
                    document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                };
                true;
                """)
            try check(try await jsAsync("""
                await window.__reviewSeed(12599);
                return document.querySelector('.daily-focus-launcher').hidden&&document.querySelector('.forecast-entry-fields').hidden
                  &&document.querySelector('.forecast-record').disabled&&!document.querySelector('[data-rating]')&&!document.querySelector('.focus-rating-slot');
                """) as? Bool == true, "At 30 minutes 1 second, daily review stays closed and all instant or time-slot rating inputs are absent")
            try check(try await jsAsync("""
                const button=document.querySelector('.forecast-record');
                button.disabled=false;button.click();await window.attentionNative.whenStateSaved();
                return window.openai.widgetState.privateContent.focusForecast.entries.length===0&&document.querySelector('.forecast-feedback').textContent.includes('尚未进入');
                """) as? Bool == true, "Submission checks actual remaining balance even if disabled UI is bypassed")
            try check(try await jsAsync("""
                await window.__reviewSeed(12600);
                return !document.querySelector('.daily-focus-launcher').hidden&&!document.querySelector('.forecast-entry-fields').hidden
                  &&!document.querySelector('.forecast-record').disabled&&!document.querySelector('.forecast-confirm')&&!document.querySelector('.forecast-outcome')&&!!document.querySelector('.daily-checkin-edit')&&!document.querySelector('.forecast-feedback').textContent;
                """) as? Bool == true, "Exact last-half-hour boundary opens one review while preserving daily greeting without any end-of-day confirmation")
            try await capture("")
            try check(try await jsAsync("""
                document.querySelector('.forecast-state').value='orange';document.querySelector('.forecast-state').dispatchEvent(new Event('change'));
                window.__reviewSave=window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState=()=>Promise.reject(new Error('isolated daily review save rejection'));
                document.querySelector('.forecast-record').click();await window.attentionNative.whenStateSaved();await new Promise(r=>setTimeout(r,0));
                window.openai.setWidgetState=window.__reviewSave;
                return window.openai.widgetState.privateContent.focusForecast.entries.length===0&&document.querySelector('.forecast-feedback').textContent.includes('未能保存');
                """) as? Bool == true, "Rejected daily-review save keeps the original history and retryable choice")
            try check(try await jsAsync("""
                document.querySelector('.forecast-record').click();await window.attentionNative.whenStateSaved();
                const rows=window.openai.widgetState.privateContent.focusForecast.entries;
                window.__reviewID=rows[0]?.id;
                return rows.length===1&&rows[0].state==='orange'&&rows[0].focusSeconds===12600&&document.querySelector('.daily-focus-launcher').textContent.includes('已记录');
                """) as? Bool == true, "One daily self-review is saved after native acknowledgment and the launcher reflects completion")
            let saved = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let rows = ((saved["privateContent"] as? [String:Any])?["focusForecast"] as? [String:Any])?["entries"] as? [[String:Any]]
            try check(rows?.count == 1 && rows?.first?["state"] as? String == "orange", "The daily review is present in the actual isolated native state file")
            try check(try await jsAsync("""
                document.querySelector('.forecast-state').value='yellow';document.querySelector('.forecast-state').dispatchEvent(new Event('change'));
                document.querySelector('.forecast-record').click();await window.attentionNative.whenStateSaved();
                const rows=window.openai.widgetState.privateContent.focusForecast.entries;
                return rows.length===1&&rows[0].id===window.__reviewID&&rows[0].state==='yellow';
                """) as? Bool == true, "Editing today updates the same sample ID instead of creating another self-review")
            try check(try await jsAsync("""
                window.attentionNative.command('toggle');window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const before=window.openai.widgetState.privateContent.timer.focusUsedSeconds;
                window.__reviewSave=window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState=value=>new Promise((resolve,reject)=>{window.__reviewPending={value,resolve,reject};});
                document.querySelector('.forecast-record').click();
                await new Promise(r=>setTimeout(r,1400));
                const pending=window.__reviewPending,waiting=document.querySelector('.forecast-record').disabled;
                window.openai.setWidgetState=window.__reviewSave;await window.__reviewSave(pending.value);pending.resolve();
                await new Promise(r=>setTimeout(r,40));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const state=window.openai.widgetState.privateContent;
                return waiting&&state.timer.running&&state.timer.focusUsedSeconds>=before+1&&state.focusForecast.entries.length===1
                  &&state.focusForecast.entries[0].id===window.__reviewID&&state.focusForecast.entries[0].outcome==='ongoing'
                  &&state.focusForecast.entries[0].focusSeconds<state.timer.focusUsedSeconds&&!document.querySelector('.forecast-record').disabled;
                """) as? Bool == true, "Saving a review during running timing waits for acknowledgment without losing elapsed time or erasing the review")
            try check(try await jsAsync("""
                const before=JSON.stringify(window.openai.widgetState.privateContent.focusForecast);
                document.querySelector('.forecast-state').value='red';document.querySelector('.forecast-state').dispatchEvent(new Event('change'));
                window.openai.setWidgetState=()=>Promise.reject(new Error('running review rejection'));
                document.querySelector('.forecast-record').click();await new Promise(r=>setTimeout(r,30));
                window.openai.setWidgetState=window.__reviewSave;window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const state=window.openai.widgetState.privateContent;
                const ok=state.timer.running&&JSON.stringify(state.focusForecast)===before&&document.querySelector('.forecast-state').value==='red'&&document.querySelector('.forecast-feedback').textContent.includes('未能保存');
                window.attentionNative.command('toggle');window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                return ok;
                """) as? Bool == true, "Failed review save while running preserves earlier review, retryable input and running clock")
            webViewWebContentProcessDidTerminate(webView); await wait(900)
            try check(try await js("window.openai.widgetState.privateContent.focusForecast.entries.length===1&&document.querySelector('.daily-focus-launcher').textContent.includes('已记录')&&!document.querySelector('[data-rating]')") as? Bool == true, "Native reload retains today's review and does not restore instant-rating controls")
            // Reinstall helper after WebKit reload, using durable fixture directly.
            try check(try await jsAsync("""
                const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                fixture.timer.focusUsedSeconds=12480;fixture.timer.focusLocked=false;
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                return document.querySelector('.daily-focus-launcher').hidden&&document.querySelector('.forecast-entry-fields').hidden;
                """) as? Bool == true, "Returning balance above thirty minutes closes both daily review entry points")
            try check(try await jsAsync("""
                const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                fixture.timer.focusUsedSeconds=12600;fixture.timer.cycleEndMs=Date.now()+900;fixture.timer.running=true;
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const oldCycle=window.openai.widgetState.privateContent.timer.cycleStartMs;
                window.__rollSave=window.openai.setWidgetState.bind(window.openai);
                window.openai.setWidgetState=value=>new Promise(resolve=>{window.__rollPending={value,resolve};});
                document.querySelector('.forecast-record').click();await new Promise(r=>setTimeout(r,1400));
                const pending=window.__rollPending;window.openai.setWidgetState=window.__rollSave;await window.__rollSave(pending.value);pending.resolve();
                await new Promise(r=>setTimeout(r,40));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                const state=window.openai.widgetState.privateContent;
                return state.timer.cycleStartMs>oldCycle&&!state.timer.running&&state.timer.focusUsedSeconds===0
                  &&state.focusForecast.entries.length===1&&state.focusForecast.entries[0].cycleStartMs===oldCycle
                  &&document.querySelector('.forecast-entry-fields').hidden&&document.querySelector('.forecast-feedback').textContent.includes('上一计时日');
                """) as? Bool == true, "Review save acknowledgment across daily reset preserves old review without reviving old timing or opening fresh-day input")
            try check(try await jsAsync("""
                const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                fixture.timer=new AttentionTimerCore.Timer(undefined,Date.now()).serialize();fixture.timer.settings.budgetMinutes=30;fixture.timer.activeSettings.budgetMinutes=30;
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                return document.querySelector('.daily-focus-launcher').hidden&&document.querySelector('.forecast-entry-fields').hidden&&!document.querySelector('.forecast-confirm');
                """) as? Bool == true, "Fresh 30-minute day does not start with a self-review without an end-of-day control")
            // Synthetic last-half-hour fixture for final native light/dark previews.
            _ = try await jsAsync("""
                const fixture=structuredClone(window.openai.widgetState.privateContent);delete fixture.writer;
                const now=Date.now();fixture.timer=new AttentionTimerCore.Timer(undefined,now).serialize();fixture.timer.task='模拟验证 · 专注后的回看';fixture.timer.cycleStartMs=now-8*3600000;fixture.timer.cycleEndMs=now+16*3600000;fixture.timer.focusUsedSeconds=12600;
                fixture.focusForecast={version:1,entries:[]};window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));window.attentionNative.command('snapshot');await window.attentionNative.whenStateSaved();
                if(document.querySelector('.analysis-panel').hidden)document.querySelector('.activity-launcher').click();document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                if(!document.querySelector('#attention-timer').classList.contains('analysis-zoomed'))document.querySelector('.analysis-zoom').click();
                document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                """)
            await wait(250)
            try await capture("-每日专注自评")
            for (theme, skin) in [("light","classic"),("dark","classic"),("light","blue-whale"),("dark","blue-whale")] {
                _ = try await js("AttentionTimerAppearance.apply(document.querySelector('.timer-product'),{...AttentionTimerAppearance.defaults(),theme:'\(theme)',skin:'\(skin)'});")
                try check(try await js("(()=>{const e=document.querySelector('.insights-scroll');return e.clientWidth>0&&e.scrollWidth<=e.clientWidth+1&&!document.querySelector('.forecast-entry-fields').hidden;})()") as? Bool == true, "Daily review fits \(skin) / \(theme) without horizontal overflow")
                if theme == "dark" && skin == "classic" { try await capture("-每日专注自评深色") }
            }
            do {
                let originalFrame = webView.frame, originalMask = webView.autoresizingMask
                let host = NSView(frame: originalFrame)
                window.contentView = host; host.addSubview(webView)
                webView.autoresizingMask = [.height]
                webView.setFrameSize(NSSize(width:380,height:originalFrame.height))
                defer { webView.removeFromSuperview();window.contentView=webView;webView.autoresizingMask=originalMask;webView.frame=originalFrame }
                await wait(250)
                try check(try await js("(()=>{const s=document.querySelector('.insights-scroll'),r=document.querySelector('.forecast-record-card').getBoundingClientRect();return Math.abs(innerWidth-380)<1&&s.scrollWidth<=s.clientWidth+1&&['.forecast-state','.forecast-record'].every(selector=>{const b=document.querySelector(selector).getBoundingClientRect();return b.width>0&&b.left>=r.left&&b.right<=r.right&&document.querySelector(selector).scrollWidth<=document.querySelector(selector).clientWidth+1;});})()") as? Bool == true,"Daily review fields and save button fit a real 380px WebKit viewport")
                try await capture("-每日专注自评窄屏")
            }
        } catch {
            try? store.save(baseline); webViewWebContentProcessDidTerminate(webView); await wait(900); throw error
        }
        try store.save(baseline); webViewWebContentProcessDidTerminate(webView); await wait(900)
        try check(try await js("window.openai.widgetState.privateContent.timer.running===false") as? Bool == true, "Daily review tests restore the paused baseline fixture")
    }

    private func runTests() async {
        do {
            await wait(500)
            try runShortcutMenuTests()
            try await runDailyCheckInTests()
            try await runDailyFocusReviewTests()
            if arguments.contains("--daily-review-only") { finishTests(["ok":true,"suite":"daily-focus-review","stateFile":store.url.path]); return }
            if arguments.contains("--analysis-layout-only") {
                try await runAnalysisLayoutTests()
                finishTests(["ok": true, "suite": "analysis-layout", "checks": [
                    "analysis expands below a visible timer with reachable controls",
                    "analysis layout fits four native appearances",
                    "analysis zoom and restore keep matching drag regions",
                    "analysis fits a real 380px WebKit viewport with all timer controls and five charts",
                    "analysis fits short screens with scrolling and stable sizing",
                    "analysis launcher toggles and restores keyboard focus",
                    "analysis switching preserves unsaved settings drafts",
                    "analysis layout navigation preserves active timing",
                    "ring confirmation and inline analysis remain mutually exclusive",
                    "analysis layout fixtures restore the original paused state"
                ], "stateFile": store.url.path])
                return
            }
            showWidget()
            await wait(200)
            showSettings()
            await wait(200)
            try check(try await js("!document.querySelector('.settings-panel').hidden") as? Bool == true, "Native settings shortcut opens settings")
            _ = try await js("document.querySelector('#settings-shortcut').value='ctrl-alt-s'")
            showSettings()
            await wait(200)
            try check(try await js("document.querySelector('.settings-panel').hidden && !window.openai.widgetState.privateContent.timer.running") as? Bool == true, "Same native shortcut collapses settings without restarting timing")
            showSettings()
            await wait(200)
            try check(try await js("!document.querySelector('.settings-panel').hidden && document.querySelector('#settings-shortcut').value === 'ctrl-alt-s'") as? Bool == true && preferences.value["settingsShortcut"] as? String == "ctrl-alt-comma", "Same native shortcut restores the draft without committing it")
            _ = try await js("document.querySelector('.cancel-button').click()")
            try check(statusItem.menu?.items.contains(where: { $0.action == #selector(openDiagnostics) }) == true,
                      "Status menu exposes independent diagnostics")
            let diagnosticURL = Bundle.main.url(forResource: "留白自检", withExtension: "app")
            try check(diagnosticURL.flatMap { Bundle(url: $0)?.bundleIdentifier } == "local.liubai.diagnostics",
                      "Independent diagnostics is packaged as a launchable app")
            try await runNoticeCloseTests()
            try await runRestToastTests()
            try await runRecordRefundTests()
            try await runShortCancellationTests()
            try await runEnergyReportTests()
            try await runBeverageTests()
            try await runFocusDistributionTests()
            try await runAnalysisLayoutTests()
            try check(dragAreas.count == 2 && dragExclusions.count >= 7, "Native drag regions exclude interactive controls")
            try check(try await js("document.querySelector('.dial-time').textContent") as? String == "4:00", "Initial H:MM display")
            try check(try await js("(() => { const now = new Date(2026,10,28,12).getTime(), sample = new AttentionTimerCore.Timer(undefined,now); const initial = sample.view(); if (sample.serialize().version !== 2 || initial.focusBudgetSeconds !== 14400 || initial.focusRemainingSeconds !== 14400 || initial.recoveryRemainingSeconds !== 0) return false; sample.addManualUsage({phase:'focus',seconds:12600},now); if (sample.view().phase !== 'focus' || sample.view().remainingSeconds !== 1800 || !sample.start(now)) return false; sample.tick(now+1800000,1800000); return sample.view().focusUsedSeconds === 14400 && sample.view().remainingSeconds === 0 && sample.view().phase === 'exhausted' && !sample.view().running && !sample.start(now+1800000); })()") as? Bool == true, "A new four-hour budget remains focus after 3.5 hours and stops only at four full hours")
            try check(try await js("document.querySelector('.timer-dial').textContent.trim() === '4:00'") as? Bool == true, "The dial has no status or explanatory text below its switch")
            try check(window.frame.width == 506 && window.frame.height >= 278 && window.frame.height <= 400, "Compact 80 percent window dimensions")
            try check(preferences.visualReminder && !preferences.soundReminder, "Default reminders are visual and silent")
            try check(try await js("window.attentionNative.getPreferences().visualReminder === true && window.attentionNative.getPreferences().soundReminder === false") as? Bool == true, "Reminder defaults reach WebKit")
            try check(try await js("(() => { const rect = selector => document.querySelector(selector).getBoundingClientRect(); const dial = rect('.timer-dial'), button = rect('.timer-switch'); return rect('.task-panel').left < dial.left && rect('.widget-controls').left < rect('.day-status').left && button.top > rect('.dial-time').bottom && button.bottom < dial.bottom && Math.abs(button.left + button.width / 2 - dial.left - dial.width / 2) < 1 && document.querySelectorAll('.timer-switch').length === 1; })()") as? Bool == true, "Mirrored widget with one timer switch centered below time")
            try check(try await js("getComputedStyle(document.querySelector('.dial-time')).fontSize === '50px' && getComputedStyle(document.querySelector('.task-editor')).fontSize === '34px' && getComputedStyle(document.querySelector('.settings-nav-button')).fontSize === '13px'") as? Bool == true, "Version 1.1 clock size with preserved task and controls")
            try check(dragRings.count == 1, "Native annulus drag exclusion received")
            try check(try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved(); return Boolean(window.openai.widgetState?.privateContent?.timer);") as? Bool == true, "Native save acknowledgment resolves after a valid snapshot")
            let beforeRejectedSave = try Data(contentsOf: store.url)
            try check(try await jsAsync("const baseline = window.openai.widgetState; let rejected = false; try { await window.openai.setWidgetState([]); } catch { rejected = true; } return rejected && window.openai.widgetState === baseline;") as? Bool == true, "Invalid native save rejects and rolls back the optimistic cache")
            try check(try Data(contentsOf: store.url) == beforeRejectedSave, "Rejected native save leaves disk state intact")
            try check(try await jsAsync("const baseline = window.openai.widgetState; let rejected = false; try { await window.openai.setWidgetState({...baseline, oversizedProbe: 'x'.repeat(1048576)}); } catch { rejected = true; } return rejected && window.openai.widgetState === baseline;") as? Bool == true, "Oversized native save rejects without replacing confirmed state")
            try check(try Data(contentsOf: store.url) == beforeRejectedSave, "Oversized save preserves the previous disk file")
            try check(try await jsAsync("const baseline = window.openai.widgetState; const failed = window.openai.setWidgetState([]).then(() => false, () => true); const recovered = window.openai.setWidgetState(baseline).then(() => true); const results = await Promise.all([failed, recovered]); return results.every(Boolean) && JSON.stringify(window.openai.widgetState) === JSON.stringify(baseline);") as? Bool == true, "Failed native save does not block the next queued save")
            if let ring = dragRings.first {
                let ringPoint = NSPoint(x: ring.center.x + (ring.innerRadius + ring.outerRadius) / 2, y: ring.center.y)
                try check(isInteractiveDragPoint(ringPoint), "Ring gestures are excluded from native window movement")
            }
            _ = try await js("window.attentionNative.command('toggle')")
            await wait(120)
            try check(try await js("document.querySelector('.dial-time').textContent") as? String == "3:59", "Truncated remaining time updates immediately on start")
            try check(statusLine.title.contains("3:59"), "Menu bar uses the same truncated time")
            let startRemaining = lastStatus["remainingSeconds"] as? Double ?? 0
            try check(startRemaining > 14399 && startRemaining < 14400, "Immediate display does not consume a fake second or minute")
            await wait(1480)
            _ = try await js("window.attentionNative.command('snapshot')")
            let elapsed = (try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double) ?? 0
            try check(elapsed > 1 && elapsed < 6, "Seconds accrue behind minute-only display")
            try check(try await js("document.querySelector('.task-editor').readOnly") as? Bool == true, "Running task is read-only")
            systemWillSleep()
            await wait(250)
            systemDidWake()
            await wait(250)
            try check(try await js("document.querySelector('.timer-switch').getAttribute('aria-checked')") as? String == "true", "System wake continues a previously running timer")
            _ = try await jsAsync("window.attentionNative.command('pause'); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let editorScript = "document.querySelector('.task-editor').focus(); document.querySelector('.task-editor').value='留白原生自检';"
            _ = try await js(editorScript)
            sendCommand("finishEditing")
            await wait(150)
            try check(try await js("document.activeElement !== document.querySelector('.task-editor')") as? Bool == true, "Native finishEditing exits task input")
            try check(try await js("window.openai.widgetState.privateContent.timer.task") as? String == "留白原生自检", "Native finishEditing saves the current draft")
            try check(!running, "Finishing task input does not start timing")
            try check(try await js("getComputedStyle(document.querySelector('.task-editor')).textAlign") as? String == "center", "Committed task text is centered")
            try check(try await js("window.openai.widgetState.privateContent.journal.recent.some(item => item.text === '留白原生自检')") as? Bool == true, "Committed task enters recent input history")
            _ = try await js("document.querySelector('.task-editor').focus(); document.querySelector('.task-editor').value='临时任务'; document.querySelector('.task-editor').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.task-editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); document.querySelector('.task-editor').focus(); document.querySelector('.task-editor').click();")
            await wait(150)
            try check(try await js("document.querySelector('.task-history-list').hidden") as? Bool == false, "Clicking task input opens recent history")
            try check(try await js("document.activeElement === document.querySelector('.task-editor')") as? Bool == true, "Inline history keeps the editor focused")
            try check(try await js("(() => { const list = document.querySelector('.task-history-list'), style = getComputedStyle(list); const gutter = list.offsetWidth-list.clientWidth-parseFloat(style.borderLeftWidth)-parseFloat(style.borderRightWidth); return list.scrollHeight <= list.clientHeight+1 && style.overflowY === 'scroll' && (getComputedStyle(list,'::-webkit-scrollbar').width === '8px' || gutter >= 7.5); })()") as? Bool == true, "Short inline history retains its eight-pixel scrollbar track without overflow")
            if let rect = try await js("(() => { const r = document.querySelector('.task-history-list').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()") as? [String: Double], let x = rect["x"], let y = rect["y"] {
                try check(isInteractiveDragPoint(NSPoint(x: x, y: y)), "Recent input list is excluded from window dragging")
            } else { try check(false, "Recent input list geometry is available") }
            _ = try await js("[...document.querySelectorAll('.task-history-option')].find(button => button.textContent.includes('留白原生自检')).click()")
            try check(try await js("document.querySelector('.task-editor').value") as? String == "留白原生自检", "Recent input selection restores the task")
            try check(try await js("document.querySelector('.task-history-list').hidden") as? Bool == true, "Recent input selection closes the list")
            _ = try await js("window.attentionNative.command('toggle')")
            await wait(150)
            _ = try await js("document.querySelector('.settings-button').click(); document.querySelector('.cancel-button').click(); window.attentionNative.command('snapshot')")
            try check(try await js("window.openai.widgetState.privateContent.journal.entries.some(item => item.task === '留白原生自检' && item.focusSeconds > 0)") as? Bool == true, "Actual focused time is recorded against the current task")
            await wait(100)
            try check(try await js("document.querySelector('.activity-launcher').textContent.trim() === '' && Boolean(document.querySelector('.activity-launcher').getAttribute('aria-label')) && !document.querySelector('.activity-panel')") as? Bool == true, "Analysis launcher is visually text-free and accessible")
            if let rect = try await js("(() => { const r = document.querySelector('.activity-launcher').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()") as? [String: Double], let x = rect["x"], let y = rect["y"] {
                try check(isInteractiveDragPoint(NSPoint(x: x, y: y)), "Analysis launcher is excluded from window dragging")
            } else { try check(false, "Analysis launcher geometry is available") }
            let beforeAnalysis = try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String
            _ = try await js("document.querySelector('.activity-launcher').click()")
            await wait(180)
            let analysisAvailableWidth = (window.screen?.visibleFrame.width ?? 936) - 16
            try check(window.frame.width == min(720, analysisAvailableWidth), "Analysis opens at 720px width")
            try check(try await js("document.querySelector('#attention-timer').classList.contains('analysis-open') && getComputedStyle(document.querySelector('.timer-main')).display !== 'none' && Math.abs(document.querySelector('.analysis-panel').getBoundingClientRect().top-document.querySelector('.timer-main').getBoundingClientRect().bottom-18)<1 && document.querySelectorAll('.analysis-close,.analysis-collapse,.analysis-zoom').length === 3") as? Bool == true, "Analysis opens below the visible timer with an eighteen-pixel gap and panel controls")
            try check(try await js("document.querySelector('.analysis-distribution').children.length > 0 && document.querySelector('.record-browser-overlay').hidden && document.querySelector('.record-day').options.length > 1 && !document.querySelector('.analysis-record')") as? Bool == true, "Analysis shows task distribution and date lookup with records collapsed")
            try check(dragAreas.count == 3, "Expanded analysis retains timer, task and panel titlebar drag areas")
            if let rect = try await js("(() => { const r = document.querySelector('.analysis-content').getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2}; })()") as? [String: Double], let x = rect["x"], let y = rect["y"] {
                try check(isInteractiveDragPoint(NSPoint(x: x, y: y)), "Analysis body supports scrolling without moving the window")
            } else { try check(false, "Analysis body geometry is available") }
            _ = try await js("document.querySelector('#analysis-range').value='week'; document.querySelector('#analysis-range').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click(); document.querySelector('#analysis-sort').value='duration'; document.querySelector('#analysis-sort').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('.record-browser-close').click(); document.querySelector('.analysis-zoom').click();")
            await wait(180)
            try check(window.frame.width == min(920, analysisAvailableWidth), "Analysis zoom uses 920px width")
            try check(try await js("getComputedStyle(document.querySelector('.timer-main')).display === 'none'") as? Bool == true && dragAreas.count == 1,
                      "Zoomed analysis hides the timer and retains only its titlebar drag area")
            _ = try await js("document.querySelector('.analysis-zoom').click()")
            await wait(180)
            try check(window.frame.width == min(720, analysisAvailableWidth), "Analysis zoom restores 720px width")
            try check(try await js("getComputedStyle(document.querySelector('.timer-main')).display !== 'none'") as? Bool == true && dragAreas.count == 3,
                      "Restored analysis shows the timer and all three drag areas")
            _ = try await js("document.querySelector('.analysis-close').click()")
            await wait(180)
            try check(window.frame.width == 506 && window.frame.height >= 278 && window.frame.height <= 400, "Closing analysis returns to compact widget")
            try check(try await js("JSON.stringify([window.openai.widgetState.privateContent.timer,window.openai.widgetState.privateContent.journal])") as? String == beforeAnalysis, "Browsing and filtering analysis preserve paused task, usage and records")
            let usageBeforeAnalysis = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double ?? 0
            _ = try await js("window.attentionNative.command('toggle'); document.querySelector('.activity-launcher').click()")
            await wait(180)
            _ = try await js("window.attentionNative.command('snapshot')")
            try check(try await js("window.openai.widgetState.privateContent.timer.running && window.openai.widgetState.privateContent.timer.task === '留白原生自检'") as? Bool == true, "Opening analysis does not pause the current task")
            let usageDuringAnalysis = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double ?? 0
            try check(usageDuringAnalysis > usageBeforeAnalysis, "Analysis browsing continues normal time accounting")
            _ = try await js("document.querySelector('.analysis-collapse').click()")
            await wait(180)
            try check(window.frame.width == 506 && running, "Collapsing analysis returns to widget without pausing")
            _ = try await js("window.attentionNative.command('pause'); window.attentionNative.command('snapshot')")
            _ = try await js("document.querySelector('.task-editor').focus(); document.querySelector('.task-editor').value='原生删除自检'; document.querySelector('.task-editor').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.task-editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); window.attentionNative.command('toggle')")
            await wait(150)
            _ = try await jsAsync("document.querySelector('.settings-button').click(); document.querySelector('.cancel-button').click(); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let beforeRecordDeletion = try await js("JSON.stringify(window.openai.widgetState.privateContent.timer)") as? String
            let beforeDeleteCancellation = try await js("JSON.stringify(window.openai.widgetState.privateContent.journal)") as? String
            _ = try await js("window.__nativeDeletionEntry = window.openai.widgetState.privateContent.journal.entries.find(item => item.task === '原生删除自检'); window.__nativeDeletionID = window.__nativeDeletionEntry.id; window.__nativeDeletionBefore = structuredClone(window.openai.widgetState.privateContent.timer); document.querySelector('.activity-launcher').click(); document.querySelector('#heading-records').scrollIntoView({block:'start'}); document.querySelector('.record-search-button').click(); [...document.querySelectorAll('.record-delete-button')].find(button => button.dataset.recordId === window.__nativeDeletionID).click();")
            await wait(100)
            try check(try await js("!document.querySelector('.record-delete-overlay').hidden && document.querySelector('#record-delete-forget').checked") as? Bool == true, "Record deletion asks for confirmation and defaults to forgetting the matching recent input")
            _ = try await js("document.querySelector('.record-delete-close').click()")
            try check(try await js("JSON.stringify(window.openai.widgetState.privateContent.journal)") as? String == beforeDeleteCancellation, "Cancelling record deletion preserves all records and recent inputs")
            try check(try await js("JSON.stringify(window.openai.widgetState.privateContent.timer)") as? String == beforeRecordDeletion, "Cancelling record deletion leaves timer usage untouched")
            try check(try await js("document.querySelector('.record-delete-overlay').hidden && document.activeElement?.dataset.recordId === window.__nativeDeletionID") as? Bool == true, "Delete close returns focus to the original record without deleting")
            try check(try await jsAsync("[...document.querySelectorAll('.record-delete-button')].find(button => button.dataset.recordId === window.__nativeDeletionID).click(); document.querySelector('.record-delete-confirm').click(); await window.attentionNative.whenStateSaved(); await window.attentionNative.whenStateSaved(); return document.querySelector('.record-delete-overlay').hidden && !window.openai.widgetState.privateContent.journal.entries.some(item => item.id === window.__nativeDeletionID) && !window.openai.widgetState.privateContent.journal.recent.some(item => item.text === '原生删除自检');") as? Bool == true, "Confirmed deletion waits for native save and removes the record plus matching recent input")
            try check(try await js("(() => { const before = window.__nativeDeletionBefore, after = window.openai.widgetState.privateContent.timer; return Math.abs(before.focusUsedSeconds - after.focusUsedSeconds - window.__nativeDeletionEntry.focusSeconds) < 0.000001 && before.activeSettings.budgetMinutes === after.activeSettings.budgetMinutes && !after.running; })()") as? Bool == true, "Deleting a record refunds its actual seconds without changing the budget or restarting")
            let afterRecordDeletion = try await js("JSON.stringify(window.openai.widgetState.privateContent.timer)") as? String
            let deletionDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as? [String: Any]
            let deletionJournal = (deletionDisk?["privateContent"] as? [String: Any])?["journal"] as? [String: Any]
            let remainingDeletionRecords = deletionJournal?["entries"] as? [[String: Any]]
            let remainingDeletionRecent = deletionJournal?["recent"] as? [[String: Any]]
            try check(remainingDeletionRecords != nil && remainingDeletionRecords!.allSatisfy { $0["task"] as? String != "原生删除自检" } && remainingDeletionRecent != nil && remainingDeletionRecent!.allSatisfy { $0["text"] as? String != "原生删除自检" }, "Confirmed record deletion is present in the native disk file")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("!window.openai.widgetState.privateContent.journal.entries.some(item => item.task === '原生删除自检') && !window.openai.widgetState.privateContent.journal.recent.some(item => item.text === '原生删除自检')") as? Bool == true, "Deleted records and recent inputs do not return after WebKit reload")
            let expectedDeletionTimer = try JSONSerialization.jsonObject(with: Data((afterRecordDeletion ?? "{}").utf8))
            let reloadedDeletionTimer = try await js("window.openai.widgetState.privateContent.timer") as? NSDictionary
            try check(reloadedDeletionTimer?.isEqual(expectedDeletionTimer) == true, "Reload after record deletion preserves refunded usage and unchanged budget")
            _ = try await jsAsync("document.querySelector('.task-editor').focus(); document.querySelector('.task-editor').value='留白原生自检'; document.querySelector('.task-editor').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.task-editor').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true})); await window.attentionNative.whenStateSaved();")
            _ = try await js("document.querySelector('.task-editor').focus()")
            windowDidResignKey(Notification(name: NSWindow.didResignKeyNotification, object: window))
            await wait(150)
            try check(try await js("document.activeElement !== document.querySelector('.task-editor')") as? Bool == true, "Window resign commits and exits input")
            _ = try await js("window.attentionNative.command('settings')")
            await wait(250)
            try check(try await js("document.querySelector('.settings-panel').hidden") as? Bool == false, "Native settings command opens sidebar")
            try check(window.frame.width == 720, "Compact settings open at 720px")
            try check(try await js("document.querySelectorAll('.settings-close,.settings-collapse,.settings-zoom').length === 3") as? Bool == true, "Settings titlebar has close, collapse and zoom controls")
            try check(try await js("document.querySelectorAll('.daily-summary dd').length === 3 && !document.querySelector('.daily-summary').textContent.includes('恢复')") as? Bool == true, "Daily settings show budget, actual use and next refresh without a recovery allocation")
            let beforeSettingsChanges = try await js("JSON.stringify(window.openai.widgetState.privateContent.timer)") as? String
            _ = try await js("document.querySelector('[data-page=fonts]').click(); document.querySelector('[data-size=time]').value='60'; document.querySelector('[data-size=time]').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.settings-collapse').click();")
            await wait(180)
            try check(window.frame.width == 506 && window.frame.height >= 278 && window.frame.height <= 400, "Collapsing settings restores compact widget")
            try check(try await js("getComputedStyle(document.querySelector('.dial-time')).fontSize") as? String == "50px", "Collapsed settings shows saved appearance")
            _ = try await js("document.querySelector('.settings-button').click()")
            await wait(180)
            try check(try await js("document.querySelector('[data-size=time]').value") as? String == "60", "Collapsed settings preserves unsaved draft")
            _ = try await js("document.querySelector('.settings-zoom').click()")
            await wait(180)
            let availableWidth = (window.screen?.visibleFrame.width ?? 1056) - 16
            try check(window.frame.width == min(920, availableWidth), "Zoomed settings uses available 920px width")
            try check(try await js("getComputedStyle(document.querySelector('.timer-main')).display") as? String == "none", "Zoom focuses on settings")
            try check(dragAreas.count == 1, "Zoomed settings titlebar remains draggable")
            _ = try await js("document.querySelector('.settings-zoom').click()")
            await wait(180)
            try check(window.frame.width == min(720, availableWidth), "Settings zoom restores previous width")
            _ = try await js("document.querySelector('.settings-close').click()")
            await wait(180)
            try check(window.frame.width == 506 && window.frame.height >= 278 && window.frame.height <= 400, "Closing settings restores compact widget")
            _ = try await js("window.attentionNative.command('settings'); document.querySelector('[data-page=fonts]').click()")
            await wait(180)
            try check(try await js("document.querySelector('[data-size=time]').value") as? String == "50", "Closing settings cancels unsaved changes")
            try check(try await js("JSON.stringify(window.openai.widgetState.privateContent.timer)") as? String == beforeSettingsChanges, "Settings window controls preserve timer and task")
            _ = try await js("document.querySelector('#show-on-launch').checked=false; document.querySelector('#always-on-top').checked=false; document.querySelector('#always-on-top').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('#visual-reminder').checked=false; document.querySelector('#sound-reminder').checked=true; document.querySelector('#widget-shortcut').value='ctrl-alt-l'; document.querySelector('[data-page=fonts]').click(); document.querySelector('[data-font=time]').value='Georgia'; document.querySelector('[data-font=time]').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('[data-size=time]').value='48'; document.querySelector('[data-size=time]').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.save-button').click();")
            await wait(250)
            try check(preferences.showOnLaunch == false && preferences.value["widgetShortcut"] as? String == "ctrl-alt-l", "Native preferences save round trip")
            try check(!pinned && window.level == .normal && pinnedItem.state == .off, "Saving always-on-top updates window and menu")
            try check(!preferences.visualReminder && preferences.soundReminder, "Reminder preferences save independently")
            _ = try await js("window.attentionNative.command('settings'); document.querySelector('[data-page=general]').click()")
            await wait(150)
            togglePinned()
            await wait(150)
            try check(pinned && window.level == .floating && pinnedItem.state == .on, "Menu always-on-top updates window")
            try check(try await js("window.attentionNative.getPreferences().alwaysOnTop && document.querySelector('#always-on-top').checked") as? Bool == true, "Menu always-on-top synchronizes open settings")
            _ = try await js("document.querySelector('#always-on-top').checked=false; document.querySelector('#always-on-top').dispatchEvent(new Event('change',{bubbles:true}))")
            togglePinned()
            await wait(100)
            togglePinned()
            await wait(100)
            try check(try await js("document.querySelector('#always-on-top').checked") as? Bool == false, "Menu changes preserve an edited settings draft")
            var invalidPreferencesRejected = false
            do { _ = try preferences.apply(["launchAtLogin": false, "showOnLaunch": true, "alwaysOnTop": false, "visualReminder": true, "soundReminder": false, "widgetShortcut": "invalid", "timerShortcut": "ctrl-alt-return"]) }
            catch { invalidPreferencesRejected = true }
            try check(invalidPreferencesRejected && pinned && window.level == .floating, "Failed preferences do not change window placement mode")
            try check(!preferences.visualReminder && preferences.soundReminder, "Failed settings preserve reminder preferences")
            var invalidReminderRejected = false
            do { _ = try preferences.apply(["launchAtLogin": false, "showOnLaunch": false, "visualReminder": "off", "soundReminder": false, "widgetShortcut": "ctrl-alt-l", "timerShortcut": "ctrl-alt-return"]) }
            catch { invalidReminderRejected = true }
            try check(invalidReminderRejected && !preferences.visualReminder && preferences.soundReminder, "Invalid reminder values are rejected before mutation")
            _ = try await js("document.querySelector('.reset-position-button').click()")
            await wait(150)
            try check(window.frame == clamped(window.frame), "Settings position reset keeps window on screen")
            _ = try await js("document.querySelector('.settings-close').click()")
            await wait(150)
            let savedData = try Data(contentsOf: store.url)
            let persisted = try JSONSerialization.jsonObject(with: savedData) as! [String: Any]
            let privateState = persisted["privateContent"] as! [String: Any]
            let timerState = privateState["timer"] as! [String: Any]
            try check(timerState["task"] as? String == "留白原生自检", "Native JSON persistence")
            try check(timerState["running"] as? Bool == false, "Persisted paused state")
            let appearance = privateState["appearance"] as! [String: Any]
            try check((appearance["fonts"] as? [String: String])?["time"] == "Georgia", "Custom font persisted")
            try check((appearance["sizes"] as? [String: Int])?["time"] == 48, "Custom font size persisted")
            // Exercise the largest retained journal with Unicode task text. This
            // stays in the isolated test store and restores its original state.
            let largeTask = String(repeating: "🌿", count: 120)
            let nowMs = Date().timeIntervalSince1970 * 1000
            let largeEntries: [[String: Any]] = (0..<500).map { index in
                ["id": "retention-\(index)", "task": largeTask, "phase": "focus",
                 "cycleStartMs": nowMs - 86400000, "startMs": nowMs - Double(500 - index) * 1000,
                 "endMs": nowMs - Double(499 - index) * 1000, "focusSeconds": 1, "recoverySeconds": 0]
            }
            var largePrivate = privateState
            largePrivate["journal"] = ["version": 1, "recent": [["text": largeTask, "at": nowMs]], "entries": largeEntries]
            var largeState = persisted
            largeState["privateContent"] = largePrivate
            try store.save(largeState)
            let largeDataSize = try Data(contentsOf: store.url).count
            let reloadedJournal = (StateStore(testing: true).snapshot?["privateContent"] as? [String: Any])?["journal"] as? [String: Any]
            let reloadedEntries = reloadedJournal?["entries"] as? [[String: Any]]
            try store.save(persisted)
            try check(largeDataSize > 131072 && largeDataSize < 1048576 && reloadedEntries?.count == 500 && reloadedEntries?.first?["task"] as? String == largeTask, "Full retained Unicode journal survives native save and reload")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("document.querySelector('.task-editor').value") as? String == "留白原生自检", "Restore after WebKit reload")
            try check(try await js("document.querySelector('.timer-switch').getAttribute('aria-checked')") as? String == "false", "Reload never auto starts")
            try check(try await js("window.openai.widgetState.privateContent.journal.entries.some(item => item.task === '留白原生自检' && item.focusSeconds > 0) && window.openai.widgetState.privateContent.journal.recent.some(item => item.text === '留白原生自检')") as? Bool == true, "Task history and activity records survive WebKit reload")
            try check(try await js("window.attentionNative.getPreferences().visualReminder === false && window.attentionNative.getPreferences().soundReminder === true") as? Bool == true, "Reminder preferences survive WebKit reload")
            _ = try await js("document.querySelector('.task-editor').value=''; document.querySelector('.task-editor').dispatchEvent(new Event('input',{bubbles:true})); window.attentionNative.command('settings'); document.querySelector('#visual-reminder').checked=true; document.querySelector('#sound-reminder').checked=false; document.querySelector('[data-page=fonts]').click(); document.querySelector('[data-font=time]').value='Times New Roman'; document.querySelector('[data-font=time]').dispatchEvent(new Event('change',{bubbles:true})); document.querySelector('[data-size=time]').value='50'; document.querySelector('[data-size=time]').dispatchEvent(new Event('input',{bubbles:true})); document.querySelector('.save-button').click();")
            await wait(300)
            try check(window.frame.width == 506 && window.frame.height >= 278 && window.frame.height <= 400, "Settings collapse restores compact dimensions")
            let beforeAdjustment = try await js("window.openai.widgetState.privateContent.timer.activeSettings.budgetMinutes") as? Int
            let usedBeforeAdjustment = try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double
            _ = try await js("document.querySelector('.ring-adjust').focus(); document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));")
            await wait(150)
            try check(try await js("document.querySelector('.ring-confirmation').hidden") as? Bool == false, "First ring adjustment requests confirmation")
            try check(try await js("window.openai.widgetState.privateContent.timer.activeSettings.budgetMinutes") as? Int == beforeAdjustment, "Unconfirmed ring preview does not change the budget")
            _ = try await js("document.querySelector('.ring-close').click()")
            await wait(100)
            try check(try await js("window.openai.widgetState.privateContent.ringDragConfirmed") as? Bool == false, "Cancelling leaves ring adjustment unapproved")
            try check(try await js("document.querySelector('.ring-confirmation').hidden && document.activeElement === document.querySelector('.ring-adjust')") as? Bool == true, "Ring close cancels permission and returns focus")
            _ = try await js("document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true})); document.querySelector('.ring-allow').click();")
            await wait(150)
            try check(try await js("window.openai.widgetState.privateContent.ringDragConfirmed") as? Bool == true, "Ring adjustment approval persists")
            try check(try await js("window.openai.widgetState.privateContent.timer.activeSettings.budgetMinutes < window.openai.widgetState.privateContent.timer.settings.budgetMinutes") as? Bool == true, "Ring adjustment changes only today's budget")
            let ringSaved = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            try check((ringSaved["privateContent"] as? [String: Any])?["ringDragConfirmed"] as? Bool == true, "Native file stores ring approval")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            _ = try await js("document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));")
            await wait(150)
            try check(try await js("document.querySelector('.ring-confirmation').hidden") as? Bool == true, "Approved ring adjustment stays prompt-free after reload")
            try check(try await js("window.openai.widgetState.privateContent.timer.focusUsedSeconds") as? Double == usedBeforeAdjustment, "Ring adjustment preserves actual used time")
            _ = try await js("document.querySelector('.ring-adjust').dispatchEvent(new KeyboardEvent('keydown',{key:'End',bubbles:true}));")
            await wait(100)
            try await runManualAccountingTests()
            try await runManualOverageTests()
            // Exercise wellness controls against the isolated native test store,
            // then restore the existing preview/accounting fixture.
            _ = try await jsAsync("window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();")
            let wellnessBaseline = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let wellnessBaselinePrivate = wellnessBaseline["privateContent"] as! [String: Any]
            _ = try await js("document.querySelector('.activity-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});")
            try check(try await js("!document.querySelector('.analysis-insights-section, .state-chart') && document.querySelector('.local-state-controls').getClientRects().length === 0 && document.querySelector('.analysis-sections').getClientRects().length > 0 && !!document.querySelector('#analysis-actions .forecast-entry-fields') && !document.querySelector('[data-rating]') && window.openai.widgetState.privateContent.ratings.ratings.length === 0") as? Bool == true, "Local state section has one daily focus review and no instant-rating input")
            try check(try await jsAsync("const fixture=structuredClone(window.openai.widgetState.privateContent); delete fixture.writer; fixture.ratings={version:1,ratings:[{id:'legacy-test',state:'smooth',atMs:Date.now()-60000,continuousSeconds:1800}]}; window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}})); window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved(); return window.openai.widgetState.privateContent.ratings.ratings.length===1 && !document.querySelector('[data-rating]');") as? Bool == true, "Legacy self-ratings survive migration without creating another review input")
            let ratedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let ratedPrivate = ratedDisk["privateContent"] as! [String: Any]
            let savedRatings = (ratedPrivate["ratings"] as? [String: Any])?["ratings"] as? [[String: Any]]
            try check(savedRatings?.count == 1 && savedRatings?.first?["state"] as? String == "smooth", "Legacy self-rating remains in the actual native disk file")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("window.openai.widgetState.privateContent.ratings.ratings.length === 1 && window.openai.widgetState.privateContent.ratings.ratings[0].state === 'smooth' && document.querySelector('.timer-switch').getAttribute('aria-checked') === 'false'") as? Bool == true, "Legacy self-rating survives WebKit reload without starting the timer")
            _ = try await js("window.attentionNative.command('toggle')")
            await wait(80)
            try check(try await js("document.querySelector('.timer-switch').getAttribute('aria-checked') === 'true'") as? Bool == true, "Wellness pause test starts an isolated timer")
            try check(try await jsAsync("window.attentionNative.command('rest'); await window.attentionNative.whenStateSaved(); return window.openai.widgetState.privateContent.workRest.resting && !window.openai.widgetState.privateContent.timer.running && !document.querySelector('.rest-banner').hidden;") as? Bool == true, "Explicit native rest command pauses timing and saves the rest state")
            let restingDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let restingPrivate = restingDisk["privateContent"] as! [String: Any]
            try check((restingPrivate["workRest"] as? [String: Any])?["resting"] as? Bool == true && (restingPrivate["timer"] as? [String: Any])?["running"] as? Bool == false, "Rest and paused timer are committed together in the native disk file")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("window.openai.widgetState.privateContent.workRest.resting && !window.openai.widgetState.privateContent.timer.running && !document.querySelector('.rest-resume').hidden") as? Bool == true, "Explicit rest survives reload and stays paused")
            try check(try await js("window.__restCloseTimer = JSON.stringify(window.openai.widgetState.privateContent.timer); window.__restCloseState = JSON.stringify(window.openai.widgetState.privateContent.workRest); document.querySelector('.rest-close').click(); document.querySelector('.rest-banner').hidden && JSON.stringify(window.openai.widgetState.privateContent.timer) === window.__restCloseTimer && JSON.stringify(window.openai.widgetState.privateContent.workRest) === window.__restCloseState") as? Bool == true, "Closing a rest banner only hides it and preserves the saved timer and rest state")
            await wait(300)
            try check(try await js("document.querySelector('.rest-banner').hidden") as? Bool == true, "The same rest banner stays dismissed across render ticks")
            _ = try await js("document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});")
            try check(try await js("document.querySelector('.insight-rest-start').textContent === '查看休息'") as? Bool == true, "Local state retains an entry to view an ongoing rest")
            try check(try await js("document.querySelector('.insight-rest-start').click(); document.querySelector('.analysis-panel').hidden && !document.querySelector('.rest-banner').hidden && document.activeElement === document.querySelector('.rest-close') && JSON.stringify(window.openai.widgetState.privateContent.timer) === window.__restCloseTimer") as? Bool == true, "Viewing rest reopens its controls without restarting the timer")
            try check(try await jsAsync("document.querySelector('.rest-resume').click(); await window.attentionNative.whenStateSaved(); return !window.openai.widgetState.privateContent.workRest.resting && !window.openai.widgetState.privateContent.timer.running && document.querySelector('.timer-switch').getAttribute('aria-checked') === 'false';") as? Bool == true, "Ending explicit rest never starts work automatically")
            let endedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let endedPrivate = endedDisk["privateContent"] as! [String: Any]
            try check((endedPrivate["workRest"] as? [String: Any])?["resting"] as? Bool == false && (endedPrivate["timer"] as? [String: Any])?["running"] as? Bool == false, "Ended rest remains paused in durable storage")
            // Forecast fixtures use only the isolated self-test store. A six-hour
            // elapsed cycle makes this test independent of the local reset hour.
            try check(try await jsAsync("""
                const now = Date.now(), fixture = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));
                delete fixture.writer;
                fixture.timer = new AttentionTimerCore.Timer(undefined, now).serialize();
                fixture.timer.task = '日常预测原生自检';
                fixture.timer.cycleStartMs = now - 6 * 3600000;
                fixture.timer.cycleEndMs = now + 18 * 3600000;
                fixture.timer.focusUsedSeconds = 240 * 60;
                fixture.timer.focusLocked = true;
                fixture.stateMinutes = {green:240,orange:180,yellow:120,red:60};
                fixture.selectedState = 'green';
                fixture.focusForecast = new AttentionFocusForecast.History(undefined, now).serialize(now);
                fixture.forecastUndo = null;
                fixture.workRest = new AttentionWorkRest.Tracker(undefined, now).serialize();
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                if (document.querySelector('.analysis-panel').hidden) document.querySelector('.activity-launcher').click();
                document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                return typeof AttentionFocusForecast.History === 'function'
                  && document.querySelectorAll('[data-forecast-state]').length === 4
                  && [...document.querySelectorAll('[data-forecast-state]')].every(row => row.textContent.includes('样本不足'))
                  && document.querySelector('.forecast-apply').disabled
                  && !document.querySelector('.forecast-record').disabled;
                """) as? Bool == true, "Daily forecast loads in WebKit and keeps all four states unchanged without confirmed samples")
            let forecastRecordAcknowledged = try await jsAsync("""
                document.querySelector('.forecast-state').value = 'green';
                document.querySelector('.forecast-record').click(); await window.attentionNative.whenStateSaved();
                const rows = window.openai.widgetState.privateContent.focusForecast.entries;
                return rows.length === 1 && rows[0].state === 'green' && rows[0].outcome === 'ongoing'
                  && rows[0].focusSeconds === 14400 && document.querySelector('.forecast-feedback').textContent.includes('已保存');
                """) as? Bool == true
            let forecastRecordedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let forecastRecordedRows = ((forecastRecordedDisk["privateContent"] as? [String: Any])?["focusForecast"] as? [String: Any])?["entries"] as? [[String: Any]]
            try check(forecastRecordAcknowledged && forecastRecordedRows?.count == 1 && forecastRecordedRows?.first?["focusSeconds"] as? Double == 14400 && forecastRecordedRows?.first?["outcome"] as? String == "ongoing" && forecastRecordedRows?.first?["task"] == nil, "Immediate daily review waits for native acknowledgment and is stored on disk without task text")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("(() => { const state = window.openai.widgetState.privateContent; return state.focusForecast.entries.length === 1 && state.focusForecast.entries[0].focusSeconds === 14400 && state.timer.focusLocked && state.timer.focusUsedSeconds === 14400 && !state.timer.running && document.querySelector('.timer-switch').disabled; })()") as? Bool == true, "Daily sample survives WebKit reload while exhausted focus remains locked and paused")
            let forecastApplyAcknowledged = try await jsAsync("""
                const now = Date.now(), fixture = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent));
                delete fixture.writer;
                const rows = fixture.focusForecast.entries.slice(), colors = ['green','orange','yellow','red'];
                for (let day = 1; day <= 3; day++) for (let index = 0; index < colors.length; index++) {
                  const start = new Date(now); start.setDate(start.getDate() - day); start.setHours(0,0,0,index);
                  const end = new Date(start); end.setDate(end.getDate() + 1);
                  rows.push({id:`native-forecast-${day}-${index}`,state:colors[index],outcome:'enough',cycleStartMs:start.getTime(),cycleEndMs:end.getTime(),atMs:start.getTime()+12*3600000,focusSeconds:(90+index*10)*60});
                }
                fixture.focusForecast = new AttentionFocusForecast.History({version:1,entries:rows},now).serialize(now);
                window.dispatchEvent(new CustomEvent('openai:set_globals',{detail:{globals:{widgetState:{privateContent:fixture}}}}));
                window.attentionNative.command('snapshot'); await window.attentionNative.whenStateSaved();
                if (document.querySelector('.analysis-panel').hidden) document.querySelector('.insights-launcher').click();
                document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                document.querySelector('.forecast-apply').click(); await window.attentionNative.whenStateSaved();
                const state = window.openai.widgetState.privateContent;
                return state.stateMinutes.green === 90 && state.stateMinutes.orange === 100 && state.stateMinutes.yellow === 110 && state.stateMinutes.red === 120
                  && state.timer.settings.budgetMinutes === 90 && state.timer.activeSettings.budgetMinutes === 240
                  && state.timer.focusUsedSeconds === 14400 && state.timer.focusLocked && !state.timer.running
                  && state.forecastUndo.before.green === 240 && state.forecastUndo.after.green === 90
                  && document.querySelector('.forecast-feedback').textContent.includes('下次刷新生效');
                """) as? Bool == true
            let forecastAppliedDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let forecastAppliedPrivate = forecastAppliedDisk["privateContent"] as? [String: Any]
            let forecastAppliedTimer = forecastAppliedPrivate?["timer"] as? [String: Any]
            try check(forecastApplyAcknowledged && (forecastAppliedPrivate?["stateMinutes"] as? [String: Int])?["green"] == 90 && (forecastAppliedTimer?["settings"] as? [String: Any])?["budgetMinutes"] as? Int == 90 && (forecastAppliedTimer?["activeSettings"] as? [String: Any])?["budgetMinutes"] as? Int == 240 && forecastAppliedTimer?["focusLocked"] as? Bool == true && forecastAppliedTimer?["focusUsedSeconds"] as? Double == 14400, "Applying four daily recommendations persists future defaults without changing current budget, usage or exhaustion lock")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            let forecastUndoAcknowledged = try await jsAsync("""
                document.querySelector('.insights-launcher').click(); document.querySelector('#analysis-actions').scrollIntoView({block:'start'});
                document.querySelector('.forecast-undo').click(); await window.attentionNative.whenStateSaved();
                const state = window.openai.widgetState.privateContent;
                return state.forecastUndo === null && state.stateMinutes.green === 240 && state.stateMinutes.orange === 180 && state.stateMinutes.yellow === 120 && state.stateMinutes.red === 60
                  && state.timer.settings.budgetMinutes === 240 && state.timer.activeSettings.budgetMinutes === 240
                  && state.timer.focusUsedSeconds === 14400 && state.timer.focusLocked && !state.timer.running
                  && document.querySelector('.forecast-feedback').textContent.includes('已撤回');
                """) as? Bool == true
            let forecastUndoneDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let forecastUndonePrivate = forecastUndoneDisk["privateContent"] as? [String: Any]
            try check(forecastUndoAcknowledged && (forecastUndonePrivate?["stateMinutes"] as? [String: Int])?["green"] == 240 && forecastUndonePrivate?["forecastUndo"] is NSNull, "Forecast undo survives a reload and durably restores prior defaults while leaving today's locked use unchanged")
            try store.save(wellnessBaseline)
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            let restoredWellnessTimer = try await js("window.openai.widgetState.privateContent.timer") as? NSDictionary
            try check(restoredWellnessTimer?.isEqual(wellnessBaselinePrivate["timer"]) == true, "Wellness integration tests restore all earlier timer usage and the preview task")
            try check(try await js("window.openai.widgetState.privateContent.ratings.ratings.length === 0 && !window.openai.widgetState.privateContent.workRest.resting && document.querySelector('.rest-banner').hidden") as? Bool == true, "Wellness test samples and rest banner are removed from the final preview fixture")
            try check(try await js("""
                (() => {
                  window.__skinBaselineTimer = JSON.parse(JSON.stringify(window.openai.widgetState.privateContent.timer));
                  document.querySelector('.settings-button').click();
                  document.querySelector('[data-page=skins]').click();
                  document.querySelector('[name=timer-skin][value=blue-whale]').click();
                  const preview = document.querySelector('.timer-product').dataset.skin === 'blue-whale';
                  document.querySelector('.cancel-button').click();
                  return preview && document.querySelector('.timer-product').dataset.skin === 'classic';
                })()
                """) as? Bool == true, "Whale skin previews in native settings and cancel restores classic")
            let whaleSaved = try await jsAsync("""
                document.querySelector('.settings-button').click();
                document.querySelector('[data-page=skins]').click();
                document.querySelector('[name=timer-skin][value=blue-whale]').click();
                document.querySelector('.save-button').click();
                for(let i=0;i<200 && !document.querySelector('.settings-panel').hidden;i++) await new Promise(resolve=>setTimeout(resolve,20));
                await window.attentionNative.whenStateSaved();
                const state = window.openai.widgetState.privateContent;
                const ordered = value => value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map(key => [key, ordered(value[key])])) : value;
                const root = document.querySelector('#attention-timer').getBoundingClientRect();
                const whale = document.querySelector('.whale-decoration').getBoundingClientRect();
                return document.querySelector('.settings-panel').hidden && state.appearance.skin === 'blue-whale'
                  && JSON.stringify(ordered(state.timer)) === JSON.stringify(ordered(window.__skinBaselineTimer))
                  && whale.width > 0 && whale.left >= root.left && whale.right <= root.right && whale.bottom <= root.bottom;
                """) as? Bool == true
            let whaleDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: store.url)) as! [String: Any]
            let whaleDiskAppearance = (whaleDisk["privateContent"] as? [String: Any])?["appearance"] as? [String: Any]
            try check(whaleSaved && whaleDiskAppearance?["skin"] as? String == "blue-whale", "Whale skin waits for disk acknowledgment, preserves the timer and fits the native window")
            webViewWebContentProcessDidTerminate(webView)
            await wait(900)
            try check(try await js("document.querySelector('.timer-product').dataset.skin === 'blue-whale' && window.openai.widgetState.privateContent.appearance.skin === 'blue-whale' && getComputedStyle(document.querySelector('.whale-decoration')).pointerEvents === 'none'") as? Bool == true, "Whale skin survives native WebKit reload and its decoration does not intercept controls")
            _ = try await js("document.querySelector('.widget-suspend').click()")
            await wait(200)
            try check(!window.isVisible && !running, "Orange button hides an already paused timer without restarting it")
            showWidget()
            _ = try await js("document.querySelector('.widget-close').click()")
            await wait(200)
            try check(!window.isVisible && !running, "Red button closes the window without restarting an already paused timer")
            showWidget()
            await wait(150)
            _ = try await js("document.activeElement?.blur()")
            await wait(100)
            if let index = arguments.firstIndex(of: "--screenshot"), arguments.indices.contains(index + 1) {
                let image = try await webView.takeSnapshot(configuration: nil)
                if let tiff = image.tiffRepresentation, let bitmap = NSBitmapImageRep(data: tiff), let png = bitmap.representation(using: .png, properties: [:]) {
                    try png.write(to: URL(fileURLWithPath: arguments[index + 1]), options: .atomic)
                }
            }
            finishTests(["ok": true, "checks": ["analysis expands below a visible timer with reachable controls", "analysis layout fits four native appearances", "analysis zoom and restore keep matching drag regions", "analysis fits a real 380px WebKit viewport with all timer controls and five charts", "analysis fits short screens with scrolling and stable sizing", "analysis launcher toggles and restores keyboard focus", "analysis switching preserves unsaved settings drafts", "analysis layout navigation preserves active timing", "ring confirmation and inline analysis remain mutually exclusive", "analysis layout fixtures restore the original paused state", "optional native beverage choices preserve unknown answers", "pending beverage save blocks inputs and competing actions", "rejected beverage save retains draft for retry", "beverage question fits classic and whale light and dark themes", "beverage question choices fit 380px", "coffee and feeling time wait for native disk acknowledgment", "beverage choice survives native WebKit reload", "same-day beverage correction preserves original feeling time", "clear and cancel keep unknown separate from no drink", "legacy beverage migration preserves prior feeling and sleep", "monthly drink groups count each date once with daily details", "monthly drink comparisons preserve total trend and original evidence", "drink comparisons fit classic and whale light and dark themes", "drink comparisons fit 506px and 380px with vertical scrolling", "native reload retains historical known and unknown beverage evidence", "beverage fixtures restore the original paused state", "focus hours split cross-hour Mac and manual time", "retired self-rating slots remain absent with legacy data", "focus today, week and month filters preserve saved data", "focus chart keyboard navigation and accessible hourly source details", "focus empty and sparse histories never invent a typical period", "focus native journal and ratings survive disk save and WebKit reload", "focus navigation preserves active timing and allowance", "focus report fits classic and whale light and dark themes", "focus report and five stacked charts fit 506px and 380px", "focus fixtures restore the original paused state", "four monthly energy state counts, daily median and coverage", "monthly daily details and read-only navigation", "energy navigation latest and retention boundaries", "empty history, skipped days and sparse-sample thresholds", "zero-hour sleep remains a recorded value", "180-day daily history survives native disk and WebKit reload", "energy navigation preserves active timing and budget", "energy reports fit classic and whale light/dark themes", "energy table and five stacked charts at 506px and 380px with vertical scrolling", "energy fixtures restore the original paused state", "zero, 29.999 and 30 second explicit cancellation restores usage, records and rest", "short cancellation commits all corrected native ledgers together", "30.001 second run remains fully recorded", "short cancellation removes all run fragments around excluded system sleep", "short hide keeps timing and default red close cancels explicitly", "deleting a pre-sleep fragment prevents subsequent double refund", "short cancellation during snooze save success and failure keeps ledger consistency", "short cancellation during self-rating save success and failure keeps ledger consistency", "short cancellation survives actual WebKit reload", "cancellation fixtures restore the original paused native state", "single-line five-second rest toast, automatic fade and no timer/history/rest changes", "explicit reminder review and snooze remain available without timeout", "native single-line rest notice fades after five seconds with no controls or state changes", "same native settings shortcut opens, collapses and restores uncommitted draft without restarting timing", "three effective global shortcut menu bindings, preference persistence, disable and invalid-save rollback", "daily first-use form and native start gate", "daily check-in native window geometry", "daily sleep and feeling disk acknowledgment with preserved budget", "same-day native reload without repeated check-in", "manual daily edit and durable save", "native WebKit loading", "506px compact window", "mirrored widget with timer switch below time", "50px clock with 34px task and 13px controls", "native annulus gesture exclusion", "ring adjustment confirmation, cancellation and persistent approval", "manual time adjustment preserves usage and future budget", "immediate truncated time in widget and menu bar", "second-level accounting without synthetic consumption", "empty task start", "system sleep excludes time and wake preserves running intent", "task editing lock", "native finishEditing and window resign save draft", "720px settings sidebar and collapse", "settings close cancels and collapse preserves draft", "920px settings zoom, restore and titlebar drag region", "always-on-top settings and menu synchronization with failure rollback", "settings position reset and timer preservation", "font and size customization", "native preferences bridge", "recent input selection, visible scrollbar and centered committed task", "task activity credit and launcher drag exclusion", "analysis launcher and window controls", "analysis read-only filters and drag exclusions", "analysis preserves active timing", "500-entry Unicode journal and WebKit recovery", "visual and sound reminder defaults, save, rejection and reload", "hide and close controls preserve paused timing", "native JSON persistence", "native save acknowledgment, rejection, rollback and queue recovery", "record deletion confirmation, durable refund and unchanged budget", "refund rejection rollback, retry, duplicate confirmation and native disk atomicity", "exhaustion unlock without automatic start and refund survives WebKit reload", "historical deletion preserves current balance and manual deletion restores full allowance", "refund invalidates confirmed daily sample and preserves independent rest state", "active-record deletion pauses and refunds its full fragment", "refund ACK preserves other concurrently recorded seconds", "manual history draft selection, Escape, cancellation, durable save and source accounting", "independent daily balance, state changes and budget reconciliation", "hourly Mac/manual histogram and refunded record deletion", "WebKit reload recovery", "local state tab contains only daily focus review input", "legacy self-rating preservation and reload", "explicit rest pause, durable reload and no automatic resume", "full four-hour focus budget, focus-only manual entry, native acknowledgment and durable reload", "durable focus lock, zero display, blocked native timer restart and independent rest", "native notice close button and Escape preserve timer and rest state", "modal close buttons cancel without changes and return keyboard focus", "rest banner dismissal and reopening preserve active rest and timer state", "daily forecast module and four-state insufficient-data UI", "daily sample native acknowledgment and privacy-safe disk persistence", "daily sample WebKit reload with locked focus preserved", "four-state forecast application preserves current budget, usage and lock", "durable forecast undo after WebKit reload"], "stateFile": store.url.path])
        } catch { finishTests(["ok": false, "error": error.localizedDescription]) }
    }

    private func finishTests(_ result: [String: Any]) {
        var result = result
        result["executedChecks"] = passedChecks
        result["executedCheckCount"] = passedChecks.count
        guard !quitting else { return }
        quitting = true
        if let data = try? JSONSerialization.data(withJSONObject: result, options: [.prettyPrinted, .sortedKeys]) {
            if let index = arguments.firstIndex(of: backgroundTesting ? "--background-self-test" : "--self-test"), arguments.indices.contains(index + 1), !arguments[index + 1].hasPrefix("--") {
                try? data.write(to: URL(fileURLWithPath: arguments[index + 1]), options: .atomic)
            }
            print(String(data: data, encoding: .utf8)!)
        }
        NSApp.terminate(nil)
    }
}

MainActor.assumeIsolated {
    let application = NSApplication.shared
    let delegate = AppDelegate()
    application.delegate = delegate
    withExtendedLifetime(delegate) { application.run() }
}
