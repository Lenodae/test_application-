(function (scope) {
  "use strict";

  const DAY_MS = 24 * 60 * 60 * 1000;
  const RETENTION_MS = 30 * DAY_MS;
  const MAX_RATINGS = 500;
  const MIN_SAMPLES = 5;
  const MIN_DAYS = 3;
  const MAX_TIME = 8640000000000000;
  const MAX_CONTINUOUS_SECONDS = RETENTION_MS / 1000;
  const STATES = Object.freeze({ smooth: "顺畅", normal: "一般", strained: "吃力" });
  const SCORES = Object.freeze({ smooth: 2, normal: 1, strained: 0 });

  function validTime(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < MAX_TIME;
  }

  function validContinuous(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_CONTINUOUS_SECONDS;
  }

  function assertNow(nowMs) {
    if (!validTime(nowMs)) throw new Error("自评需要有效的当前时间。");
  }

  function validState(state) {
    return typeof state === "string" && Object.hasOwn(STATES, state);
  }

  function cleanRating(value, nowMs) {
    if (!value || typeof value !== "object" || !validState(value.state)
        || typeof value.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(value.id)
        || !validTime(value.atMs) || value.atMs > nowMs || value.atMs < nowMs - RETENTION_MS
        || !validContinuous(value.continuousSeconds)) return null;
    // Keep only the documented fields. Task names and other imported data are
    // intentionally absent from the self-rating store.
    return { id: value.id, state: value.state, atMs: value.atMs, continuousSeconds: value.continuousSeconds };
  }

  function dayKey(timestamp) {
    const date = new Date(timestamp);
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
  }

  function slotAt(timestamp) {
    const startHour = Math.floor(new Date(timestamp).getHours() / 2) * 2;
    const endHour = startHour + 2;
    const hour = value => String(value).padStart(2, "0");
    return { startHour, endHour, label: `${hour(startHour)}:00–${hour(endHour)}:00` };
  }

  class Ratings {
    constructor(saved, nowMs = Date.now()) {
      assertNow(nowMs);
      this._nowMs = nowMs;
      this._serial = 0;
      const source = saved && saved.version === 1 && Array.isArray(saved.ratings) ? saved.ratings : [];
      const seen = new Set();
      this._ratings = source.map(item => cleanRating(item, nowMs)).filter(item => {
        if (!item || seen.has(item.id)) return false;
        seen.add(item.id);
        return true;
      });
      this._prune(nowMs);
    }

    _prune(nowMs) {
      assertNow(nowMs);
      // A backwards wall-clock change must not resurrect expired samples.
      this._nowMs = Math.max(this._nowMs, nowMs);
      this._ratings = this._ratings.filter(item => item.atMs >= this._nowMs - RETENTION_MS)
        .sort((a, b) => a.atMs - b.atMs).slice(-MAX_RATINGS);
    }

    record(state, continuousSeconds = 0, nowMs = Date.now()) {
      assertNow(nowMs);
      if (!validState(state)) throw new Error("请选择顺畅、一般或吃力。");
      if (!validContinuous(continuousSeconds)) throw new Error("连续工作时间无效。");
      if (nowMs < this._nowMs) throw new Error("系统时间发生变化，请稍后再记录当前自评。");
      this._prune(nowMs);
      let id;
      do { id = `rating-${Math.floor(nowMs).toString(36)}-${++this._serial}`; }
      while (this._ratings.some(item => item.id === id));
      const entry = { id, state, atMs: nowMs, continuousSeconds };
      this._ratings.push(entry);
      this._prune(nowMs);
      return { ...entry };
    }

    remove(id) {
      const index = this._ratings.findIndex(item => item.id === id);
      if (index < 0) return false;
      this._ratings.splice(index, 1);
      return true;
    }

    clear() {
      this._ratings = [];
    }

    entries(nowMs = Date.now()) {
      this._prune(nowMs);
      return this._ratings.filter(item => item.atMs <= nowMs).slice().reverse().map(item => ({ ...item }));
    }

    predict(nowMs = Date.now(), continuousSeconds = 0) {
      assertNow(nowMs);
      if (!validContinuous(continuousSeconds)) throw new Error("连续工作时间无效。");
      const slot = slotAt(nowMs);
      const matching = this.entries(nowMs).filter(item => slotAt(item.atMs).startHour === slot.startHour);
      const days = new Map();
      for (const item of matching) {
        const key = dayKey(item.atMs);
        const day = days.get(key) || { sum: 0, count: 0 };
        day.sum += SCORES[item.state];
        day.count++;
        days.set(key, day);
      }
      const sampleCount = matching.length;
      const dayCount = days.size;
      const enough = sampleCount >= MIN_SAMPLES && dayCount >= MIN_DAYS;
      // Each local date has equal weight: repeatedly rating one day cannot
      // outweigh the other days. Elapsed work alone never changes the estimate.
      const averageScore = enough
        ? Array.from(days.values()).reduce((sum, day) => sum + day.sum / day.count, 0) / dayCount
        : null;
      const tendency = !enough ? null : averageScore >= 1.5 ? "smooth" : averageScore <= 0.5 ? "strained" : "normal";
      const explanation = enough
        ? `近30天 ${slot.label} 的 ${sampleCount} 次自评，来自 ${dayCount} 天；按天等权后，历史自评接近“${STATES[tendency]}”。这是相似时段的参考，不是当前注意力测量。`
        : `近30天 ${slot.label} 有 ${sampleCount} 次自评、覆盖 ${dayCount} 天；至少需要 ${MIN_SAMPLES} 次且覆盖 ${MIN_DAYS} 天，暂不能估计。`;
      return {
        status: enough ? "estimated" : "insufficient",
        tendency,
        sampleCount,
        dayCount,
        minimumSamples: MIN_SAMPLES,
        minimumDays: MIN_DAYS,
        slot,
        averageScore,
        currentContinuousSeconds: continuousSeconds,
        continuousExplanation: "连续工作时长仅作为本次计时事实展示，不据此断言疲劳或注意力变化。",
        explanation
      };
    }

    serialize(nowMs = Date.now()) {
      this._prune(nowMs);
      return { version: 1, ratings: this._ratings.map(item => ({ ...item })) };
    }
  }

  scope.AttentionInsights = Object.freeze({ Ratings, STATES, RETENTION_MS, MAX_RATINGS, MIN_SAMPLES, MIN_DAYS, MAX_CONTINUOUS_SECONDS });
})(globalThis);
