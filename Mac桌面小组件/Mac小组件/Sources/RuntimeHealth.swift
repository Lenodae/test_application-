import Foundation

// Deliberately contains no task, timer balance, preferences or record contents.
// The writer stays off the main queue so a blocked AppKit loop leaves evidence.
final class RuntimeHealth {
    let url: URL
    private let queue = DispatchQueue(label: "local.liubai.health", qos: .utility)
    private var timer: DispatchSourceTimer?
    private var values: [String: Any]

    init(directory: URL) {
        let now = Date().timeIntervalSince1970
        let pid = ProcessInfo.processInfo.processIdentifier
        url = directory.appendingPathComponent("health-\(pid).json")
        values = ["schema": 1, "pid": Int(pid), "version": Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "unknown",
                  "startedAt": now, "mainHeartbeatAt": now, "webReady": false,
                  "sleeping": false, "saveStatus": "never", "webTerminations": 0]
        let source = DispatchSource.makeTimerSource(queue: queue)
        source.schedule(deadline: .now(), repeating: .seconds(5), leeway: .milliseconds(200))
        source.setEventHandler { [weak self] in self?.write() }
        timer = source
        source.resume()
    }

    func mainResponded() { update(["mainHeartbeatAt": Date().timeIntervalSince1970]) }
    func webResponded(ready: Bool) {
        update(["webHeartbeatAt": Date().timeIntervalSince1970, "webReady": ready])
    }
    func saved(ok: Bool) { update(["saveStatus": ok ? "ok" : "failed"]) }
    func sleep() { update(["sleeping": true]) }
    func wake() { update(["sleeping": false, "wakeAt": Date().timeIntervalSince1970]) }
    func webTerminated() {
        queue.async { [self] in
            values["webTerminations"] = (values["webTerminations"] as? Int ?? 0) + 1
            values["webReady"] = false
            values.removeValue(forKey: "webHeartbeatAt")
        }
    }
    private func update(_ fields: [String: Any]) {
        queue.async { [self] in values.merge(fields) { _, new in new } }
    }
    private func write() {
        do {
            try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
            values["writtenAt"] = Date().timeIntervalSince1970
            let data = try JSONSerialization.data(withJSONObject: values, options: [.sortedKeys])
            try data.write(to: url, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o600], ofItemAtPath: url.path)
        } catch { /* Diagnostics are best effort; never interrupt or alter timing. */ }
    }
    func stop() {
        // Shutdown must not wait for a slow/full filesystem. A leftover file is
        // harmless: the reader matches a live PID and its launch date.
        queue.async { [self] in
            timer?.cancel()
            timer = nil
            try? FileManager.default.removeItem(at: url)
        }
    }
}
