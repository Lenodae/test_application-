(function (scope) {
  "use strict";

  const DAY_MS = 86400000;
  const RETENTION_MS = 30 * DAY_MS;
  const MAX_ENTRIES = 60;
  const MIN_DAYS = 3;
  const HALF_LIFE_DAYS = 14;
  const MAX_CYCLE_MS = 49 * 3600000;
  const MAX_TIME = 8640000000000000;
  const STATES = Object.freeze({ green: "浅绿", orange: "亮绿", yellow: "黄色", red: "红色" });
  const OUTCOMES = Object.freeze({ ongoing: "当下自评", enough: "今天已足够", interrupted: "外事打断", limited: "额度用尽，仍能继续" });

  const validTime = value => typeof value === "number" && Number.isFinite(value) && value >= 0 && value < MAX_TIME;
  const validState = state => typeof state === "string" && Object.hasOwn(STATES, state);
  const validOutcome = outcome => typeof outcome === "string" && Object.hasOwn(OUTCOMES, outcome);

  function assertNow(nowMs) {
    if (!validTime(nowMs)) throw new Error("日常分析需要有效的当前时间。");
  }

  function validSample(value, atMs) {
    return value && typeof value === "object" && validState(value.state) && validOutcome(value.outcome)
      && validTime(value.cycleStartMs) && validTime(value.cycleEndMs)
      && value.cycleEndMs > value.cycleStartMs && value.cycleEndMs - value.cycleStartMs <= MAX_CYCLE_MS
      && atMs >= value.cycleStartMs && atMs < value.cycleEndMs
      && typeof value.focusSeconds === "number" && Number.isFinite(value.focusSeconds)
      && value.focusSeconds >= 60 && value.focusSeconds <= MAX_CYCLE_MS / 1000
      && value.focusSeconds <= (atMs - value.cycleStartMs) / 1000;
  }

  function cleanEntry(value, nowMs) {
    if (!value || typeof value.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id)
      || !validTime(value.atMs) || value.atMs > nowMs || value.atMs < nowMs - RETENTION_MS
      || !validSample(value, value.atMs)) return null;
    // Explicit whitelist: never retain task names, notes or imported metadata.
    return { id: value.id, state: value.state, outcome: value.outcome,
      cycleStartMs: value.cycleStartMs, cycleEndMs: value.cycleEndMs,
      focusSeconds: value.focusSeconds, atMs: value.atMs };
  }

  function dayAt(timestamp) {
    const date = new Date(timestamp);
    return { key: `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`,
      atMs: new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() };
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b), middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function weightedQuantile(days, fraction) {
    const sorted = days.slice().sort((a, b) => a.minutes - b.minutes);
    const target = sorted.reduce((sum, day) => sum + day.weight, 0) * fraction;
    let cumulative = 0;
    for (const day of sorted) {
      cumulative += day.weight;
      if (cumulative >= target) return day.minutes;
    }
    return sorted[sorted.length - 1].minutes;
  }

  class History {
    constructor(saved, nowMs = Date.now()) {
      assertNow(nowMs);
      this._nowMs = nowMs;
      this._serial = 0;
      const source = saved?.version === 1 && Array.isArray(saved.entries) ? saved.entries : [];
      const ids = new Set(), cycles = new Set();
      // Latest confirmation wins if an imported store contains duplicate cycles.
      this._entries = source.map(value => cleanEntry(value, nowMs)).filter(Boolean)
        .sort((a, b) => b.atMs - a.atMs).filter(entry => {
          if (ids.has(entry.id) || cycles.has(entry.cycleStartMs)) return false;
          ids.add(entry.id); cycles.add(entry.cycleStartMs); return true;
        });
      this._prune(nowMs);
    }

    _prune(nowMs) {
      assertNow(nowMs);
      // Reads after a backwards clock change never bring expired samples back.
      this._nowMs = Math.max(this._nowMs, nowMs);
      this._entries = this._entries.filter(entry => entry.atMs >= this._nowMs - RETENTION_MS)
        .sort((a, b) => a.atMs - b.atMs).slice(-MAX_ENTRIES);
    }

    record(value, nowMs = Date.now()) {
      assertNow(nowMs);
      if (nowMs < this._nowMs) throw new Error("系统时间发生变化，请稍后再确认今天的记录。");
      if (!validSample(value, nowMs)) throw new Error("请选择有效状态，并记录至少一分钟、已实际发生的专注用时。");
      this._prune(nowMs);
      const previous = this._entries.find(entry => entry.cycleStartMs === value.cycleStartMs);
      let id = previous?.id;
      if (!id) {
        do { id = `focus-day-${Math.floor(nowMs).toString(36)}-${++this._serial}`; }
        while (this._entries.some(entry => entry.id === id));
      }
      const entry = cleanEntry({ ...value, id, atMs: nowMs }, nowMs);
      this._entries = this._entries.filter(item => item.cycleStartMs !== value.cycleStartMs);
      this._entries.push(entry);
      this._prune(nowMs);
      return { ...entry };
    }

    remove(id) {
      const length = this._entries.length;
      this._entries = this._entries.filter(entry => entry.id !== id);
      return this._entries.length !== length;
    }

    invalidateCycle(cycleStartMs, focusSeconds) {
      if (!validTime(cycleStartMs) || typeof focusSeconds !== "number"
        || !Number.isFinite(focusSeconds) || focusSeconds < 0) throw new Error("当天用时无效。");
      // An ongoing review is a timestamped observation, not a final-day total.
      // Later work or corrections must not erase the person's recorded feeling.
      const length = this._entries.length;
      this._entries = this._entries.filter(entry => entry.outcome === "ongoing" || entry.cycleStartMs !== cycleStartMs || entry.focusSeconds === focusSeconds);
      return this._entries.length !== length;
    }

    entries(nowMs = Date.now()) {
      this._prune(nowMs);
      return this._entries.filter(entry => entry.atMs <= nowMs).slice().reverse().map(entry => ({ ...entry }));
    }

    predict(nowMs = Date.now()) {
      const entries = this.entries(nowMs), states = {}, currentDay = dayAt(nowMs).atMs;
      for (const state of Object.keys(STATES)) {
        const all = entries.filter(entry => entry.state === state);
        const eligible = all.filter(entry => entry.outcome === "enough");
        const grouped = new Map();
        for (const entry of eligible) {
          const day = dayAt(entry.cycleStartMs);
          if (!grouped.has(day.key)) grouped.set(day.key, { ...day, values: [] });
          grouped.get(day.key).values.push(entry.focusSeconds / 60);
        }
        // Each calendar date has one observation. Changing reset times or
        // repeatedly confirming a date cannot multiply that date's weight.
        const days = [...grouped.values()].map(day => ({ minutes: median(day.values),
          weight: Math.pow(0.5, Math.max(0, currentDay - day.atMs) / DAY_MS / HALF_LIFE_DAYS) }));
        const enough = days.length >= MIN_DAYS;
        const minutes = enough ? weightedQuantile(days, 0.5) : null;
        states[state] = {
          status: enough ? "estimated" : "insufficient", sampleCount: eligible.length,
          totalCount: all.length, excludedCount: all.length - eligible.length, dayCount: days.length,
          minimumDays: MIN_DAYS, minutes,
          lowMinutes: enough ? weightedQuantile(days, 0.25) : null,
          highMinutes: enough ? weightedQuantile(days, 0.75) : null,
          budgetMinutes: enough ? Math.min(240, Math.max(30, Math.round(minutes / 5) * 5)) : null,
          explanation: enough
            ? `近30天 ${days.length} 天的完整日记录；按日期计一份，较近日期权重较高。这是历史每日专注用时参考，不是能力上限或单次连续专注时长。`
            : `近30天有 ${eligible.length} 条完整日记录、覆盖 ${days.length} 天；至少需要 ${MIN_DAYS} 天，暂不建议修改额度。`
        };
      }
      return { states, minimumDays: MIN_DAYS, halfLifeDays: HALF_LIFE_DAYS, retentionDays: 30 };
    }

    serialize(nowMs = Date.now()) {
      this._prune(nowMs);
      return { version: 1, entries: this._entries.map(entry => ({ ...entry })) };
    }
  }

  // Gate against the actual current-cycle balance, never rounded display text
  // or a future/default budget. A fresh 30-minute day is not already used.
  function reviewAvailable(view) {
    return !!view && Number.isFinite(view.focusUsedSeconds) && view.focusUsedSeconds >= 60
      && Number.isFinite(view.focusRemainingSeconds) && view.focusRemainingSeconds >= 0
      && view.focusRemainingSeconds <= 30 * 60;
  }

  scope.AttentionFocusForecast = Object.freeze({ History, reviewAvailable, STATES, OUTCOMES, RETENTION_MS, MAX_ENTRIES, MIN_DAYS, HALF_LIFE_DAYS, MAX_CYCLE_MS });
})(globalThis);
