const Practice = (() => {
  function summary(entries, id, day) {
    const history = entries.filter(e => e.id === id)
    const total = history.reduce((sum, e) => sum + e.minutes, 0)
    const today = history.reduce((sum, e) => sum + (e.day === day ? e.minutes : 0), 0)
    return {history, total, today}
  }

  function record(entries, id, day, minutes, note) {
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440 || (!minutes && !note.trim())) {
      throw new Error('请填写练习时长或成果')
    }
    entries.unshift({id, day, minutes, note: note.trim()})
  }

  return {summary, record}
})()

if (typeof module !== 'undefined') module.exports = Practice
