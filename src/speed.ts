export const SPEED_MIN = 1
export const SPEED_MAX = 12

/** Scroll rate in px per second. Scales with font size so lines-per-second stays steady. */
export function pxPerSecond(speed: number, fontSize: number) {
  return speed * 9 * (fontSize / 56)
}

export function countWords(text: string) {
  const m = text.trim().match(/\S+/g)
  return m ? m.length : 0
}

/** Rough read time at a natural speaking pace (~140 words per minute). */
export function readTime(words: number) {
  const secs = Math.round((words / 140) * 60)
  if (secs < 60) return `${Math.max(secs, words ? 5 : 0)} sec`
  const m = Math.floor(secs / 60)
  const s = secs % 60
  return s >= 30 ? `${m}½ min` : `${m} min`
}

export function formatClock(totalSecs: number) {
  const s = Math.max(0, Math.round(totalSecs))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}
