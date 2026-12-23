import { Choice } from '@/features/settings/Choices'
import { CHOICES, MOTIONS, useMotion, useSeasons } from './calendar'
import { useSeasonText } from './messages'

/** Which festivals dress the page, or none, and whether things move: in the season's own panel and in Settings, Appearance. */
export function SeasonChoice() {
  const w = useSeasonText()
  const [choice, set] = useSeasons()
  const [motion, setMotion] = useMotion()
  return (
    <>
      <Choice
        label={w('choice')}
        value={choice}
        options={CHOICES.map((c) => ({ value: c, name: w(c) }))}
        onPick={set}
      >
        <p className="t-note">{w('hint')}</p>
      </Choice>
      {choice !== 'off' && (
        <Choice
          label={w('motion')}
          value={motion}
          options={MOTIONS.map((m) => ({ value: m, name: w(m) }))}
          onPick={setMotion}
        />
      )}
    </>
  )
}
