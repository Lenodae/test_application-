(function (scope) {
  "use strict";
  const FEELINGS = Object.freeze({ energized: "精力充足", good: "还不错", tired: "有点累", exhausted: "很疲惫" });
  const BEVERAGES = Object.freeze({ none: "都没喝", coffee: "咖啡", redbull: "红牛", both: "两种都喝" });
  const CADENCES = Object.freeze([25, 40, 50]);
  const RETENTION_DAYS = 180;

  function dayKey(nowMs = Date.now()) {
    const date = new Date(nowMs);
    if (!Number.isFinite(date.getTime())) throw new Error("请选择有效的日期。");
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function validDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    return dayKey(date.getTime()) === value;
  }

  function oldestDay(nowMs) {
    const first = new Date(nowMs);
    first.setDate(first.getDate() - RETENTION_DAYS + 1);
    return dayKey(first.getTime());
  }

  function validTimestamp(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < 8640000000000000;
  }

  function recommendation(sleepHours, feeling) {
    if (typeof sleepHours !== "number" || !Number.isFinite(sleepHours) || sleepHours < 0 || sleepHours > 24 || !Number.isInteger(sleepHours * 2)) throw new Error("请填写 0–24 小时的睡眠时长，以半小时为单位。");
    if (!Object.hasOwn(FEELINGS, feeling)) throw new Error("请选择这次记录的感觉。");
    if (sleepHours < 6 || feeling === "exhausted") return { minutes: 25, reason: sleepHours < 6 ? "你记录的睡眠少于 6 小时，今天早点提醒休息。" : "你记录的感觉很疲惫，今天早点提醒休息。" };
    if (sleepHours < 7 || feeling === "tired") return { minutes: 40, reason: feeling === "tired" ? "你记录的感觉有点累，今天把休息提醒提前一点。" : "你记录的睡眠少于 7 小时，今天把休息提醒提前一点。" };
    return { minutes: 50, reason: "按你记录的睡眠和感觉，今天沿用平常的提醒节奏。" };
  }

  class History {
    constructor(saved, nowMs = Date.now()) {
      this._entries = [];
      const oldest = oldestDay(nowMs);
      if (saved?.version !== 1 || !Array.isArray(saved.entries)) return;
      const dates = new Map();
      for (const value of saved.entries.slice(-RETENTION_DAYS * 4)) {
        // Keep confirmed dates through a system-clock rollback or timezone
        // change. A future-looking stamp is not evidence that a save is false.
        if (!value || !validDay(value.day) || value.day < oldest
            || !validTimestamp(value.atMs)) continue;
        let entry;
        if (value.status === "skipped") entry = { day: value.day, status: "skipped", sleepHours: null, feeling: null,
          beverage: null, feelingAtMs: null, reminderMinutes: 50, mode: "auto", atMs: value.atMs };
        else if (value.status === "completed") {
          try {
            const plan = recommendation(value.sleepHours, value.feeling);
            const mode = value.mode === "custom" && CADENCES.includes(value.reminderMinutes) ? "custom" : "auto";
            entry = { day: value.day, status: "completed", sleepHours: value.sleepHours, feeling: value.feeling,
              beverage: typeof value.beverage === "string" && Object.hasOwn(BEVERAGES, value.beverage) ? value.beverage : null,
              feelingAtMs: validTimestamp(value.feelingAtMs) ? value.feelingAtMs : value.atMs,
              reminderMinutes: mode === "custom" ? value.reminderMinutes : plan.minutes, mode, atMs: value.atMs };
          } catch { continue; }
        } else continue;
        if (!dates.has(entry.day) || dates.get(entry.day).atMs <= entry.atMs) dates.set(entry.day, entry);
      }
      this._entries = [...dates.values()].sort((a,b) => a.day.localeCompare(b.day)).slice(-RETENTION_DAYS);
    }
    today(nowMs = Date.now()) { const entry = this._entries.find(row => row.day === dayKey(nowMs)); return entry ? { ...entry } : null; }
    record({ sleepHours, feeling, beverage = null, reminderMinutes = null, skip = false }, nowMs = Date.now()) {
      if (!validTimestamp(nowMs)) throw new Error("请选择有效的记录时间。");
      const day = dayKey(nowMs);
      let entry;
      if (skip) entry = { day, status: "skipped", sleepHours: null, feeling: null, beverage: null,
        feelingAtMs: null, reminderMinutes: 50, mode: "auto", atMs: nowMs };
      else {
        const plan = recommendation(sleepHours, feeling);
        if (beverage !== null && (typeof beverage !== "string" || !Object.hasOwn(BEVERAGES, beverage))) throw new Error("请选择有效的饮料记录，或选择暂不记录。");
        if (reminderMinutes !== null && !CADENCES.includes(reminderMinutes)) throw new Error("请选择 25、40 或 50 分钟提醒。");
        // Same-day edits correct this observation; they are not an afternoon
        // intake log. Keep its time separate from the latest successful save.
        const original = this.today(nowMs);
        const feelingAtMs = original?.status === "completed" ? original.feelingAtMs : nowMs;
        entry = { day, status: "completed", sleepHours, feeling, reminderMinutes: reminderMinutes ?? plan.minutes,
          beverage, feelingAtMs,
          mode: reminderMinutes === null ? "auto" : "custom", atMs: nowMs };
      }
      this._entries = this._entries.filter(row => row.day !== day && row.day >= oldestDay(nowMs))
        .concat(entry).sort((a, b) => a.day.localeCompare(b.day)).slice(-RETENTION_DAYS);
      return { ...entry };
    }
    serialize(nowMs = Date.now()) {
      const oldest = oldestDay(nowMs);
      return { version: 1, entries: this._entries.filter(row => row.day >= oldest).map(row => ({ ...row })) };
    }
  }
  scope.AttentionDailyCheckIn = Object.freeze({ History, dayKey, recommendation, FEELINGS, BEVERAGES, CADENCES, RETENTION_DAYS });
})(typeof window === "undefined" ? globalThis : window);
