// Learning order only supplies a default for skills without recorded progress.
const SkillTree = (() => {
  function status(skill, progress) {
    if (progress.mastered.includes(skill.id)) return 'done'
    const manual = progress.manualStates?.[skill.id]
    if (manual) return manual
    if (progress.entries.some(e => e.id === skill.id && e.minutes > 0)) return 'active'
    return progress.unlocked?.includes(skill.id) ||
      skill.requires.every(id => progress.mastered.includes(id)) ? 'ready' : 'locked'
  }

  // Keep mastery as the single source for prerequisites. Never edit practice history.
  function setStatus(skill, progress, state) {
    if (!['locked', 'ready', 'active', 'done'].includes(state) || status(skill, progress) === state) return false
    const {id} = skill
    if (progress.unlocked) progress.unlocked = progress.unlocked.filter(item => item !== id)
    if (state === 'done') {
      delete progress.manualStates?.[id]
      progress.mastered.push(id)
    } else {
      progress.mastered = progress.mastered.filter(item => item !== id)
      progress.manualStates ??= {}
      progress.manualStates[id] = state
    }
    return true
  }

  function unlock(skill, progress) {
    if (status(skill, progress) !== 'locked') return false
    delete progress.manualStates?.[skill.id]
    progress.unlocked ??= []
    progress.unlocked.push(skill.id)
    return true
  }

  function next(skills, id) {
    return skills.filter(s => s.requires.includes(id))
  }

  function opensAfterMastery(skills, progress, id) {
    return next(skills, id).filter(s => progress.manualStates?.[s.id] !== 'locked' &&
      status(s, progress) === 'locked' &&
      s.requires.every(parent => parent === id || progress.mastered.includes(parent)))
  }

  function master(skills, progress, id) {
    const skill = skills.find(s => s.id === id)
    if (!skill || status(skill, progress) === 'done') return []
    const opened = opensAfterMastery(skills, progress, id)
    setStatus(skill, progress, 'done')
    return opened
  }

  return {status, setStatus, unlock, next, opensAfterMastery, master}
})()

if (typeof module !== 'undefined') module.exports = SkillTree
