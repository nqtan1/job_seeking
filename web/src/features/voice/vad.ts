export const TICK_MS = 50
const QUIETEST = 0.01 // under this loudness (RMS, 0 to 1) it is never speech
const REMEMBER = 60 // ticks: speech dips between words within 3 s, a fan does not

/** Tells when a person starts and stops talking, from the loudness alone: loud against the quietest
 *  moment of the last three seconds, so it follows the room.
 *  ponytail: loudness only, so a TV counts as a person; a speech model (Silero, 2 MB) if that bothers. */
export class Vad {
  speaking = false
  /** While an answer plays: louder and longer, so its own echo does not count. */
  strict = false
  private levels: number[] = []
  private loud = 0 // ms in a row
  private quiet = 0
  private pause: number // how long a silence ends the turn

  constructor(pause = 1000) {
    this.pause = pause
  }

  /** One look, every TICK_MS. */
  hear(level: number): 'start' | 'end' | undefined {
    this.levels.push(level)
    if (this.levels.length > REMEMBER) this.levels.shift()
    const from = Math.max(QUIETEST, Math.min(...this.levels) * 2.5) * (this.strict ? 2 : 1)
    if (!this.speaking) {
      this.loud = level > from ? this.loud + TICK_MS : 0
      if (this.loud < (this.strict ? 300 : 150)) return
      this.speaking = true
      this.quiet = 0
      return 'start'
    }
    this.quiet = level > from * 0.6 ? 0 : this.quiet + TICK_MS
    if (this.quiet < this.pause) return
    this.reset()
    return 'end'
  }

  /** What was being said is over. */
  reset() {
    this.speaking = false
    this.loud = 0
  }
}
