(function (scope) {
  "use strict";

  // These are ordered self-reported categories, not calibrated energy scores.
  const FEELINGS = Object.freeze({ exhausted: "很疲惫", tired: "有点累", good: "还不错", energized: "精力充足" });
  const ORDER = Object.freeze(Object.keys(FEELINGS));
  const BEVERAGES = Object.freeze({ none: "都没喝", coffee: "仅咖啡", redbull: "仅红牛", both: "两种都喝", unknown: "未记录饮料" });
  const MINIMUM_DAYS = Object.freeze({ week: 3, month: 7 });
  const RETENTION_DAYS = 180;

  function key(date) {
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
  }

  function parseDay(value) {
    if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(12, 0, 0, 0);
    return key(date) === value ? date : null;
  }

  function shift(date, days) {
    const result = new Date(date.getTime());
    result.setDate(result.getDate() + days);
    return result;
  }

  function weekStart(date) { return shift(date, -((date.getDay() + 6) % 7)); }

  function monthStart(date) {
    const result = new Date(date.getTime());
    result.setDate(1);
    return result;
  }

  function monthShift(date, months) {
    const result = monthStart(date);
    result.setMonth(result.getMonth() + months);
    return result;
  }

  function daysBetween(start, end) {
    const result = [];
    for (let date = start; date <= end; date = shift(date, 1)) result.push(key(date));
    return result;
  }

  function medianLabel(scores) {
    if (!scores.length) return null;
    const sorted = scores.slice().sort((a, b) => a - b);
    const lower = ORDER[sorted[Math.floor((sorted.length - 1) / 2)]];
    const upper = ORDER[sorted[Math.floor(sorted.length / 2)]];
    return lower === upper ? FEELINGS[lower] : `${FEELINGS[lower]}～${FEELINGS[upper]}`;
  }

  function medianNumber(values) {
    if (!values.length) return null;
    const sorted = values.slice().sort((a, b) => a - b);
    return (sorted[Math.floor((sorted.length - 1) / 2)] + sorted[Math.floor(sorted.length / 2)]) / 2;
  }

  function summarizeFeelings(completed, minimumDays) {
    const distribution = ORDER.slice().reverse().map(feeling => ({ feeling, label: FEELINGS[feeling], days: completed.filter(row => row.feeling === feeling).length }));
    const enough = completed.length >= minimumDays;
    const sleepHours = completed.map(row => row.sleepHours).filter(value => typeof value === "number"
      && Number.isFinite(value) && value >= 0 && value <= 24 && Number.isInteger(value * 2));
    return {
      minimumDays, status: enough ? "ready" : "insufficient",
      medianLabel: enough ? medianLabel(completed.map(row => ORDER.indexOf(row.feeling))) : null,
      medianSleepHours: sleepHours.length >= minimumDays ? medianNumber(sleepHours) : null,
      distribution
    };
  }

  function summarize(days, entries, today, retentionStart, minimumDays) {
    const elapsed = days.filter(day => day <= today);
    const retained = elapsed.filter(day => day >= retentionStart);
    const completed = retained.map(day => entries.get(day)).filter(row => row?.status === "completed");
    const skippedDays = retained.filter(day => entries.get(day)?.status === "skipped").length;
    return {
      startDay: days[0], endDay: days[days.length - 1],
      totalDays: days.length, elapsedDays: elapsed.length,
      completedDays: completed.length, skippedDays,
      missingDays: retained.length - completed.length - skippedDays,
      unavailableDays: elapsed.length - retained.length,
      upcomingDays: days.length - elapsed.length,
      ...summarizeFeelings(completed, minimumDays)
    };
  }

  function beverageKey(value) {
    return typeof value === "string" && Object.hasOwn(BEVERAGES, value) ? value : "unknown";
  }

  function summarizeBeverages(days, entries, today, retentionStart, minimumDays) {
    const completed = days.filter(day => day <= today && day >= retentionStart)
      .map(day => entries.get(day)).filter(row => row?.status === "completed");
    // Mutually exclusive groups keep a day with both drinks from voting twice.
    // Missing/legacy intake data stays unknown, never silently becomes "none".
    return Object.entries(BEVERAGES).map(([key, label]) => {
      const group = completed.filter(row => beverageKey(row.beverage) === key);
      return { key, label, days: group.length, ...summarizeFeelings(group, minimumDays) };
    });
  }

  function report(source, { period = "week", offset = 0, nowMs = Date.now(), dailyDetails = false } = {}) {
    if (period !== "week" && period !== "month") throw new Error("请选择周或月分析。");
    if (!Number.isSafeInteger(offset) || offset > 0) throw new Error("请选择当前或之前的周期。");
    if (typeof nowMs !== "number" || !Number.isFinite(nowMs) || nowMs < 0 || nowMs >= 8640000000000000) throw new Error("分析需要有效的当前时间。");
    const todayDate = new Date(nowMs); todayDate.setHours(12, 0, 0, 0);
    const today = key(todayDate);
    const retentionDate = shift(todayDate, 1 - RETENTION_DAYS);
    const retentionStartDay = key(retentionDate);
    const currentStart = period === "week" ? weekStart(todayDate) : monthStart(todayDate);
    const earliestStart = period === "week" ? weekStart(retentionDate) : monthStart(retentionDate);
    // Bound navigation by retained calendar dates, including an explicitly
    // partial first period. Never offer a future or fabricated older period.
    let minimumOffset = 0;
    for (let cursor = currentStart; cursor > earliestStart; minimumOffset--) {
      cursor = period === "week" ? shift(cursor, -7) : monthShift(cursor, -1);
    }
    offset = Math.max(minimumOffset, offset);
    const start = period === "week" ? shift(currentStart, offset * 7) : monthShift(currentStart, offset);
    const end = period === "week" ? shift(start, 6) : shift(monthShift(start, 1), -1);
    const entries = new Map();
    for (const row of Array.isArray(source) ? source : []) {
      if (!row || !parseDay(row.day) || row.day < retentionStartDay || row.day > today
          || typeof row.atMs !== "number" || !Number.isFinite(row.atMs) || row.atMs < 0 || row.atMs > nowMs
          || (row.status === "completed" && typeof row.feelingAtMs === "number" && Number.isFinite(row.feelingAtMs)
            && row.feelingAtMs < 8640000000000000 && row.feelingAtMs > nowMs)
          || (row.status !== "skipped" && (row.status !== "completed" || !Object.hasOwn(FEELINGS, row.feeling)))) continue;
      const existing = entries.get(row.day);
      if (!existing || existing.atMs <= row.atMs) entries.set(row.day, row);
    }
    const days = daysBetween(start, end);
    const rows = [];
    if (period === "week" || dailyDetails) {
      for (const day of days) {
        const row = entries.get(day);
        rows.push({ ...summarize([day], entries, today, retentionStartDay, MINIMUM_DAYS.week), label: `${Number(day.slice(5, 7))}/${Number(day.slice(8))}`,
          dayStatus: day > today ? "upcoming" : day < retentionStartDay ? "unavailable" : row?.status || "missing",
          feeling: row?.status === "completed" ? row.feeling : null,
          feelingLabel: row?.status === "completed" ? FEELINGS[row.feeling] : null,
          beverage: row?.status === "completed" && beverageKey(row.beverage) !== "unknown" ? row.beverage : null,
          beverageLabel: row?.status === "completed" ? BEVERAGES[beverageKey(row.beverage)] : null,
          sleepHours: row?.status === "completed" && typeof row.sleepHours === "number" && Number.isFinite(row.sleepHours)
            && row.sleepHours >= 0 && row.sleepHours <= 24 && Number.isInteger(row.sleepHours * 2) ? row.sleepHours : null });
      }
    } else {
      for (let cursor = start; cursor <= end;) {
        const sunday = shift(weekStart(cursor), 6);
        const rowEnd = sunday < end ? sunday : end;
        const row = summarize(daysBetween(cursor, rowEnd), entries, today, retentionStartDay, MINIMUM_DAYS.week);
        row.label = `${Number(row.startDay.slice(5, 7))}/${Number(row.startDay.slice(8))}–${Number(row.endDay.slice(5, 7))}/${Number(row.endDay.slice(8))}`;
        rows.push(row);
        cursor = shift(rowEnd, 1);
      }
    }
    return {
      period, offset, ...summarize(days, entries, today, retentionStartDay, MINIMUM_DAYS[period]),
      retentionStartDay, retentionPartial: key(start) < retentionStartDay,
      isCurrent: offset === 0, canPrevious: offset > minimumOffset, canNext: offset < 0,
      beverageGroups: summarizeBeverages(days, entries, today, retentionStartDay, MINIMUM_DAYS[period]),
      rows
    };
  }

  scope.AttentionEnergyAnalysis = Object.freeze({ report, FEELINGS, BEVERAGES, MINIMUM_DAYS, RETENTION_DAYS });
})(typeof window === "undefined" ? globalThis : window);
