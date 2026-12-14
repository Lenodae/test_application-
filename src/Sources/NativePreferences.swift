import AppKit
import Carbon
import ServiceManagement

enum PreferenceError: LocalizedError {
    case invalidShortcut, invalidPreference, shortcutUnavailable(String), login(String)
    var errorDescription: String? {
        switch self {
        case .invalidShortcut: return "请选择列表中的快捷键。"
        case .invalidPreference: return "设置格式不正确，请重试。"
        case .shortcutUnavailable(let reason): return reason
        case .login(let reason): return "自动启动未能保存：\(reason)"
        }
    }
}

/// The registration layer and both menus use the same key definitions.
struct ShortcutDefinition {
    let value: String
    let keyCode: UInt32
    let keyEquivalent: String
    let display: String
    var modifiers: NSEvent.ModifierFlags { [.control, .option] }
    var carbonModifiers: UInt32 { UInt32(controlKey | optionKey) }

    static let defaults = ["ctrl-alt-space", "ctrl-alt-return", "ctrl-alt-comma"]
    static let preferenceKeys = ["widgetShortcut", "timerShortcut", "settingsShortcut"]
    static let actionTitles = ["显示／隐藏小组件", "开始／暂停计时", "打开／收起设置"]
    static let allowedValues = [
        ["none", "ctrl-alt-space", "ctrl-alt-l"],
        ["none", "ctrl-alt-return", "ctrl-alt-t"],
        ["none", "ctrl-alt-comma", "ctrl-alt-s"]
    ]
    private static let definitions: [ShortcutDefinition] = [
        .init(value: "ctrl-alt-space", keyCode: 49, keyEquivalent: " ", display: "Control + Option + 空格"),
        .init(value: "ctrl-alt-l", keyCode: 37, keyEquivalent: "l", display: "Control + Option + L"),
        .init(value: "ctrl-alt-return", keyCode: 36, keyEquivalent: "\r", display: "Control + Option + 回车"),
        .init(value: "ctrl-alt-t", keyCode: 17, keyEquivalent: "t", display: "Control + Option + T"),
        .init(value: "ctrl-alt-comma", keyCode: 43, keyEquivalent: ",", display: "Control + Option + 逗号"),
        .init(value: "ctrl-alt-s", keyCode: 1, keyEquivalent: "s", display: "Control + Option + S")
    ]
    static func definition(for value: String) -> ShortcutDefinition? {
        definitions.first { $0.value == value }
    }
}

/// Injectable registration boundary; production still uses Carbon's global hot keys.
struct ShortcutRegistrationBackend {
    var register: (_ keyCode: UInt32, _ modifiers: UInt32, _ identifier: UInt32) throws -> EventHotKeyRef
    var unregister: (EventHotKeyRef) -> Void
}

@MainActor
final class GlobalShortcuts {
    private struct Registration {
        let value: String
        let ref: EventHotKeyRef
    }
    private var handler: EventHandlerRef?
    private var handlerStatus: OSStatus = noErr
    private let backend: ShortcutRegistrationBackend?
    private var registrations: [Int: Registration] = [:]
    var onPress: ((UInt32) -> Void)?
    var registeredValues: [String] { ShortcutDefinition.defaults.indices.map { registrations[$0]?.value ?? "none" } }

    init(backend: ShortcutRegistrationBackend? = nil) {
        self.backend = backend
        guard backend == nil else { return }
        var eventType = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        handlerStatus = InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var identifier = EventHotKeyID()
            let status = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil, MemoryLayout<EventHotKeyID>.size, nil, &identifier)
            guard status == noErr, identifier.signature == 0x4C424149 else { return OSStatus(eventNotHandledErr) }
            MainActor.assumeIsolated {
                Unmanaged<GlobalShortcuts>.fromOpaque(context).takeUnretainedValue().onPress?(identifier.id)
            }
            return noErr
        }, 1, &eventType, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }

    deinit {
        if let handler { RemoveEventHandler(handler) }
        for item in registrations.values {
            if let backend { backend.unregister(item.ref) }
            else { UnregisterEventHotKey(item.ref) }
        }
    }

    static func validate(_ values: [String]) throws {
        guard values.count == ShortcutDefinition.allowedValues.count,
              values.enumerated().allSatisfy({ ShortcutDefinition.allowedValues[$0.offset].contains($0.element) }) else { throw PreferenceError.invalidShortcut }
    }

    /// Keep each available shortcut at launch, even if the other one conflicts.
    func configureAvailable(_ values: [String]) throws {
        try Self.validate(values)
        var errors: [String] = []
        for (index, value) in values.enumerated() {
            guard value != (registrations[index]?.value ?? "none") else { continue }
            do {
                let next = value == "none" ? nil : try register(value, index: index)
                if let previous = registrations[index] { unregister(previous.ref) }
                registrations[index] = next
            } catch { errors.append(error.localizedDescription) }
        }
        if !errors.isEmpty { throw PreferenceError.shortcutUnavailable(errors.joined(separator: "\n")) }
    }

    /// Reserve replacements before releasing working keys. A failure in either
    /// registration or the related preference update leaves the old keys intact.
    func configure(_ values: [String], beforeCommit: () throws -> Void = {}) throws {
        try Self.validate(values)
        var staged: [Int: Registration] = [:]
        do {
            for (index, value) in values.enumerated()
                where value != "none" && value != registrations[index]?.value {
                staged[index] = try register(value, index: index)
            }
            try beforeCommit()
        } catch {
            for item in staged.values { unregister(item.ref) }
            throw error
        }
        for (index, value) in values.enumerated() {
            guard value != (registrations[index]?.value ?? "none") else { continue }
            if let previous = registrations[index] { unregister(previous.ref) }
            registrations[index] = staged[index]
        }
    }

    private func register(_ value: String, index: Int) throws -> Registration {
        let definition = ShortcutDefinition.definition(for: value)
        let action = ShortcutDefinition.actionTitles[index]
        do {
            guard let definition else { throw PreferenceError.invalidShortcut }
            let ref: EventHotKeyRef
            if let backend { ref = try backend.register(definition.keyCode, definition.carbonModifiers, UInt32(index + 1)) }
            else {
                guard handlerStatus == noErr, handler != nil else {
                    throw PreferenceError.shortcutUnavailable("全局快捷键监听未能启动（系统错误 \(handlerStatus)）。")
                }
                var registered: EventHotKeyRef?
                // Non-exclusive registration can report success while an exclusive
                // registrant silently receives every event. Request exclusivity so
                // conflicts are reported instead of displaying an unusable setting.
                let status = RegisterEventHotKey(definition.keyCode, definition.carbonModifiers, EventHotKeyID(signature: 0x4C424149, id: UInt32(index + 1)), GetApplicationEventTarget(), OptionBits(kEventHotKeyExclusive), &registered)
                guard status == noErr, let registered else {
                    let reason = status == eventHotKeyExistsErr ? "组合已被其他应用占用，请换一个。" : "注册失败（系统错误 \(status)），请重试或换一个组合。"
                    throw PreferenceError.shortcutUnavailable(reason)
                }
                ref = registered
            }
            return Registration(value: value, ref: ref)
        } catch {
            throw PreferenceError.shortcutUnavailable("\(action)（\(definition?.display ?? value)）：\(error.localizedDescription)")
        }
    }

    private func unregister(_ ref: EventHotKeyRef) {
        if let backend { backend.unregister(ref) }
        else { UnregisterEventHotKey(ref) }
    }
}

@MainActor
final class NativePreferences {
    private let defaults: UserDefaults
    private let testing: Bool
    private let usesSystemShortcuts: Bool
    private let shortcuts: GlobalShortcuts
    private let testPersistenceURL: URL?
    private var stored: [String: Any]
    private var shortcutError = ""
    private(set) var alwaysOnTop: Bool
    init(defaults: UserDefaults, testing: Bool, shortcuts: GlobalShortcuts, testPersistenceURL: URL? = nil, registerShortcutsWhileTesting: Bool = false) {
        self.defaults = defaults
        self.testing = testing
        self.usesSystemShortcuts = !testing || registerShortcutsWhileTesting
        self.shortcuts = shortcuts
        self.testPersistenceURL = testing ? testPersistenceURL : nil
        let testData = testing ? testPersistenceURL.flatMap { try? Data(contentsOf: $0) } : nil
        let testState = testData.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
        stored = testing ? testState?["preferences"] as? [String: Any] ?? [:] : defaults.dictionary(forKey: "nativePreferences") ?? [:]
        alwaysOnTop = testing ? testState?["pinned"] as? Bool ?? true : defaults.object(forKey: "pinned") as? Bool ?? true
        if usesSystemShortcuts {
            do { try shortcuts.configureAvailable(shortcutValues) }
            catch { shortcutError = error.localizedDescription }
        }
    }
    private var shortcutValues: [String] {
        ShortcutDefinition.preferenceKeys.enumerated().map { stored[$0.element] as? String ?? ShortcutDefinition.defaults[$0.offset] }
    }
    var closeBehavior: String { stored["closeBehavior"] as? String == "hide" ? "hide" : "pause" }
    var showOnLaunch: Bool { stored["showOnLaunch"] as? Bool ?? true }
    var visualReminder: Bool { stored["visualReminder"] as? Bool ?? true }
    var soundReminder: Bool { stored["soundReminder"] as? Bool ?? false }
    var value: [String: Any] {
        let effective = usesSystemShortcuts ? shortcuts.registeredValues : shortcutValues
        let status = testing ? SMAppService.Status.notRegistered : SMAppService.mainApp.status
        let state: String
        switch status {
        case .enabled: state = "enabled"
        case .requiresApproval: state = "requiresApproval"
        case .notFound: state = "notFound"
        default: state = "disabled"
        }
        return ["launchAtLogin": status == .enabled || status == .requiresApproval,
                "showOnLaunch": showOnLaunch, "alwaysOnTop": alwaysOnTop,
                "visualReminder": visualReminder, "soundReminder": soundReminder, "closeBehavior": closeBehavior,
                "widgetShortcut": shortcutValues[0], "timerShortcut": shortcutValues[1], "settingsShortcut": shortcutValues[2],
                "effectiveWidgetShortcut": effective[0], "effectiveTimerShortcut": effective[1], "effectiveSettingsShortcut": effective[2],
                "loginStatus": state, "error": shortcutError]
    }
    var scriptValue: String {
        let data = try! JSONSerialization.data(withJSONObject: value, options: [.sortedKeys])
        return String(data: data, encoding: .utf8)!
    }

    func apply(_ candidate: [String: Any]) throws -> [String: Any] {
        let selected = [candidate["widgetShortcut"] as? String ?? "", candidate["timerShortcut"] as? String ?? "",
                        candidate["settingsShortcut"] == nil ? shortcutValues[2] : candidate["settingsShortcut"] as? String ?? ""]
        try GlobalShortcuts.validate(selected)
        guard let show = candidate["showOnLaunch"] as? Bool, let login = candidate["launchAtLogin"] as? Bool else { throw PreferenceError.invalidShortcut }
        for key in ["alwaysOnTop", "visualReminder", "soundReminder"] {
            if candidate[key] != nil && !(candidate[key] is Bool) { throw PreferenceError.invalidPreference }
        }
        if let close = candidate["closeBehavior"], !(close is String && ["pause", "hide"].contains(close as! String)) {
            throw PreferenceError.invalidPreference
        }
        let nextCloseBehavior = candidate["closeBehavior"] as? String ?? closeBehavior
        let nextPinned = candidate["alwaysOnTop"] as? Bool ?? alwaysOnTop
        let nextVisual = candidate["visualReminder"] as? Bool ?? visualReminder
        let nextSound = candidate["soundReminder"] as? Bool ?? soundReminder
        let updateLogin = {
            do {
                if !self.testing {
                    let status = SMAppService.mainApp.status
                    if login && status != .enabled && status != .requiresApproval { try SMAppService.mainApp.register() }
                    if !login && (status == .enabled || status == .requiresApproval) { try SMAppService.mainApp.unregister() }
                }
            } catch { throw PreferenceError.login(error.localizedDescription) }
        }
        let nextStored: [String: Any] = ["showOnLaunch": show, "widgetShortcut": selected[0], "timerShortcut": selected[1], "settingsShortcut": selected[2],
                  "visualReminder": nextVisual, "soundReminder": nextSound, "closeBehavior": nextCloseBehavior]
        // Native integration checks persist in their temporary state directory,
        // never in the user's preferences domain. Write before committing memory
        // or releasing previously working keys in the real-key test fixture.
        let persistTestingPreferences = {
            if let testPersistenceURL = self.testPersistenceURL {
                let data = try JSONSerialization.data(withJSONObject: ["preferences": nextStored, "pinned": nextPinned], options: [.sortedKeys])
                try FileManager.default.createDirectory(at: testPersistenceURL.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: testPersistenceURL, options: .atomic)
            }
        }
        if usesSystemShortcuts {
            try shortcuts.configure(selected) { try updateLogin(); try persistTestingPreferences() }
        } else {
            try persistTestingPreferences()
        }
        stored = nextStored
        setAlwaysOnTop(nextPinned)
        shortcutError = ""
        if !testing { defaults.set(stored, forKey: "nativePreferences") }
        return value
    }

    func setAlwaysOnTop(_ enabled: Bool) {
        alwaysOnTop = enabled
        if !testing { defaults.set(enabled, forKey: "pinned") }
    }
}
