const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');

const workspace = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(workspace, 'src/Preview/attention-timer.html'), 'utf8');
const context = vm.createContext({});
vm.runInContext(html.match(/<script>([\s\S]*?)<\/script>/)[1], context);
vm.runInContext(fs.readFileSync(path.join(workspace, 'src/Preview/task-journal.js'), 'utf8'), context);
const { Timer } = context.AttentionTimerCore;
const { Journal, MAX_ENTRIES, RETENTION_MS } = context.AttentionTaskJournal;
const now = new Date(2026, 10, 26, 12).getTime();
const plain = value => JSON.parse(JSON.stringify(value));
const total = rows => rows.reduce((sum, row) => sum + row.focusSeconds + row.recoverySeconds, 0);
function connected(savedTimer, savedJournal, when = now) {
  const timer = new Timer(savedTimer, when);
  const journal = new Journal(savedJournal, when);
  timer.onCredit = event => journal.credit(event);
  timer.onStop = () => journal.stop();
  return { timer, journal };
}
function rows(pair, range = 'today', when = now) {
  return pair.journal.records({ range, nowMs: when, cycleStartMs: pair.timer.view().cycleStartMs });
}

const history = new Journal(undefined, now);
for (let index = 0; index < 25; index++) history.remember(`任务 ${index}`, now + index);
assert.equal(history.recent().length, 20);
assert.equal(history.recent()[0].text, '任务 24');
history.remember('  任务 10  ', now + 30);
assert.equal(history.recent()[0].text, '任务 10');
assert.equal(history.recent().filter(item => item.text === '任务 10').length, 1);
assert.equal(history.remember('  \n ', now), false);
assert.equal(history.serialize().entries.length, 0, 'Typing and remembering do not fabricate usage');
assert.equal(new Journal(history.serialize(), now + 50).recent()[0].text, '任务 10');
const copied = history.recent(); copied[0].text = 'mutated';
assert.equal(history.recent()[0].text, '任务 10', 'Returned history cannot mutate persisted state');

const active = connected();
active.timer.setTask('写方案', now);
active.timer.start(now);
for (let index = 1; index <= 10; index++) active.timer.tick(now + index * 250, 250);
assert.equal(rows(active)[0].focusSeconds, 2.5);
assert.equal(rows(active).length, 1, 'Repeated ticks accumulate within one continuous segment');
active.timer.tick(now + 2500, 0);
assert.equal(rows(active)[0].focusSeconds, 2.5, 'Zero elapsed time cannot add use');
active.timer.pause(now + 2500);
active.timer.tick(now + 10000, 7500);
assert.equal(total(rows(active)), 2.5, 'Paused wall time is excluded');
active.timer.start(now + 10000);
active.timer.tick(now + 11000, 1000);
assert.equal(rows(active).length, 2, 'Resume starts a separate segment');
active.timer.setTask('读资料', now + 11000);
active.timer.start(now + 11000);
active.timer.tick(now + 13000, 2000);
assert.equal(rows(active)[0].task, '读资料');
assert.equal(total(rows(active)), active.timer.view().usedSeconds, 'Journal totals match actually credited timer use');
assert.equal(rows(active, 'today')[0].endMs, now + 13000);
const durationOrder = active.journal.records({ range: 'today', sort: 'duration', nowMs: now + 13000, cycleStartMs: active.timer.view().cycleStartMs });
assert.equal(durationOrder[0].focusSeconds, 2.5);

const restored = connected(active.timer.serialize(), active.journal.serialize(), now + 14000);
assert.equal(restored.timer.view().running, false);
restored.timer.start(now + 14000);
restored.timer.tick(now + 15000, 1000);
assert.equal(rows(restored).length, 4, 'Reload never merges a new run into the previous segment');
restored.timer.setTask('', now + 15000);
restored.timer.start(now + 15000);
restored.timer.tick(now + 16000, 1000);
assert.equal(rows(restored)[0].task, '未命名任务');

const nearBoundary = new Timer(undefined, now).serialize();
nearBoundary.task = '专注测试'; nearBoundary.focusUsedSeconds = 14399.5;
const boundary = connected(nearBoundary);
boundary.timer.start(now);
boundary.timer.tick(now + 1000, 1000);
assert.equal(total(rows(boundary)), 0.5, 'Only the usable fraction before the full focus limit is recorded');
assert.equal(rows(boundary)[0].endMs, now + 500, 'Boundary entry ends when time was actually consumed');
assert.equal(boundary.timer.view().running, false);
assert.equal(boundary.timer.start(now + 1000), false);
boundary.timer.tick(now + 2000, 1000);
assert.equal(rows(boundary).length, 1);
assert.equal(rows(boundary)[0].recoverySeconds, 0);
assert.equal(rows(boundary)[0].phase, 'focus');
assert.equal(rows(boundary)[0].focusSeconds, 0.5);

const atEnd = new Date(2026, 10, 27, 6, 59, 59).getTime();
const overnight = connected(undefined, undefined, atEnd);
const oldCycle = overnight.timer.view().cycleStartMs;
overnight.timer.start(atEnd);
overnight.timer.tick(atEnd + 2000, 2000);
assert.equal(overnight.timer.view().usedSeconds, 0);
assert.equal(rows(overnight, 'today', atEnd + 2000).length, 0, 'New budget cycle excludes yesterday\'s entries');
const oldRows = overnight.journal.records({ range: 'month', nowMs: atEnd + 2000, cycleStartMs: oldCycle });
assert.equal(oldRows.length, 1);
assert.equal(oldRows[0].cycleStartMs, oldCycle);
assert.equal(oldRows[0].focusSeconds, 1, 'Cross-refresh tick records only time before the boundary');
assert.equal(oldRows[0].endMs, atEnd + 1000);

const reset = connected();
reset.timer.adjustRemainingMinutes(90, now);
const beforeReset = reset.timer.view();
reset.timer.updateSettings({ budgetMinutes: 240, resetTime: '05:00' }, now, { preserveToday: true });
assert.equal(reset.timer.view().budgetMinutes, beforeReset.budgetMinutes, 'Reset preferences does not replace an unused manual budget');
assert.equal(reset.timer.view().remainingSeconds, beforeReset.remainingSeconds);
assert.equal(reset.timer.view().settings.budgetMinutes, 240);
reset.timer.start(now); reset.timer.tick(now + 1000, 1000); reset.timer.pause(now + 1000);
const beforeUsedReset = plain(reset.timer.serialize());
reset.timer.updateSettings({ budgetMinutes: 240, resetTime: '04:00' }, now + 1000, { preserveToday: true });
assert.equal(reset.timer.view().usedSeconds, 1);
assert.equal(reset.timer.view().remainingSeconds, beforeUsedReset.activeSettings.budgetMinutes * 60 - 1);
assert.equal(total(rows(reset)), 1);

const retained = new Journal(undefined, now);
const cycle = active.timer.view().cycleStartMs;
for (let index = 0; index < MAX_ENTRIES + 10; index++) {
  retained.credit({ task: '记录', phase: 'focus', cycleStartMs: cycle, startMs: now + index * 1000, endMs: now + index * 1000 + 100, seconds: 0.1 });
  retained.stop();
}
assert.equal(retained.serialize().entries.length, MAX_ENTRIES);
assert.equal(retained.records({ range: 'month', nowMs: now + RETENTION_MS + 1000000 }).length, 0);
const validEntry = plain(rows(active)[0]);
const dirty = {
  version: 1,
  recent: [{ text: '', at: now }, { text: '有效', at: now }, { text: '有效', at: now - 1 }, { text: '坏', at: Infinity }],
  entries: [validEntry, validEntry,
    { ...validEntry, id: 'bad-time', endMs: NaN },
    { ...validEntry, id: 'bad-duration', focusSeconds: -1 },
    { ...validEntry, id: 'oversize', focusSeconds: 999999 },
    { ...validEntry, id: 'mixed-phase', recoverySeconds: 1 },
    { ...validEntry, id: 'bad-start', startMs: validEntry.endMs + 1 },
    { ...validEntry, id: 'future', endMs: now + 99999999 }]
};
const sanitized = new Journal(dirty, now + 20000);
assert.equal(sanitized.serialize().entries.length, 1);
assert.equal(sanitized.recent().length, 1);
assert.equal(sanitized.credit({ ...validEntry, seconds: Infinity }), false);
assert.equal(sanitized.credit({ ...validEntry, seconds: -2 }), false);
assert.equal(sanitized.credit({ ...validEntry, phase: 'unknown', seconds: 1 }), false);

// Deleting an analysis record must not refund time or remove another segment.
const deletion = connected();
deletion.timer.setTask('隐私记录测试', now);
deletion.journal.remember('隐私记录测试', now);
deletion.timer.start(now); deletion.timer.tick(now + 5000, 5000); deletion.timer.pause(now + 5000);
deletion.timer.start(now + 6000); deletion.timer.tick(now + 7000, 1000); deletion.timer.pause(now + 7000);
deletion.timer.setTask('保留记录测试', now + 8000);
deletion.journal.remember('保留记录测试', now + 8000);
deletion.timer.start(now + 8000); deletion.timer.tick(now + 10000, 2000); deletion.timer.pause(now + 10000);
const beforeDelete = plain(deletion.journal.serialize());
const beforeDeleteTimer = plain(deletion.timer.serialize());
const target = beforeDelete.entries[0];
const removal = deletion.journal.remove(target.id);
assert.equal(removal.entry.id, target.id);
assert.equal(removal.wasActive, false);
assert.equal(deletion.journal.serialize().entries.length, 2);
assert.equal(deletion.journal.serialize().entries.filter(item => item.task === target.task).length, 1, 'Only the chosen segment is removed');
assert(!deletion.journal.recent().some(item => item.text === target.task), 'Matching recent input is removed by default');
assert(deletion.journal.recent().some(item => item.text === '保留记录测试'));
assert.deepEqual(plain(deletion.timer.serialize()), beforeDeleteTimer, 'Record deletion does not refund elapsed time or change budget');
const afterDelete = plain(deletion.journal.serialize());
for (const id of [target.id, 'missing-record', null, undefined, 42]) {
  assert.equal(deletion.journal.remove(id), null);
  assert.deepEqual(plain(deletion.journal.serialize()), afterDelete, 'Missing or repeated deletion is a no-op');
}
const deletedReload = new Journal(deletion.journal.serialize(), now + 11000);
assert(!deletedReload.serialize().entries.some(item => item.id === target.id), 'Reload cannot resurrect a deleted entry');
assert(!deletedReload.recent().some(item => item.text === target.task));
assert.equal(deletion.journal.restoreRemoval(removal), true);
assert.deepEqual(plain(deletion.journal.serialize()), beforeDelete, 'Ordinary failed-save rollback restores precisely the removed data');
assert.equal(deletion.journal.restoreRemoval(removal), false, 'Repeated rollback does not duplicate a segment');
assert.deepEqual(plain(deletion.journal.serialize()), beforeDelete);
const keepRecentRemoval = deletion.journal.remove(target.id, { forgetRecent: false });
assert(deletion.journal.recent().some(item => item.text === target.task), 'History can be retained when explicitly requested');
assert.equal(deletion.journal.restoreRemoval(keepRecentRemoval), true);

// While a deletion waits on disk, another task may keep receiving credited time.
const concurrentRemoval = deletion.journal.remove(target.id);
deletion.timer.start(now + 11000); deletion.timer.tick(now + 13000, 2000);
deletion.journal.remember('删除后新增的输入', now + 12000);
deletion.journal.remember(target.task, now + 13000);
const newerActiveID = deletion.journal.activeRecordID();
const newerSegment = plain(deletion.journal.serialize().entries.find(item => item.id === newerActiveID));
assert.equal(deletion.journal.restoreRemoval(concurrentRemoval), true);
assert.equal(deletion.journal.activeRecordID(), newerActiveID, 'Rollback must not resume the old segment or stop the new one');
assert.deepEqual(plain(deletion.journal.serialize().entries.find(item => item.id === newerActiveID)), newerSegment, 'Rollback preserves concurrent credits');
assert.equal(deletion.journal.recent()[0].text, target.task);
assert.equal(deletion.journal.recent()[0].at, now + 13000, 'Rollback preserves newer reuse of the same task');
assert(deletion.journal.recent().some(item => item.text === '删除后新增的输入'));
concurrentRemoval.entry.task = 'mutated rollback object';
assert.equal(deletion.journal.serialize().entries.find(item => item.id === target.id).task, target.task, 'Restored records do not alias the rollback token');

const deletingActive = connected();
deletingActive.timer.setTask('运行中片段', now);
deletingActive.timer.start(now); deletingActive.timer.tick(now + 1000, 1000);
const deletedActiveID = deletingActive.journal.activeRecordID();
const activeRemoval = deletingActive.journal.remove(deletedActiveID);
assert.equal(activeRemoval.wasActive, true);
assert.equal(deletingActive.journal.activeRecordID(), null);
deletingActive.timer.tick(now + 2000, 1000);
assert.notEqual(deletingActive.journal.activeRecordID(), deletedActiveID, 'New credit after deletion starts a fresh segment');
assert.equal(deletingActive.timer.view().usedSeconds, 2);
assert.equal(total(rows(deletingActive)), 1, 'A deleted segment is intentionally absent from analysis, while total budget usage remains');

const boundedRollback = new Journal(beforeDelete, now + 10000);
const boundedRemoval = boundedRollback.remove(target.id);
for (let index = 0; index < 20; index++) boundedRollback.remember(`新的历史 ${index}`, now + 11000 + index);
assert.equal(boundedRollback.restoreRemoval(boundedRemoval), true);
assert.equal(boundedRollback.recent().length, 20);
assert.equal(boundedRollback.recent()[0].text, '新的历史 19');
assert(!boundedRollback.recent().some(item => item.text === target.task), 'Rollback cannot displace 20 newer input entries');

const expiredRollback = new Journal(beforeDelete, now + 10000);
const expiredRemoval = expiredRollback.remove(target.id);
expiredRollback.records({ range: 'month', nowMs: now + RETENTION_MS + 20000 });
assert.equal(expiredRollback.restoreRemoval(expiredRemoval), false, 'Rollback never restores expired history');
const malformedBefore = plain(expiredRollback.serialize());
assert.equal(expiredRollback.restoreRemoval({ entry: { ...target, focusSeconds: -1 } }), false);
assert.equal(expiredRollback.restoreRemoval(null), false);
assert.deepEqual(plain(expiredRollback.serialize()), malformedBefore);

const fullRollback = new Journal(beforeDelete, now + 10000);
const fullRemoval = fullRollback.remove(target.id);
for (let index = 0; index < MAX_ENTRIES; index++) {
  const at = now + 20000 + index * 1000;
  fullRollback.credit({ task: `新片段 ${index}`, phase: 'focus', cycleStartMs: cycle, startMs: at, endMs: at + 100, seconds: 0.1 });
  fullRollback.stop();
}
const fullBeforeRestore = plain(fullRollback.serialize());
assert.equal(fullRollback.restoreRemoval(fullRemoval), false, 'A rollback cannot exceed the retained-entry capacity');
assert.deepEqual(plain(fullRollback.serialize()), fullBeforeRestore, 'A full rollback never discards post-deletion records');

// Manual records retain actual durations beyond the daily allowance; native
// timer records keep their original accounting limits when sanitizing reloads.
const manualLongNow = now + 7 * 3600000;
let longJournal = new Journal(undefined, manualLongNow);
const focusLong = longJournal.addManual({ task: '超预算专注', phase: 'focus', cycleStartMs: now,
  startMs: now, endMs: now + 4.5 * 3600000 }, manualLongNow);
// Recovery remains readable only as a persisted pre-1.19 historical record.
const recoveryLong = { id: 'legacy-manual-recovery', task: '历史用时', phase: 'recovery', cycleStartMs: now,
  startMs: focusLong.endMs, endMs: focusLong.endMs + 3600000, focusSeconds: 0, recoverySeconds: 3600, source: 'manual' };
longJournal = new Journal({ ...longJournal.serialize(), entries: [...longJournal.serialize().entries, recoveryLong] }, manualLongNow);
const longSnapshot = plain(longJournal.serialize());
assert.equal(new Journal(longSnapshot, manualLongNow).serialize().entries.length, 2);
for (const entry of [focusLong, recoveryLong]) {
  const token = longJournal.remove(entry.id);
  assert.equal(token.entry.focusSeconds + token.entry.recoverySeconds, (entry.endMs - entry.startMs) / 1000);
  assert.equal(longJournal.restoreRemoval(token), true, 'Long manual deletion rollback retains the complete duration');
  assert.deepEqual(plain(longJournal.serialize()), longSnapshot);
}
const dirtyLong = { version: 1, entries: [
  focusLong, recoveryLong,
  { ...focusLong, id: 'manual-under-counted', focusSeconds: 12600 },
  { ...recoveryLong, id: 'manual-over-counted', recoverySeconds: 3601 },
  { ...focusLong, id: 'manual-mixed', recoverySeconds: 1 },
  { ...focusLong, id: 'manual-no-span', endMs: focusLong.startMs },
  { ...focusLong, id: 'manual-future', startMs: manualLongNow - 1000, endMs: manualLongNow + 60001, focusSeconds: 61.001 },
  { ...focusLong, id: 'manual-old-cycle', cycleStartMs: focusLong.endMs - 49 * 3600000 - 1 },
  { ...focusLong, id: 'manual-too-long', cycleStartMs: manualLongNow - 50 * 3600000,
    startMs: manualLongNow - 50 * 3600000, endMs: manualLongNow, focusSeconds: 50 * 3600 },
  { ...focusLong, id: 'oversize-mac-focus', source: 'mac' },
  { ...recoveryLong, id: 'oversize-mac-recovery', source: 'mac' }
] };
assert.deepEqual(plain(new Journal(dirtyLong, manualLongNow).serialize().entries), longSnapshot.entries,
  'Only exact actual-span manual records bypass the native timer ceilings');
const removedLong = longJournal.remove(focusLong.id);
const afterLongRemoval = plain(longJournal.serialize());
for (const overrides of [{ focusSeconds: 12600 }, { focusSeconds: NaN }, { endMs: focusLong.startMs }, { source: 'mac' }]) {
  assert.equal(longJournal.restoreRemoval({ ...removedLong, entry: { ...removedLong.entry, ...overrides } }), false);
  assert.deepEqual(plain(longJournal.serialize()), afterLongRemoval, 'Malformed long rollback tokens do not alter the journal');
}
assert.equal(longJournal.restoreRemoval(removedLong), true);
// A small wall-clock correction after a successful save must not erase a
// completed manual interval when reloading or building the next save candidate.
const beforeClockChange = new Journal(undefined, now);
const clockRecord = beforeClockChange.addManual({ task: '校时前完成的长补记', phase: 'focus',
  cycleStartMs: now - 8 * 3600000, startMs: now - 4.5 * 3600000, endMs: now }, now);
const clockSnapshot = plain(beforeClockChange.serialize());
const rolledClock = now - 30000;
const clockReload = new Journal(clockSnapshot, rolledClock);
assert.deepEqual(plain(clockReload.serialize()), clockSnapshot, 'A 30-second clock rollback preserves the complete saved interval');
const clockCandidate = new Journal(clockReload.serialize(), rolledClock);
clockCandidate.addManual({ task: '校时后新增的过去时段', phase: 'focus',
  cycleStartMs: now - 8 * 3600000, startMs: now - 6 * 3600000, endMs: now - 5 * 3600000 }, rolledClock);
assert.equal(clockCandidate.serialize().entries.length, 2);
assert.deepEqual(plain(clockCandidate.serialize().entries.find(row => row.id === clockRecord.id)), plain(clockRecord),
  'Creating and saving another candidate does not discard or shorten the earlier record');
assert.equal(new Journal(clockCandidate.serialize(), rolledClock).serialize().entries.length, 2);
const beforeFutureInput = plain(clockCandidate.serialize());
assert.throws(() => clockCandidate.addManual({ task: '新建未来时间仍被拒绝', phase: 'focus',
  cycleStartMs: now - 8 * 3600000, startMs: rolledClock - 1000, endMs: rolledClock + 1 }, rolledClock), /未来/);
assert.deepEqual(plain(clockCandidate.serialize()), beforeFutureInput, 'Rejecting future input leaves both saved records unchanged');
assert.equal(new Journal(clockSnapshot, now - 60000).serialize().entries.length, 1, 'Persisted clock tolerance includes exactly one minute');
assert.equal(new Journal(clockSnapshot, now - 60001).serialize().entries.length, 0, 'Clearly future persisted entries still exceed the existing tolerance');

const nativeLimits = new Journal(undefined, manualLongNow);
assert.equal(nativeLimits.credit({ task: '原生超限', phase: 'focus', cycleStartMs: now, startMs: now, endMs: focusLong.endMs, seconds: 16200 }), false);
assert.equal(nativeLimits.credit({ task: '原生超限', phase: 'recovery', cycleStartMs: now, startMs: now, endMs: now + 3600000, seconds: 3600 }), false);

const fullFocus = new Journal(undefined, now + 14400000);
assert.equal(fullFocus.credit({ task: '完整专注', phase: 'focus', cycleStartMs: now, startMs: now, endMs: now + 12600000, seconds: 12600 }), true);
assert.equal(fullFocus.credit({ task: '完整专注', phase: 'focus', cycleStartMs: now, startMs: now + 12600000, endMs: now + 14400000, seconds: 1800 }), true);
assert.equal(fullFocus.serialize().entries.length, 1, 'The old 210-minute boundary does not split continuous focus');
assert.equal(fullFocus.serialize().entries[0].focusSeconds, 14400);
assert.deepEqual(plain(new Journal(fullFocus.serialize(), now + 14400000).serialize()), plain(fullFocus.serialize()), 'A full four-hour Mac segment survives reload');
const focusSnapshot = plain(fullFocus.serialize()), activeBeforeReject = fullFocus.activeRecordID();
assert.equal(fullFocus.credit({ task: '禁止新增恢复', phase: 'recovery', cycleStartMs: now, startMs: now + 14400000, endMs: now + 14401000, seconds: 1 }), false);
assert.throws(() => fullFocus.addManual({ task: '禁止补记恢复', phase: 'recovery', cycleStartMs: now,
  startMs: now + 14400000, endMs: now + 14401000 }, now + 14401000), /有效的专注时段/);
assert.deepEqual(plain(fullFocus.serialize()), focusSnapshot, 'Removed write types cannot mutate persisted records');
assert.equal(fullFocus.activeRecordID(), activeBeforeReject, 'Rejected recovery cannot interrupt the active focus record');
const oneCredit = new Journal(undefined, now + 14400000);
assert.equal(oneCredit.credit({ task: '完整四小时回调', phase: 'focus', cycleStartMs: now, startMs: now, endMs: now + 14400000, seconds: 14400 }), true);
assert.equal(oneCredit.credit({ task: '超限回调', phase: 'focus', cycleStartMs: now, startMs: now, endMs: now + 14401000, seconds: 14401 }), false);

const legacyMacRecovery = { id: 'legacy-mac-recovery', task: '历史用时', phase: 'recovery', cycleStartMs: now,
  startMs: now, endMs: now + 1800000, focusSeconds: 0, recoverySeconds: 1800, source: 'mac' };
const legacyMacJournal = new Journal({ version: 1, entries: [legacyMacRecovery] }, now + 1800000);
assert.deepEqual(plain(legacyMacJournal.serialize().entries), [legacyMacRecovery]);
const legacyRemoval = legacyMacJournal.remove(legacyMacRecovery.id);
assert.equal(legacyMacJournal.restoreRemoval(legacyRemoval), true, 'Rollback can restore existing legacy recovery without a new write API');
assert.deepEqual(plain(legacyMacJournal.serialize().entries), [legacyMacRecovery]);

console.log('Passed journal MRU20, exact accounting, boundaries, reload, retention, deletion scope, budget preservation, history removal, concurrent rollback, long manual reload/rollback, small clock corrections and source-specific corrupt-state validation.');
