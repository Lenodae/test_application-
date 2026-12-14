(function (scope) {
  "use strict";

  const HOUR_MS = 60 * 60 * 1000;
  const RETENTION_MS = 30 * 24 * HOUR_MS;
  const MAX_ENTRIES = 500;
  const MIN_SAMPLES = 5;
  const MIN_DAYS = 3;
  const STATES = Object.freeze({ smooth: "顺畅", normal: "一般", strained: "吃力" });
  const SCORES = Object.freeze({ smooth: 2, normal: 1, strained: 0 });
  const RANGE_DAYS = Object.freeze({ today: 1, week: 7, month: 30 });
  const RANGE_LABELS = Object.freeze({ today: "今天", week: "近7天", month: "近30天" });

  function validTime(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 8640000000000000;
  }

  function validID(value) { return typeof value === "string" && /^[a-zA-Z0-9_-]{1,100}$/.test(value); }
  function hourLabel(hour) { return `${String(hour).padStart(2, "0")}:00`; }
  function dayKey(timestamp) {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function cleanEntries(source, nowMs) {
    const seen = new Set();
    return (Array.isArray(source) ? source : []).filter(row => {
      if (!row || row.phase !== "focus" || !validID(row.id) || seen.has(row.id)
          || !validTime(row.startMs) || !validTime(row.endMs) || !validTime(row.cycleStartMs)
          || row.startMs < row.cycleStartMs || row.endMs < row.startMs
          || row.endMs > nowMs + 60000 || row.endMs < nowMs - RETENTION_MS
          || typeof row.focusSeconds !== "number" || !Number.isFinite(row.focusSeconds)
          || row.focusSeconds <= 0 || row.focusSeconds > (row.source === "manual" ? 49 : 4) * 3600
          || row.recoverySeconds !== 0) return false;
      if (row.source === "manual" && (row.endMs <= row.startMs
          || row.endMs - row.cycleStartMs > 49 * HOUR_MS
          || Math.abs(row.focusSeconds - (row.endMs - row.startMs) / 1000) > 0.000001)) return false;
      seen.add(row.id);
      return true;
    }).slice().sort((a, b) => a.endMs - b.endMs || a.startMs - b.startMs).slice(-MAX_ENTRIES);
  }

  function cleanRatings(source, nowMs) {
    const seen = new Set();
    return (Array.isArray(source) ? source : []).filter(row => {
      if (!row || !validID(row.id) || seen.has(row.id) || !Object.hasOwn(STATES, row.state)
          || !validTime(row.atMs) || row.atMs > nowMs || row.atMs < nowMs - RETENTION_MS
          || typeof row.continuousSeconds !== "number" || !Number.isFinite(row.continuousSeconds)
          || row.continuousSeconds < 0 || row.continuousSeconds > RETENTION_MS / 1000) return false;
      seen.add(row.id);
      return true;
    }).slice().sort((a, b) => a.atMs - b.atMs).slice(-MAX_ENTRIES);
  }

  function report(entries, ratings, { range = "week", nowMs = Date.now() } = {}) {
    if (!Object.hasOwn(RANGE_DAYS, range)) throw new Error("请选择今天、近7天或近30天。");
    if (!validTime(nowMs)) throw new Error("专注分布需要有效的当前时间。");
    const start = new Date(nowMs);
    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - RANGE_DAYS[range] + 1);
    const startMs = Math.max(0, start.getTime());
    const endMs = nowMs;
    const days = new Set();
    const hourDays = Array.from({ length: 24 }, () => new Set());
    const hours = Array.from({ length: 24 }, (_, hour) => ({ hour, startHour: hour, endHour: hour + 1,
      label: `${hourLabel(hour)}–${hourLabel(hour + 1)}`,
      focusSeconds: 0, macSeconds: 0, manualSeconds: 0, recordedDays: 0 }));
    let entryCount = 0;
    for (const row of cleanEntries(entries, nowMs)) {
      const from = Math.max(startMs, row.startMs);
      const through = Math.min(endMs, row.endMs);
      const spanMs = row.endMs - row.startMs;
      // A zero-width clock-adjusted entry has a known attribution instant, but
      // no measurable wall-clock interval. Keep its credited seconds at that
      // instant, as the journal's existing histogram does.
      if (spanMs === 0) {
        if (row.startMs < startMs || row.startMs > endMs) continue;
        const hour = new Date(row.startMs).getHours();
        hours[hour].focusSeconds += row.focusSeconds;
        hours[hour][row.source === "manual" ? "manualSeconds" : "macSeconds"] += row.focusSeconds;
        hourDays[hour].add(dayKey(row.startMs)); days.add(dayKey(row.startMs)); entryCount++;
        continue;
      }
      if (through <= from) continue;
      entryCount++;
      const creditedSeconds = row.focusSeconds * (through - from) / spanMs;
      let remaining = creditedSeconds;
      for (let cursor = from; cursor < through;) {
        const date = new Date(cursor);
        const next = new Date(cursor);
        // Bound a local-hour step by its elapsed-time counterpart. A multi-hour
        // DST rollback can otherwise jump across a different repeated hour;
        // local setters can also resolve a repeated time into the past.
        next.setMinutes(60, 0, 0);
        const elapsedHour = cursor + (60 - date.getMinutes()) * 60000 - date.getSeconds() * 1000 - date.getMilliseconds();
        const boundary = Math.min(through, elapsedHour, next.getTime() > cursor ? next.getTime() : Infinity);
        if (!(boundary > cursor)) throw new Error("无法划分本地时段。");
        const seconds = boundary === through ? remaining : creditedSeconds * (boundary - cursor) / (through - from);
        const hour = date.getHours();
        hours[hour].focusSeconds += seconds;
        hours[hour][row.source === "manual" ? "manualSeconds" : "macSeconds"] += seconds;
        const day = dayKey(cursor); hourDays[hour].add(day); days.add(day);
        remaining -= seconds;
        cursor = boundary;
      }
    }
    hours.forEach((hour, index) => { hour.recordedDays = hourDays[index].size; });
    const macSeconds = hours.reduce((sum, hour) => sum + hour.macSeconds, 0);
    const manualSeconds = hours.reduce((sum, hour) => sum + hour.manualSeconds, 0);
    const peakSeconds = Math.max(...hours.map(hour => hour.focusSeconds));
    const peakHours = hours.filter(hour => peakSeconds > 0 && Math.abs(hour.focusSeconds - peakSeconds) < 0.000001).map(hour => ({ ...hour }));

    const relevantRatings = cleanRatings(ratings, nowMs).filter(row => row.atMs >= startMs && row.atMs <= endMs);
    const ratingSlots = Array.from({ length: 12 }, (_, index) => {
      const startHour = index * 2;
      const matching = relevantRatings.filter(row => Math.floor(new Date(row.atMs).getHours() / 2) * 2 === startHour);
      const ratingDays = new Map();
      const counts = { smooth: 0, normal: 0, strained: 0 };
      for (const row of matching) {
        const day = dayKey(row.atMs), value = ratingDays.get(day) || { sum: 0, count: 0 };
        value.sum += SCORES[row.state]; value.count++;
        ratingDays.set(day, value); counts[row.state]++;
      }
      const enough = matching.length >= MIN_SAMPLES && ratingDays.size >= MIN_DAYS;
      // Equal weight per local date, matching AttentionInsights.Ratings.predict.
      // Repeated clicks on one date cannot outweigh the other dates.
      const averageScore = enough
        ? Array.from(ratingDays.values()).reduce((sum, day) => sum + day.sum / day.count, 0) / ratingDays.size
        : null;
      const tendency = !enough ? null : averageScore >= 1.5 ? "smooth" : averageScore <= 0.5 ? "strained" : "normal";
      return { startHour, endHour: startHour + 2, label: `${hourLabel(startHour)}–${hourLabel(startHour + 2)}`,
        sampleCount: matching.length, dayCount: ratingDays.size, minimumSamples: MIN_SAMPLES, minimumDays: MIN_DAYS,
        status: enough ? "ready" : "insufficient", averageScore, tendency, tendencyLabel: tendency ? STATES[tendency] : null,
        counts };
    });
    return { range, rangeLabel: RANGE_LABELS[range], startMs, endMs, calendarDays: RANGE_DAYS[range],
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      entryCount, recordedDays: days.size, totalSeconds: macSeconds + manualSeconds, macSeconds, manualSeconds,
      hours, peakHours, ratingSlots,
      smoothSlots: ratingSlots.filter(slot => slot.status === "ready" && slot.tendency === "smooth")
        .sort((a, b) => b.averageScore - a.averageScore || a.startHour - b.startHour)
        .map(slot => ({ ...slot, counts: { ...slot.counts } })),
      ratingSampleCount: relevantRatings.length, ratingDayCount: new Set(relevantRatings.map(row => dayKey(row.atMs))).size,
      minimumSamples: MIN_SAMPLES, minimumDays: MIN_DAYS };
  }

  scope.AttentionFocusDistribution = Object.freeze({ report, MIN_SAMPLES, MIN_DAYS, RETENTION_MS, MAX_ENTRIES });
})(typeof window === "undefined" ? globalThis : window);
