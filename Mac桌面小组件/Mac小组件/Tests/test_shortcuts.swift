import Foundation
import AppKit
import Carbon

@MainActor
private final class FakeRegistrar {
    struct Registration: Equatable {
        let code: UInt32
        let modifiers: UInt32
        let identifier: UInt32
    }
    private var nextRef = 100
    private(set) var live: [EventHotKeyRef: Registration] = [:]
    private(set) var attempts: [Registration] = []
    var blocked = Set<UInt32>()

    var backend: ShortcutRegistrationBackend {
        ShortcutRegistrationBackend(register: { [self] code, modifiers, identifier in
            let registration = Registration(code: code, modifiers: modifiers, identifier: identifier)
            attempts.append(registration)
            if blocked.contains(code) || live.values.contains(where: { $0.code == code && $0.modifiers == modifiers }) {
                throw NSError(domain: "ShortcutTest", code: 1, userInfo: [NSLocalizedDescriptionKey: "组合已被占用。"])
            }
            nextRef += 1
            let ref = EventHotKeyRef(bitPattern: nextRef)!
            live[ref] = registration
            return ref
        }, unregister: { [self] ref in
            precondition(live.removeValue(forKey: ref) != nil, "Unknown or duplicate unregister")
        })
    }
}

@main
@MainActor
struct ShortcutTests {
    static func main() throws {
        let defaults = ShortcutDefinition.defaults
        let alternatives = ["ctrl-alt-l", "ctrl-alt-t", "ctrl-alt-s"]
        var assertions = 0
        func check(_ condition: @autoclosure () -> Bool, _ message: String) {
            precondition(condition(), message)
            assertions += 1
        }
        func failure(_ operation: () throws -> Void) -> String {
            do { try operation(); fatalError("Expected failure") }
            catch { return error.localizedDescription }
        }

        // A startup conflict affects only its own action, and a later retry
        // registers the missing key instead of trusting desired preferences.
        let fake = FakeRegistrar()
        fake.blocked = [49]
        let shortcuts = GlobalShortcuts(backend: fake.backend)
        let launchError = failure { try shortcuts.configureAvailable(defaults) }
        check(shortcuts.registeredValues == ["none", defaults[1], defaults[2]], "Usable timer and settings keys survive widget conflict")
        check(launchError.contains("显示／隐藏小组件") && launchError.contains("Control + Option + 空格"), "Conflict identifies action and combination")
        let remainingRegistrations = fake.live
        fake.blocked = []
        try shortcuts.configureAvailable(defaults)
        check(shortcuts.registeredValues == defaults, "Retry fills missing registration")
        check(remainingRegistrations.allSatisfy { fake.live[$0.key] == $0.value }, "Startup retry preserves working registrations")
        check(Set(fake.live.values.map(\.identifier)) == Set([1, 2, 3]), "Each action has its own dispatch identifier")
        check(fake.live.values.allSatisfy { $0.modifiers == UInt32(controlKey | optionKey) }, "All global keys register Control and Option")

        // Reserve all replacements while existing keys remain owned. Failure of
        // the final reservation releases only staged replacements.
        let original = fake.live
        fake.blocked = [1]
        let replacementError = failure { try shortcuts.configure(alternatives) }
        check(replacementError.contains("打开／收起设置") && replacementError.contains("Control + Option + S"), "Third-action conflict identifies settings combination")
        check(fake.live == original && shortcuts.registeredValues == defaults, "Failed third replacement preserves every original native ref")
        fake.blocked = []
        var relatedUpdateRan = false
        _ = failure {
            try shortcuts.configure(alternatives) {
                relatedUpdateRan = true
                check(fake.live.count == 6, "All existing keys remain reserved until related preference update succeeds")
                throw NSError(domain: "ShortcutTestLogin", code: 2)
            }
        }
        check(relatedUpdateRan && fake.live == original, "Related preference failure leaves original keys intact")
        check(shortcuts.registeredValues == defaults, "Failed transaction does not mark candidates registered")
        try shortcuts.configure(alternatives)
        check(shortcuts.registeredValues == alternatives && Set(fake.live.values.map(\.code)) == Set([37, 17, 1]), "Retry commits three replacements and releases old keys")

        let attempts = fake.attempts.count
        var unchangedUpdateRan = false
        try shortcuts.configure(alternatives) { unchangedUpdateRan = true }
        check(unchangedUpdateRan && fake.attempts.count == attempts, "Unchanged keys do not skip other preference changes or re-register")
        try shortcuts.configure(["none", alternatives[1], alternatives[2]])
        check(shortcuts.registeredValues == ["none", alternatives[1], alternatives[2]] && Set(fake.live.values.map(\.code)) == Set([17, 1]), "Disabling widget action preserves timer and settings")
        try shortcuts.configure(["none", alternatives[1], "none"])
        check(shortcuts.registeredValues == ["none", alternatives[1], "none"] && fake.live.values.map(\.code) == [17], "Settings can be disabled independently")
        let beforeInvalid = fake.live
        _ = failure { try shortcuts.configure(["invalid", alternatives[1], "none"]) }
        check(fake.live == beforeInvalid, "Invalid configuration cannot change registrations")
        _ = failure { try shortcuts.configure(["none", alternatives[1], "ctrl-alt-t"]) }
        check(fake.live == beforeInvalid, "A settings action cannot take another action's combination")
        try shortcuts.configure(["none", "none", "none"])
        check(fake.live.isEmpty && shortcuts.registeredValues == ["none", "none", "none"], "Disabling all actions releases all registrations")

        let reverseFake = FakeRegistrar()
        reverseFake.blocked = [36, 43]
        let reverse = GlobalShortcuts(backend: reverseFake.backend)
        let reverseError = failure { try reverse.configureAvailable(defaults) }
        check(reverse.registeredValues == [defaults[0], "none", "none"], "Widget key survives timer and settings startup conflicts")
        check(reverseError.contains("开始／暂停计时") && reverseError.contains("打开／收起设置"), "Startup error reports both unavailable actions")
        reverseFake.blocked = []
        try reverse.configure(defaults)
        check(reverse.registeredValues == defaults && reverseFake.live.count == 3, "Saving unchanged desired values retries missing startup registrations")

        // Menu glyphs and Carbon registration are derived from one definition.
        let comma = ShortcutDefinition.definition(for: defaults[2])!
        check(comma.keyCode == 43 && comma.keyEquivalent == "," && comma.modifiers == [.control, .option], "Settings default uses the comma key with matching menu modifiers")
        let settingsAlternative = ShortcutDefinition.definition(for: alternatives[2])!
        check(settingsAlternative.keyCode == 1 && settingsAlternative.keyEquivalent == "s", "Settings alternative maps to physical S and menu s")
        check(ShortcutDefinition.definition(for: "none") == nil && ShortcutDefinition.definition(for: "invalid") == nil, "Disabled or invalid keys produce no menu shortcut")
        check(ShortcutDefinition.definition(for: defaults[0])?.keyEquivalent == " " && ShortcutDefinition.definition(for: defaults[1])?.keyEquivalent == "\r", "Space and Return menu glyphs match the global combinations")

        // An old two-preference file migrates without changing either old key.
        // The isolated testing store never registers real shortcuts or writes to
        // the user's preferences domain.
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent("liubai-shortcut-tests-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: directory) }
        let preferenceURL = directory.appendingPathComponent("preferences.json")
        let oldPreferences: [String: Any] = ["preferences": ["widgetShortcut": alternatives[0], "timerShortcut": alternatives[1], "showOnLaunch": false], "pinned": false]
        try JSONSerialization.data(withJSONObject: oldPreferences).write(to: preferenceURL)
        let preferenceFake = FakeRegistrar()
        let preferenceShortcuts = GlobalShortcuts(backend: preferenceFake.backend)
        let preferences = NativePreferences(defaults: .standard, testing: true, shortcuts: preferenceShortcuts, testPersistenceURL: preferenceURL)
        check(preferences.value["widgetShortcut"] as? String == alternatives[0] && preferences.value["timerShortcut"] as? String == alternatives[1], "Migration preserves both old combinations")
        check(preferences.value["settingsShortcut"] as? String == defaults[2], "Missing settings preference gains the default")
        check(preferences.value["effectiveSettingsShortcut"] as? String == defaults[2] && preferenceFake.live.isEmpty, "Tests simulate effective keys without registering real shortcuts")
        var candidate: [String: Any] = ["widgetShortcut": alternatives[0], "timerShortcut": alternatives[1], "showOnLaunch": false, "launchAtLogin": false]
        let oldCallerResult = try preferences.apply(candidate)
        check(oldCallerResult["settingsShortcut"] as? String == defaults[2], "Old apply caller can omit the new settings field")
        candidate["settingsShortcut"] = alternatives[2]
        _ = try preferences.apply(candidate)
        candidate.removeValue(forKey: "settingsShortcut")
        let preserveResult = try preferences.apply(candidate)
        check(preserveResult["settingsShortcut"] as? String == alternatives[2], "Omitted settings field preserves an existing custom choice")
        let reloaded = NativePreferences(defaults: .standard, testing: true, shortcuts: preferenceShortcuts, testPersistenceURL: preferenceURL)
        check(reloaded.value["settingsShortcut"] as? String == alternatives[2] && reloaded.value["effectiveSettingsShortcut"] as? String == alternatives[2], "Settings choice survives persisted reload")
        let savedBeforeInvalid = try Data(contentsOf: preferenceURL)
        candidate["settingsShortcut"] = 3
        _ = failure { _ = try preferences.apply(candidate) }
        let savedAfterInvalid = try Data(contentsOf: preferenceURL)
        check(savedBeforeInvalid == savedAfterInvalid && preferences.value["settingsShortcut"] as? String == alternatives[2], "Invalid new preference leaves memory and disk unchanged")
        candidate["settingsShortcut"] = "none"
        let disabledResult = try preferences.apply(candidate)
        check(disabledResult["settingsShortcut"] as? String == "none" && disabledResult["effectiveSettingsShortcut"] as? String == "none", "Disabled settings key is represented consistently")

        // Production preference reporting reads actual registrations rather than
        // selected values. A unique empty defaults domain avoids private data.
        let suiteName = "local.liubai.shortcut-tests.\(UUID().uuidString)"
        let isolatedDefaults = UserDefaults(suiteName: suiteName)!
        defer { isolatedDefaults.removePersistentDomain(forName: suiteName) }
        let conflictFake = FakeRegistrar()
        conflictFake.blocked = [43]
        let conflictShortcuts = GlobalShortcuts(backend: conflictFake.backend)
        let conflicted = NativePreferences(defaults: isolatedDefaults, testing: false, shortcuts: conflictShortcuts)
        let conflictValue = conflicted.value
        check(conflictValue["settingsShortcut"] as? String == defaults[2] && conflictValue["effectiveSettingsShortcut"] as? String == "none", "Unavailable desired settings key is never reported as effective")
        check(conflictValue["effectiveWidgetShortcut"] as? String == defaults[0] && conflictValue["effectiveTimerShortcut"] as? String == defaults[1], "Other effective keys remain visible after settings conflict")
        check((conflictValue["error"] as? String)?.contains("打开／收起设置") == true, "Preference error identifies unavailable settings key")

        // A physical-key fixture opts into registration while keeping the
        // testing file store, login-item guard and defaults isolation intact.
        isolatedDefaults.set(["sentinel": "preserve"], forKey: "nativePreferences")
        isolatedDefaults.set(false, forKey: "pinned")
        let fixtureURL = directory.appendingPathComponent("registered-preferences.json")
        let fixtureFake = FakeRegistrar()
        let fixtureShortcuts = GlobalShortcuts(backend: fixtureFake.backend)
        let fixture = NativePreferences(defaults: isolatedDefaults, testing: true, shortcuts: fixtureShortcuts,
                                        testPersistenceURL: fixtureURL, registerShortcutsWhileTesting: true)
        check(fixtureFake.live.count == 3 && fixture.value["effectiveSettingsShortcut"] as? String == defaults[2], "Opt-in testing fixture registers and reports actual keys")
        check(fixture.alwaysOnTop && fixture.value["widgetShortcut"] as? String == defaults[0], "Opt-in testing fixture ignores the user's defaults domain")
        let fixtureOriginal = fixtureFake.live
        let fixtureCandidate: [String: Any] = ["widgetShortcut": alternatives[0], "timerShortcut": alternatives[1], "settingsShortcut": alternatives[2],
                                             "showOnLaunch": false, "launchAtLogin": true, "alwaysOnTop": true]
        fixtureFake.blocked = [1]
        _ = failure { _ = try fixture.apply(fixtureCandidate) }
        check(fixtureFake.live == fixtureOriginal && !FileManager.default.fileExists(atPath: fixtureURL.path), "Fixture registration failure preserves keys and does not write preferences")
        fixtureFake.blocked = []
        try FileManager.default.createDirectory(at: fixtureURL, withIntermediateDirectories: false)
        _ = failure { _ = try fixture.apply(fixtureCandidate) }
        check(fixtureFake.live == fixtureOriginal && fixture.value["settingsShortcut"] as? String == defaults[2], "Fixture persistence failure rolls back staged registrations and memory")
        try FileManager.default.removeItem(at: fixtureURL)
        let fixtureResult = try fixture.apply(fixtureCandidate)
        check(fixtureShortcuts.registeredValues == alternatives && fixtureResult["effectiveSettingsShortcut"] as? String == alternatives[2], "Fixture apply replaces actual registrations")
        let fixtureDisk = try JSONSerialization.jsonObject(with: Data(contentsOf: fixtureURL)) as! [String: Any]
        check((fixtureDisk["preferences"] as? [String: Any])?["settingsShortcut"] as? String == alternatives[2], "Fixture saves only to its isolated preferences file")
        check(isolatedDefaults.dictionary(forKey: "nativePreferences") as? [String: String] == ["sentinel": "preserve"] && !isolatedDefaults.bool(forKey: "pinned"), "Fixture save and pin leave the user's defaults domain unchanged")
        check(fixtureResult["launchAtLogin"] as? Bool == false && fixtureResult["loginStatus"] as? String == "disabled", "Fixture retains simulated login status even when candidate requests login")

        let cleanupFake = FakeRegistrar()
        do {
            let cleanup = GlobalShortcuts(backend: cleanupFake.backend)
            try cleanup.configure(defaults)
        }
        check(cleanupFake.live.isEmpty, "Deinitialization releases all three registrations")

        print("Shortcut registration and preferences tests passed: \(assertions) assertions (injected backend and isolated preferences; no real user shortcuts changed).")
    }
}
