export const TICK_MS = 50
const QUIETEST = 0.01 // under this loudness (RMS, 0 to 1) it is never speech
const REMEMBER = 60 // ticks: 3 s

/** The value a share of `list` stays under. */
const quantile = (list: number[], share: number) =>
  list.toSorted((a, b) => a - b)[Math.floor((list.length - 1) * share)]

/** Tells when a person starts and stops talking, from the loudness alone.
 *
 *  A real room is never even: traffic, a fan, a phone's own noise control all make its loudness jump.
 *  So speech is loud against the room's usual level (not its quietest moment), and it is over once the
 *  sound is far from the voice just heard, even if a knock interrupts the silence.
 *  ponytail: loudness only, so a TV counts as a person; a speech model (Silero, 2 MB) if that bothers. */
export class Vad {
  speaking = false
  /** While an answer plays: louder and longer, so its own echo does not count. */
  strict = false
  private levels: number[] = []
  private room = 0 // its usual level, as it was when they began to speak
  private voice = 0 // how loud they are, slowly forgotten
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
    if (!this.speaking) {
      // a talk may begin with speech: until a second was heard, only the quietest moment is the room
      this.room = quantile(this.levels, this.levels.length < 20 ? 0 : 0.5)
      this.loud = level > this.from() ? this.loud + TICK_MS : 0
      if (this.loud < (this.strict ? 300 : 150)) return
      this.speaking = true
      this.quiet = 0
      this.voice = level
      return 'start'
    }
    // speech dips between words within 3 s: what is still there then is the room, grown louder
    this.room = Math.max(this.room, quantile(this.levels, 0.2))
    this.voice = Math.max(level, this.voice * 0.995)
    const silence = Math.max(
      QUIETEST * 0.6,
      Math.min(...this.levels) * 1.5, // a sound that never dips is no voice: a fan switched on
      this.voice * 0.2,
      Math.min(this.from() * 0.8, this.voice * 0.45), // never so high that quiet words count
    )
    const silent = level <= silence
    // a word takes the silence back within 200 ms, a knock only a part of it
    this.quiet = silent ? this.quiet + TICK_MS : Math.max(0, this.quiet - 5 * TICK_MS)
    if (this.quiet < this.pause) return
    this.reset()
    return 'end'
  }

  /** What was being said is over. */
  reset() {
    this.speaking = false
    this.loud = 0
  }

  /** Louder than this is speech. */
  private from() {
    return Math.max(QUIETEST, this.room * 2.5) * (this.strict ? 2 : 1)
  }
}
