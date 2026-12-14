import AppKit
import Foundation

// This executable is a separate process. It never sends synchronous work to
// Liubai, changes its data, or terminates a process.
private enum Level: String { case good = "正常", note = "提示", warning = "需留意", unknown = "未确认" }
private struct Finding {
    let level: Level
    let title: String
    let detail: String
}
private struct Instance {
    let pid: Int32
    let version: String
    let launchedAt: TimeInterval?
}
private struct Inspection {
    var findings: [Finding] = []
    mutating func add(_ level: Level, _ title: String, _ detail: String) {
        findings.append(Finding(level: level, title: title, detail: detail))
    }
    var warningCount: Int { findings.filter { $0.level == .warning }.count }
    var unknownCount: Int { findings.filter { $0.level == .unknown }.count }
    var summary: String {
        if warningCount > 0 { return "发现 \(warningCount) 项需要留意的情况" }
        if unknownCount > 0 { return "检查完成，\(unknownCount) 项暂时无法确认" }
        return "检查完成，未发现明确异常"
    }
    func report(now: Date = Date(), demo: Bool = false) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "zh_CN")
        formatter.dateFormat = "yyyy-MM-dd HH:mm:ss ZZZZZ"
        let version = Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "1.22"
        var parts = ["留白自检 \(version)\(demo ? " · 示例报告" : "")", "检查时间：\(formatter.string(from: now))", summary,
                     "本报告是一次状态检查；不能据此确定卡死根因。"]
        for item in findings { parts.append("【\(item.level.rawValue)】\(item.title)\n\(item.detail)") }
        parts.append("下一步\n1. 界面刚恢复或系统刚唤醒时，等 30 秒后点“重新检查”。\n2. 若仍卡住，先保存这份报告；尽量从留白菜单正常退出，再重新打开。\n3. 如果正常退出也无响应，由你按 Option + Command + Esc，选中“留白”并强制退出，再打开应用。强制退出可能丢失最后尚未保存的操作。\n4. 不要删除或重置 state.json；若报告提示数据异常，请保留原文件，连同本报告寻求排查。\n5. 若整台 Mac 都变慢，可在“活动监视器”查看 CPU 和内存压力；本工具未采集其他应用信息。")
        parts.append("报告范围\n仅包含留白进程、无内容的响应心跳、数据文件格式与权限、系统版本及容量信息。不含任务名、计时记录、用量、文件正文、账户名或其他应用列表；不联网、不上传、不自动修复或强退。目录可写性仅检查权限，不写入测试文件。")
        return parts.joined(separator: "\n\n") + "\n"
    }
}

private enum Doctor {
    enum ReadFailure: Error { case unavailable, notRegular, tooLarge }
    static let maximumStateBytes = 1_048_576
    static func safeVersion(_ value: String?) -> String {
        guard let value, value.range(of: "^[0-9]{1,4}(\\.[0-9]{1,4}){1,3}$", options: .regularExpression) != nil else { return "未知版本" }
        return value
    }
    static func instances() -> [Instance] {
        NSWorkspace.shared.runningApplications.filter { $0.bundleIdentifier == "local.liubai.attention" }.map {
            Instance(pid: $0.processIdentifier,
                     version: safeVersion($0.bundleURL.flatMap { Bundle(url: $0)?.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String }),
                     launchedAt: $0.launchDate?.timeIntervalSince1970)
        }.sorted { $0.pid < $1.pid }
    }
    static func boundedData(_ url: URL, maximum: Int) throws -> Data {
        // Nonblocking open + descriptor validation avoids hanging on a FIFO or
        // racing a path replacement between metadata lookup and the read.
        let descriptor = open(url.path, O_RDONLY | O_NONBLOCK | O_NOFOLLOW)
        guard descriptor >= 0 else { throw ReadFailure.unavailable }
        var metadata = stat()
        guard fstat(descriptor, &metadata) == 0 else {
            close(descriptor)
            throw ReadFailure.unavailable
        }
        guard (metadata.st_mode & S_IFMT) == S_IFREG else { close(descriptor); throw ReadFailure.notRegular }
        guard metadata.st_size <= maximum else { close(descriptor); throw ReadFailure.tooLarge }
        let handle = FileHandle(fileDescriptor: descriptor, closeOnDealloc: true)
        defer { try? handle.close() }
        return try handle.read(upToCount: maximum + 1) ?? Data()
    }
    static func heartbeat(_ instance: Instance, data: Data?, now: TimeInterval, into result: inout Inspection) {
        var label = "实例 \(instance.pid) · 应用文件 \(safeVersion(instance.version))"
        guard let data, data.count <= 16_384,
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              object["schema"] as? Int == 1, object["pid"] as? Int == Int(instance.pid),
              let started = object["startedAt"] as? Double, started.isFinite,
              let written = object["writtenAt"] as? Double, written.isFinite,
              let main = object["mainHeartbeatAt"] as? Double, main.isFinite,
              let sleeping = object["sleeping"] as? Bool,
              let ready = object["webReady"] as? Bool,
              started <= now + 5, written <= now + 5, main <= now + 5,
              started >= (instance.launchedAt ?? started) - 10 else {
            result.add(.unknown, label, "没有可核验的响应心跳。旧版尚不支持此检查，或心跳暂时不可读；这不等于应用卡死。")
            return
        }
        let heartbeatVersion = safeVersion(object["version"] as? String)
        if heartbeatVersion != "未知版本" { label = "实例 \(instance.pid) · 运行版本 \(heartbeatVersion)" }
        let wake = object["wakeAt"] as? Double
        let inGrace = now - started < 30 || (wake.map { $0.isFinite && $0 <= now + 5 && now - $0 < 30 } ?? false)
        if sleeping {
            result.add(.note, label + " · 系统睡眠边界", "最近记录为系统睡眠状态；睡眠期间心跳停止是正常的，旧记录不能用于判断当前是否卡死。唤醒后等 30 秒再检查。")
        } else if now - written > 20 {
            result.add(inGrace ? .note : .warning, label + " · 心跳文件", inGrace ? "刚启动或唤醒，响应记录尚在恢复；请等待 30 秒再检查。" : "响应记录已超过 20 秒未更新，应用可能整体停滞或无法写入缓存；这不是确定的卡死结论。")
        } else if inGrace {
            result.add(.note, label + " · 响应恢复", "刚启动或唤醒，处于 30 秒观察期；请稍后重新检查。")
        } else {
            result.add(now - main > 20 ? .warning : .good, label + " · 主程序响应",
                       now - main > 20 ? "主事件循环超过 20 秒没有更新；主程序可能无响应。先保存报告，再尝试正常退出。" : "主事件循环在最近 20 秒内有响应。")
            if !ready {
                result.add(.warning, label + " · 界面加载", "界面尚未报告加载完成；可能仍在加载或恢复。等待片刻后复查。")
            } else if let web = object["webHeartbeatAt"] as? Double, web.isFinite, web <= now + 5 {
                result.add(now - web > 20 ? .warning : .good, label + " · 界面响应",
                           now - web > 20 ? "界面脚本超过 20 秒没有回应；界面可能卡住。主程序仍响应时可先从菜单正常退出。" : "界面脚本在最近 20 秒内成功回应。")
            } else {
                result.add(.unknown, label + " · 界面响应", "暂时没有有效的界面回应记录；请稍后重新检查。")
            }
        }
        if object["saveStatus"] as? String == "failed" {
            result.add(.warning, label + " · 最近保存", "最近一次本地保存失败；未确认的操作可能尚未保存。请保留现有数据，检查磁盘与目录权限。")
        }
        if let terminations = object["webTerminations"] as? Int, terminations > 0 {
            result.add(.note, label + " · 界面进程恢复", "本次运行记录到 \(min(terminations, 9999)) 次界面进程终止。应用已尝试重新加载；次数本身不能确定原因。")
        }
    }
    static func inspectState(_ url: URL, into result: inout Inspection) {
        let fm = FileManager.default
        guard fm.fileExists(atPath: url.path) else {
            result.add(.note, "本地数据文件", "尚未找到数据文件；首次运行或尚未保存时属于正常情况。若此前已有记录，请保留当前环境继续排查。")
            return
        }
        do {
            let data = try boundedData(url, maximum: maximumStateBytes)
            guard data.count <= maximumStateBytes,
                  let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let privateContent = object["privateContent"] as? [String: Any],
                  privateContent["timer"] is [String: Any] else {
                result.add(.warning, "本地数据格式", "文件不能通过基础 JSON 与计时结构检查。未修改文件；请保留原文件，进一步排查。")
                return
            }
            result.add(.good, "本地数据格式", "文件可读，大小在保存上限内，基础 JSON 与计时结构可识别；未核验每条记录的业务含义。")
            if !fm.isWritableFile(atPath: url.path) {
                result.add(.warning, "本地数据权限", "现有数据文件显示为不可写；后续保存可能失败。")
            }
        } catch ReadFailure.tooLarge {
            result.add(.warning, "本地数据文件", "文件超过应用的 1 MiB 保存上限；未读取内容。请勿删除原文件。")
        } catch ReadFailure.notRegular {
            result.add(.warning, "本地数据文件", "保存位置不是普通文件；未读取内容。请保留现状排查。")
        } catch {
            result.add(.warning, "本地数据文件", "无法读取文件或其属性。可能涉及权限或磁盘问题；未修改原文件。")
        }
    }
    static func inspect(instances: [Instance], stateURL: URL, healthDirectory: URL, now: Date = Date(), system: Bool = true) -> Inspection {
        var result = Inspection()
        if instances.isEmpty {
            result.add(.note, "留白运行状态", "没有发现正在运行的留白。可先正常打开应用，再重新检查；未运行不属于卡死。")
        } else {
            result.add(instances.count > 1 ? .warning : .good, "留白运行状态", instances.count > 1 ? "发现 \(instances.count) 个留白实例，可能存在旧版本同时运行或快捷键冲突。请逐个正常退出不需要的实例。" : "发现 1 个正在运行的留白实例。")
            for instance in instances {
                let url = healthDirectory.appendingPathComponent("health-\(instance.pid).json")
                heartbeat(instance, data: try? boundedData(url, maximum: 16_384), now: now.timeIntervalSince1970, into: &result)
            }
        }
        inspectState(stateURL, into: &result)
        let fm = FileManager.default
        var parent = stateURL.deletingLastPathComponent()
        var needsCreation = false
        while !fm.fileExists(atPath: parent.path), parent.path != "/" {
            needsCreation = true
            parent.deleteLastPathComponent()
        }
        let readable = fm.isReadableFile(atPath: parent.path), writable = fm.isWritableFile(atPath: parent.path)
        let isDirectory = (try? parent.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true
        result.add(readable && writable && isDirectory ? .good : .warning, "数据目录权限", !isDirectory ? "预期的数据目录或上级位置不是文件夹，保存可能失败。未修改现状。" : readable && writable ? (needsCreation ? "上级目录显示可读写；数据目录尚待应用首次保存时创建。未执行写入测试。" : "数据目录显示可读写。未执行写入测试，实际保存仍可能受磁盘等因素影响。") : "数据目录或现有上级目录显示不可读写，保存可能受影响。未修改权限。")
        if system {
            let os = ProcessInfo.processInfo.operatingSystemVersion
            #if arch(arm64)
            let architecture = "Apple Silicon（arm64）"
            #else
            let architecture = "Intel（x86_64）"
            #endif
            result.add(.note, "系统环境", "macOS \(os.majorVersion).\(os.minorVersion).\(os.patchVersion)；\(architecture)。")
            let ram = Double(ProcessInfo.processInfo.physicalMemory) / 1_073_741_824
            result.add(.note, "内存容量", String(format: "物理内存 %.1f GiB。容量不能代表当前内存压力；本工具未采集其他应用的内存使用。", ram))
            if let attributes = try? fm.attributesOfFileSystem(forPath: parent.path), let free = attributes[.systemFreeSize] as? NSNumber {
                let gib = free.doubleValue / 1_073_741_824
                result.add(gib < 1 ? .warning : .good, "数据所在磁盘", String(format: "当前可用空间约 %.1f GiB。", gib) + (gib < 1 ? "可用空间不足 1 GiB，保存或系统运行可能受影响。" : "此容量检查不能排除磁盘故障。"))
            } else { result.add(.unknown, "磁盘空间", "无法取得数据所在磁盘的剩余空间。") }
        }
        return result
    }
    static func actual(instances: [Instance]) -> Inspection {
        let fm = FileManager.default
        let support = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        let caches = fm.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        return inspect(instances: instances, stateURL: support.appendingPathComponent("留白/state.json"), healthDirectory: caches.appendingPathComponent("local.liubai.attention"))
    }
    static func demo() -> Inspection {
        var result = Inspection()
        result.add(.good, "留白运行状态", "发现 1 个正在运行的留白实例。")
        result.add(.good, "示例实例 · 主程序响应", "主事件循环在最近 20 秒内有响应。")
        result.add(.warning, "示例实例 · 界面响应", "界面脚本超过 20 秒没有回应；界面可能卡住。主程序仍响应时可先从菜单正常退出。")
        result.add(.good, "本地数据格式", "文件可读，基础 JSON 与计时结构可识别。")
        result.add(.good, "数据目录权限", "数据目录显示可读写。未执行写入测试。")
        result.add(.note, "示例说明", "这份报告只使用演示数据，没有读取实际任务或设备状态。")
        return result
    }
}

// NSWindow normally supplies the background behind its transparent content
// view. Draw it in the view as well so native view snapshots preserve the same
// readable background as the on-screen window, including dark appearance.
private final class DoctorContentView: NSView {
    override var isOpaque: Bool { true }
    override func draw(_ dirtyRect: NSRect) {
        NSColor.windowBackgroundColor.setFill()
        dirtyRect.fill()
    }
}

private final class DoctorApp: NSObject, NSApplicationDelegate {
    private var window: NSWindow!
    private var textView: NSTextView!
    private var summary: NSTextField!
    private var refresh: NSButton!
    private var save: NSButton!
    private var currentReport = ""
    private var saving = false
    private let arguments = ProcessInfo.processInfo.arguments
    private var demo: Bool { arguments.contains("--demo") }
    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        let menu = NSMenu(), root = NSMenuItem(), appMenu = NSMenu()
        appMenu.addItem(withTitle: "退出留白自检", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        root.submenu = appMenu; menu.addItem(root); NSApp.mainMenu = menu
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 760, height: 650), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = demo ? "留白自检 · 示例" : "留白自检"
        window.minSize = NSSize(width: 660, height: 500)
        window.isReleasedWhenClosed = false
        if demo { window.appearance = NSAppearance(named: .aqua) }
        window.contentView = DoctorContentView(frame: NSRect(x: 0, y: 0, width: 760, height: 650))
        let content = window.contentView!
        let title = NSTextField(labelWithString: "卡住时，先看看发生了什么")
        title.font = .systemFont(ofSize: 24, weight: .semibold)
        title.translatesAutoresizingMaskIntoConstraints = false
        summary = NSTextField(labelWithString: "正在检查…")
        summary.font = .systemFont(ofSize: 14, weight: .medium)
        summary.translatesAutoresizingMaskIntoConstraints = false
        let privacy = NSTextField(labelWithString: "独立运行 · 不改动计时记录 · 报告由你决定是否保存和分享")
        privacy.font = .systemFont(ofSize: 12)
        privacy.textColor = .secondaryLabelColor
        privacy.translatesAutoresizingMaskIntoConstraints = false
        let scroll = NSScrollView()
        scroll.hasVerticalScroller = true
        scroll.borderType = .bezelBorder
        scroll.translatesAutoresizingMaskIntoConstraints = false
        textView = NSTextView(frame: NSRect(x: 0, y: 0, width: 700, height: 480))
        textView.isEditable = false
        textView.isSelectable = true
        textView.isRichText = false
        textView.font = .systemFont(ofSize: 13)
        textView.textContainerInset = NSSize(width: 16, height: 16)
        textView.autoresizingMask = [.width]
        textView.isVerticallyResizable = true
        textView.isHorizontallyResizable = false
        textView.textContainer?.widthTracksTextView = true
        textView.minSize = NSSize(width: 0, height: 0)
        textView.maxSize = NSSize(width: CGFloat.greatestFiniteMagnitude, height: CGFloat.greatestFiniteMagnitude)
        scroll.documentView = textView
        refresh = NSButton(title: "重新检查", target: self, action: #selector(runInspection))
        save = NSButton(title: "保存报告…", target: self, action: #selector(saveReport))
        save.keyEquivalent = "s"; save.keyEquivalentModifierMask = .command
        let close = NSButton(title: "关闭", target: self, action: #selector(closeWindow))
        for button in [refresh!, save!, close] { button.bezelStyle = .rounded; button.translatesAutoresizingMaskIntoConstraints = false }
        for view in [title, summary!, privacy, scroll, refresh!, save!, close] { content.addSubview(view) }
        NSLayoutConstraint.activate([
            title.topAnchor.constraint(equalTo: content.topAnchor, constant: 24), title.leadingAnchor.constraint(equalTo: content.leadingAnchor, constant: 24),
            summary.topAnchor.constraint(equalTo: title.bottomAnchor, constant: 10), summary.leadingAnchor.constraint(equalTo: title.leadingAnchor),
            privacy.topAnchor.constraint(equalTo: summary.bottomAnchor, constant: 8), privacy.leadingAnchor.constraint(equalTo: title.leadingAnchor),
            scroll.topAnchor.constraint(equalTo: privacy.bottomAnchor, constant: 20), scroll.leadingAnchor.constraint(equalTo: title.leadingAnchor), scroll.trailingAnchor.constraint(equalTo: content.trailingAnchor, constant: -24),
            scroll.bottomAnchor.constraint(equalTo: refresh.topAnchor, constant: -18), refresh.leadingAnchor.constraint(equalTo: title.leadingAnchor), refresh.bottomAnchor.constraint(equalTo: content.bottomAnchor, constant: -18),
            save.leadingAnchor.constraint(equalTo: refresh.trailingAnchor, constant: 12), save.centerYAnchor.constraint(equalTo: refresh.centerYAnchor), close.trailingAnchor.constraint(equalTo: scroll.trailingAnchor), close.centerYAnchor.constraint(equalTo: refresh.centerYAnchor)
        ])
        window.center(); window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true)
        runInspection()
    }
    @objc private func closeWindow() { NSApp.terminate(nil) }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    @objc private func runInspection() {
        refresh.isEnabled = false; save.isEnabled = false; summary.stringValue = "正在检查…"
        let isDemo = demo, instances = isDemo ? [] : Doctor.instances()
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            let result = isDemo ? Doctor.demo() : Doctor.actual(instances: instances)
            let report = result.report(demo: isDemo)
            DispatchQueue.main.async {
                guard let self else { return }
                self.summary.stringValue = result.summary
                self.summary.textColor = result.warningCount > 0 ? .systemOrange : .labelColor
                self.currentReport = report
                self.textView.string = report
                self.textView.scrollToBeginningOfDocument(nil)
                self.refresh.isEnabled = true; self.save.isEnabled = !self.saving
                if isDemo, let index = self.arguments.firstIndex(of: "--screenshot"), self.arguments.indices.contains(index + 1) {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.4) {
                        self.capture(to: URL(fileURLWithPath: self.arguments[index + 1]))
                    }
                }
            }
        }
    }
    @objc private func saveReport() {
        guard !saving else { return }
        let panel = NSSavePanel()
        panel.title = "保存留白自检报告"
        panel.nameFieldStringValue = "留白自检报告.txt"
        panel.canCreateDirectories = true
        panel.beginSheetModal(for: window) { [weak self] response in
            guard response == .OK, let url = panel.url, let self else { return }
            let report = self.currentReport
            self.saving = true; self.save.isEnabled = false
            DispatchQueue.global(qos: .utility).async { [weak self] in
                let succeeded: Bool
                do { try report.write(to: url, atomically: true, encoding: .utf8); succeeded = true }
                catch { succeeded = false }
                DispatchQueue.main.async {
                    guard let self else { return }
                    self.saving = false; self.save.isEnabled = self.refresh.isEnabled
                    if !succeeded {
                        let alert = NSAlert(); alert.messageText = "报告未能保存"; alert.informativeText = "请选择一个可写的位置重试。"; alert.beginSheetModal(for: self.window)
                    }
                }
            }
        }
    }
    private func capture(to url: URL) {
        window.contentView?.layoutSubtreeIfNeeded()
        window.displayIfNeeded()
        guard let content = window.contentView, let bitmap = content.bitmapImageRepForCachingDisplay(in: content.bounds) else { exit(1) }
        content.cacheDisplay(in: content.bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]) else { exit(1) }
        do { try png.write(to: url, options: .atomic) } catch { exit(1) }
        NSApp.terminate(nil)
    }
}

private func selfTest() throws {
    let directory = FileManager.default.temporaryDirectory.appendingPathComponent("liubai-doctor-tests-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: directory) }
    let stateURL = directory.appendingPathComponent("state.json"), heartbeatURL = directory.appendingPathComponent("health-42.json")
    let now: Double = 1_800_000_000
    let instance = Instance(pid: 42, version: "1.22", launchedAt: now - 100)
    var checks: [String] = []
    func check(_ value: @autoclosure () throws -> Bool, _ name: String) throws {
        guard try value() else { throw NSError(domain: "LiubaiDoctorTests", code: 1, userInfo: [NSLocalizedDescriptionKey: name]) }
        checks.append(name)
    }
    func json(_ value: Any, _ url: URL) throws { try JSONSerialization.data(withJSONObject: value).write(to: url) }
    let healthy: [String: Any] = ["schema": 1, "pid": 42, "version": "1.22", "startedAt": now - 100, "writtenAt": now - 1, "mainHeartbeatAt": now - 1, "webHeartbeatAt": now - 1, "webReady": true, "sleeping": false, "saveStatus": "ok", "webTerminations": 0]
    func run(_ heartbeat: [String: Any]? = healthy, instances: [Instance]? = nil) throws -> Inspection {
        if let heartbeat { try json(heartbeat, heartbeatURL) } else { try? FileManager.default.removeItem(at: heartbeatURL) }
        return Doctor.inspect(instances: instances ?? [instance], stateURL: stateURL, healthDirectory: directory, now: Date(timeIntervalSince1970: now), system: false)
    }
    try json(["privateContent": ["timer": ["task": "PRIVATE_TASK_NEVER_EXPORT", "focusUsedSeconds": 123456.789], "journal": ["secret": "PRIVATE_JOURNAL_NEVER_EXPORT"]]], stateURL)
    let before = try Data(contentsOf: stateURL)
    let normal = try run()
    try check(normal.warningCount == 0 && normal.unknownCount == 0, "healthy native and Web heartbeat")
    let report = normal.report()
    try check(!report.contains("PRIVATE_") && !report.contains("123456") && !report.contains(directory.path) && !report.contains(NSUserName()), "report excludes task, usage, private paths and account")
    var changed = healthy; changed["mainHeartbeatAt"] = now - 40
    try check(try run(changed).findings.contains { $0.level == .warning && $0.title.contains("主程序响应") }, "main loop stall")
    changed = healthy; changed["webHeartbeatAt"] = now - 40
    try check(try run(changed).findings.contains { $0.level == .warning && $0.title.contains("界面响应") }, "Web loop stall")
    changed = healthy; changed["writtenAt"] = now - 50
    try check(try run(changed).findings.contains { $0.level == .warning && $0.title.contains("心跳文件") }, "whole process or cache write stall")
    changed = healthy; changed["webReady"] = false
    try check(try run(changed).findings.contains { $0.level == .warning && $0.title.contains("界面加载") }, "Web not ready outside grace period")
    changed = healthy; changed["mainHeartbeatAt"] = now - 40; changed["webHeartbeatAt"] = now - 40; changed["sleeping"] = true
    try check(try run(changed).warningCount == 0, "sleep boundary does not label stale loops as hung")
    changed["writtenAt"] = now - 600; changed["mainHeartbeatAt"] = now - 600; changed["webHeartbeatAt"] = now - 600
    try check(try run(changed).warningCount == 0, "long sleep with stale file and loops is not a hang")
    changed["sleeping"] = false; changed["wakeAt"] = now - 2
    try check(try run(changed).warningCount == 0, "wake grace period")
    changed = healthy; changed["startedAt"] = now - 2
    try check(try run(changed, instances: [Instance(pid: 42, version: "1.22", launchedAt: now - 2)]).warningCount == 0, "startup grace period")
    try check(try run(healthy, instances: [Instance(pid: 42, version: "1.22", launchedAt: now - 500)]).unknownCount == 0, "slow startup remains diagnosable")
    try check(try run(healthy, instances: [Instance(pid: 42, version: "1.23", launchedAt: now - 100)]).findings.contains { $0.title.contains("运行版本 1.22") }, "heartbeat version identifies process after bundle upgrade")
    try check(try run(nil).unknownCount == 1, "legacy or unreadable heartbeat is unknown")
    changed = healthy; changed["startedAt"] = now - 500
    try check(try run(changed).unknownCount == 1, "PID reuse rejects old launch heartbeat")
    changed = healthy; changed["mainHeartbeatAt"] = now + 600
    try check(try run(changed).unknownCount == 1, "future timestamps are not healthy")
    changed = healthy; changed["schema"] = 900
    try check(try run(changed).unknownCount == 1, "unsupported heartbeat schema")
    changed = healthy; changed["saveStatus"] = "failed"; changed["webTerminations"] = 2
    try check(try run(changed).findings.contains { $0.level == .warning && $0.title.contains("最近保存") }, "failed save is reported without details")
    try check(try run(instances: [instance, Instance(pid: 43, version: "1.21", launchedAt: now - 100)]).findings.contains { $0.level == .warning && $0.title == "留白运行状态" }, "multiple instances")
    try check(try run(instances: []).warningCount == 0, "not running is not a hang")
    try check(try Data(contentsOf: stateURL) == before, "inspection leaves personal data byte-identical")
    try Data("not json PRIVATE_SECRET".utf8).write(to: stateURL)
    try check(try run().findings.contains { $0.level == .warning && $0.title == "本地数据格式" }, "malformed JSON")
    try json(["privateContent": ["timer": "wrong type"]], stateURL)
    try check(try run().findings.contains { $0.level == .warning && $0.title == "本地数据格式" }, "unexpected state structure")
    try Data(repeating: 65, count: Doctor.maximumStateBytes + 1).write(to: stateURL)
    try check(try run().findings.contains { $0.level == .warning && $0.detail.contains("1 MiB") }, "oversized file is bounded")
    try FileManager.default.removeItem(at: stateURL)
    try check(try run().warningCount == 0, "first run missing data is not corruption")
    try FileManager.default.createDirectory(at: stateURL, withIntermediateDirectories: false)
    try check(try run().findings.contains { $0.level == .warning && $0.detail.contains("不是普通文件") }, "non-file state rejected")
    try check(Doctor.safeVersion("PRIVATE_TASK") == "未知版本", "version text is allowlisted")
    try Data("bad JSON PRIVATE_SECRET".utf8).write(to: heartbeatURL)
    let corrupt = Doctor.inspect(instances: [instance], stateURL: stateURL, healthDirectory: directory, now: Date(timeIntervalSince1970: now), system: false)
    try check(corrupt.unknownCount == 1 && !corrupt.report().contains("PRIVATE_SECRET"), "malformed heartbeat does not leak contents")
    try Data(repeating: 65, count: 16_385).write(to: heartbeatURL)
    try check(Doctor.inspect(instances: [instance], stateURL: stateURL, healthDirectory: directory, now: Date(timeIntervalSince1970: now), system: false).unknownCount == 1, "oversized heartbeat is bounded")
    try FileManager.default.removeItem(at: heartbeatURL)
    try check(mkfifo(heartbeatURL.path, 0o600) == 0, "FIFO fixture created")
    try check(Doctor.inspect(instances: [instance], stateURL: stateURL, healthDirectory: directory, now: Date(timeIntervalSince1970: now), system: false).unknownCount == 1, "FIFO heartbeat does not block inspection")
    let fakeDirectory = directory.appendingPathComponent("not-a-directory")
    try Data().write(to: fakeDirectory)
    try check(Doctor.inspect(instances: [], stateURL: fakeDirectory.appendingPathComponent("state.json"), healthDirectory: directory, system: false).findings.contains { $0.level == .warning && $0.title == "数据目录权限" }, "ordinary file is not a valid data directory")
    let output: [String: Any] = ["ok": true, "checks": checks]
    print(String(data: try JSONSerialization.data(withJSONObject: output, options: [.prettyPrinted, .sortedKeys]), encoding: .utf8)!)
}

let arguments = ProcessInfo.processInfo.arguments
if arguments.contains("--self-test") {
    do { try selfTest() } catch { fputs("自检测试失败：\(error.localizedDescription)\n", stderr); exit(1) }
} else if let index = arguments.firstIndex(of: "--report") {
    guard arguments.indices.contains(index + 1), !arguments[index + 1].hasPrefix("--") else { fputs("用法：--report <报告文件路径>\n", stderr); exit(2) }
    let result = arguments.contains("--demo") ? Doctor.demo() : Doctor.actual(instances: Doctor.instances())
    do { try result.report(demo: arguments.contains("--demo")).write(toFile: arguments[index + 1], atomically: true, encoding: .utf8) }
    catch { fputs("报告无法写入指定位置。\n", stderr); exit(1) }
    print(result.summary)
} else {
    if arguments.contains("--screenshot") && !arguments.contains("--demo") { fputs("截图仅支持 --demo 示例模式。\n", stderr); exit(2) }
    let application = NSApplication.shared
    let delegate = DoctorApp()
    application.delegate = delegate
    withExtendedLifetime(delegate) { application.run() }
}
