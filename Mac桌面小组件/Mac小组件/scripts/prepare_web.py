#!/usr/bin/env python3
"""Build the offline WKWebView document from the shared design prototype."""

from pathlib import Path


APP = Path(__file__).resolve().parents[1]
WORKSPACE = APP.parent
SOURCE = WORKSPACE / "创意喵" / "预览" / "attention-timer.html"
DESTINATION = APP / "Web" / "index.html"


def replace_once(source: str, old: str, new: str) -> str:
    count = source.count(old)
    if count != 1:
        raise SystemExit(f"Prototype adapter expected exactly one match, found {count}: {old[:90]}")
    return source.replace(old, new, 1)


def prepare() -> None:
    source = SOURCE.read_text(encoding="utf-8")
    for name in ("attention-insights.js", "work-rest.js", "focus-forecast.js", "daily-checkin.js", "energy-analysis.js", "focus-distribution.js"):
        (APP / "Web" / name).write_text((SOURCE.parent / name).read_text(encoding="utf-8"), encoding="utf-8")
    (APP / "Web/task-journal.js").write_text((SOURCE.parent / "task-journal.js").read_text(encoding="utf-8"), encoding="utf-8")
    source = replace_once(
        source,
        '''    const longGap = Math.max(elapsed, wallElapsed) > 10000;
    if (longGap && before.running && before.phase === "focus") timer.pause(wallNow);
    const credited = longGap ? 0 : elapsed;
    timer.tick(wallNow, credited);''',
        '''    // Window visibility, screen locking and display sleep do not stop focus.
    // Only the native system-sleep hold excludes elapsed time.
    timer.tick(wallNow, nativeSleepHold ? 0 : Math.max(0, elapsed));''',
    )
    source = replace_once(
        source,
        '  function advance() {',
        '''  let nativeSleepHold = null;
  let completedSleepTimestamp = null;
  let completedSleepID = null;

  function beginNativeSleep(detail) {
    const wallNow = Date.now();
    const requested = Number(detail?.timestamp);
    const timestamp = Number.isFinite(requested) ? requested : wallNow;
    const id = Number.isSafeInteger(detail?.id) ? detail.id : null;
    // The host uses a session-local sequence, independent of wall-clock changes.
    // Timestamp equality remains a compatibility fallback for older callers.
    if (nativeSleepHold || (id !== null ? completedSleepID !== null && id <= completedSleepID : timestamp === completedSleepTimestamp)) return;
    const cutoff = Math.min(wallNow, timestamp);
    const monoNow = performance.now();
    const settledMs = Math.min(Math.max(0, cutoff - previousWall), Math.max(0, monoNow - previousTick));
    const monotonicBoundary = previousTick + settledMs;
    // The callback may have waited for WebKit. Credit only through its actual
    // event boundary. This does not rewrite time already credited by an earlier
    // advance; the native host queues sleep before its wake and tick commands.
    timer.tick(Math.max(previousWall, cutoff), settledMs);
    nativeSleepHold = { timestamp, id, monotonicBoundary };
    journal.stop();
    previousTick = performance.now();
    previousWall = wallNow;
    persist();
    render();
  }

  function endNativeSleep(detail) {
    // Duplicate wake notifications must not reset clocks and discard work.
    if (!nativeSleepHold) { advance(); return; }
    const id = Number.isSafeInteger(detail?.id) ? detail.id : null;
    if (id !== null && nativeSleepHold.id !== null && id !== nativeSleepHold.id) return;
    const wallNow = Date.now();
    const requested = Number(detail?.timestamp);
    const wakeAt = Math.min(wallNow, Math.max(nativeSleepHold.timestamp,
      Number.isFinite(requested) ? requested : wallNow));
    // Re-anchor the model as well as the UI clock. Never call start(): a manual
    // pause, rest, exhausted budget or cycle rollover must remain stopped.
    timer.tick(wakeAt, 0);
    // Both wall and monotonic clocks bound a late delivery. A wall-clock jump
    // cannot invent hours of post-wake work. The boundary was estimated at the
    // sleep event, so delivering sleep and wake together still credits awake time.
    const awakeMs = Math.min(Math.max(0, wallNow - wakeAt), Math.max(0, performance.now() - nativeSleepHold.monotonicBoundary));
    completedSleepTimestamp = nativeSleepHold.timestamp;
    if (nativeSleepHold.id !== null) completedSleepID = nativeSleepHold.id;
    nativeSleepHold = null;
    timer.tick(wallNow, awakeMs);
    previousTick = performance.now();
    previousWall = wallNow;
    persist();
    render();
  }

  function advance() {''',
    )
    source = replace_once(
        source,
        '    product.style.setProperty("--pointer-angle", `${position * 360}deg`);',
        '''    product.style.setProperty("--pointer-angle", `${position * 360}deg`);
    window.attentionNative.updateStatus(view, nativeCommandAvailability(view));''',
    )
    source = replace_once(
        source,
        '  window.addEventListener("resize", fitTask);\n  render();',
        '''  window.addEventListener("resize", fitTask);
  window.attentionNative.bindCommands((action, detail) => {
    if (action === "toggle") toggleTimer();
    else if (action === "finishEditing") finishEditing();
    else if (action === "rest" || action === "snooze") changeRest(action);
    else if (action === "settings") {
      if (settingsPanel.hidden) openSettings();
    } else if (action === "toggleSettings") {
      if (settingsPanel.hidden) openSettings();
      else collapseSettings();
    } else if (action === "sleep") beginNativeSleep(detail);
    else if (action === "wake") endNativeSleep(detail);
    else if (action === "pause") {
      const wallNow = Date.now();
      const requested = Number(detail?.timestamp);
      const cutoff = Number.isFinite(requested) ? Math.min(wallNow, requested) : wallNow;
      const creditedMs = nativeSleepHold ? 0 : Math.min(Math.max(0, cutoff - previousWall), Math.max(0, performance.now() - previousTick));
      timer.tick(Math.max(previousWall, cutoff), creditedMs);
      timer.cancel(wallNow);
      previousTick = performance.now();
      previousWall = wallNow;
      persist();
      render();
    } else if (action === "tick") advance();
    else if (action === "snapshot") {
      advance();
      persist();
      return window.openai.widgetState;
    }
    return timer.view();
  });
  render();''',
    )
    document = """<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'">
  <title>留白 · 注意力</title>
  <script src="native-bridge.js"></script>
</head>
<body>
""" + source + "\n<link rel=\"stylesheet\" href=\"native.css\">\n</body>\n</html>\n"
    DESTINATION.parent.mkdir(parents=True, exist_ok=True)
    DESTINATION.write_text(document, encoding="utf-8")
    print(DESTINATION)


if __name__ == "__main__":
    prepare()
