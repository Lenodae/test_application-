(function (scope) {
  "use strict";

  // Product defaults, not measured limits on a person's attention or health.
  const REMINDER_SECONDS = 50 * 60;
  const SNOOZE_SECONDS = 10 * 60;
  const REST_SECONDS = 5 * 60;
  const MAX_CONTINUOUS_SECONDS = 7 * 24 * 60 * 60;
  const MAX_REST_SECONDS = 24 * 60 * 60;
  const MAX_TIME = 8640000000000000;

  function validTime(value) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value < MAX_TIME;
  }

  function seconds(value, maximum) {
    return typeof value === "number" && Number.isFinite(value) && value >= 0
      ? Math.min(value, maximum) : 0;
  }

  class Tracker {
    constructor(saved, nowMs = Date.now()) {
      if (!validTime(nowMs)) throw new Error("休息提醒需要有效的当前时间。");
      const source = saved && saved.version === 1 ? saved : {};
      this._reminderMinutes = [25, 40, 50].includes(source.reminderMinutes) ? source.reminderMinutes : 50;
      this._continuousSeconds = seconds(source.continuousSeconds, MAX_CONTINUOUS_SECONDS);
      // Older saves did not distinguish a user snooze from the base interval.
      // Their only interval was 50 minutes, so a later threshold is a snooze.
      this._snoozed = source.snoozed === true || (source.snoozed === undefined
        && Number.isFinite(source.nextReminderSeconds) && source.nextReminderSeconds > REMINDER_SECONDS);
      const interval = this._reminderMinutes * 60;
      this._nextReminderSeconds = this._snoozed ? Math.min(
        seconds(source.nextReminderSeconds, MAX_CONTINUOUS_SECONDS) || interval,
        Math.max(interval, this._continuousSeconds + SNOOZE_SECONDS)
      ) : interval;
      this._resting = source.resting === true;
      this._restSeconds = this._resting ? seconds(source.restSeconds, MAX_REST_SECONDS) : 0;
      this._restLastObservedMs = this._resting && validTime(source.restLastObservedMs)
        ? source.restLastObservedMs : nowMs;
      this._advanceRest(nowMs);
    }

    _advanceRest(nowMs) {
      if (!validTime(nowMs)) throw new Error("休息提醒需要有效的当前时间。");
      if (!this._resting) return;
      // Only an explicitly started rest can accumulate wall time, including
      // across sleep/reload. A clock rollback preserves already observed rest
      // but grants no extra seconds. Work never uses this wall-time delta.
      this._restSeconds = Math.min(MAX_REST_SECONDS, this._restSeconds
        + Math.max(0, nowMs - this._restLastObservedMs) / 1000);
      this._restLastObservedMs = Math.max(this._restLastObservedMs, nowMs);
      if (this._restSeconds >= REST_SECONDS) {
        this._continuousSeconds = 0;
        this._nextReminderSeconds = this._reminderMinutes * 60;
        this._snoozed = false;
      }
    }

    setReminderMinutes(minutes, nowMs = Date.now()) {
      if (![25, 40, 50].includes(minutes)) throw new Error("休息提醒应为 25、40 或 50 分钟。");
      this._advanceRest(nowMs);
      if (minutes !== this._reminderMinutes) {
        this._reminderMinutes = minutes;
        // A day/feeling change may change the base interval, but does not
        // revoke a deliberate ten-minute snooze or invent completed rest.
        if (!this._snoozed) this._nextReminderSeconds = minutes * 60;
      }
      return this.view(nowMs);
    }

    startWork(nowMs = Date.now()) {
      this._advanceRest(nowMs);
      this._resting = false;
      this._restSeconds = 0;
      this._restLastObservedMs = nowMs;
      return this.view(nowMs);
    }

    startRest(nowMs = Date.now()) {
      this._advanceRest(nowMs);
      if (!this._resting) {
        this._resting = true;
        this._restSeconds = 0;
        this._restLastObservedMs = nowMs;
      }
      return this.view(nowMs);
    }

    tick(nowMs, trustedWorkSeconds = 0) {
      this._advanceRest(nowMs);
      // The host supplies seconds actually credited by an explicitly running
      // timer, never elapsed wall time and never manual historical entries.
      // Closing, pausing or hiding the app must not fabricate work or rest.
      if (!this._resting && typeof trustedWorkSeconds === "number"
          && Number.isFinite(trustedWorkSeconds) && trustedWorkSeconds > 0
          && trustedWorkSeconds <= MAX_CONTINUOUS_SECONDS) {
        this._continuousSeconds = Math.min(MAX_CONTINUOUS_SECONDS,
          this._continuousSeconds + trustedWorkSeconds);
      }
      return this.view(nowMs);
    }

    discardWork(trustedWorkSeconds, nowMs = Date.now()) {
      this._advanceRest(nowMs);
      if (!this._resting && Number.isFinite(trustedWorkSeconds) && trustedWorkSeconds > 0) {
        this._continuousSeconds = Math.max(0, this._continuousSeconds - trustedWorkSeconds);
      }
      return this.view(nowMs);
    }

    snooze(nowMs = Date.now()) {
      this._advanceRest(nowMs);
      if (!this._resting && this._continuousSeconds >= this._nextReminderSeconds) {
        this._nextReminderSeconds = Math.min(MAX_CONTINUOUS_SECONDS,
          this._continuousSeconds + SNOOZE_SECONDS);
        this._snoozed = true;
      }
      return this.view(nowMs);
    }

    view(nowMs = Date.now()) {
      this._advanceRest(nowMs);
      return {
        continuousSeconds: this._continuousSeconds,
        resting: this._resting,
        restSeconds: this._restSeconds,
        restComplete: this._resting && this._restSeconds >= REST_SECONDS,
        due: !this._resting && this._continuousSeconds >= this._nextReminderSeconds,
        nextReminderSeconds: this._nextReminderSeconds,
        reminderMinutes: this._reminderMinutes
      };
    }

    serialize() {
      return {
        version: 1,
        continuousSeconds: this._continuousSeconds,
        nextReminderSeconds: this._nextReminderSeconds,
        reminderMinutes: this._reminderMinutes,
        snoozed: this._snoozed,
        resting: this._resting,
        restSeconds: this._restSeconds,
        restLastObservedMs: this._resting ? this._restLastObservedMs : null
      };
    }
  }

  scope.AttentionWorkRest = Object.freeze({ Tracker, REMINDER_SECONDS, SNOOZE_SECONDS, REST_SECONDS });
})(typeof window === "undefined" ? globalThis : window);
