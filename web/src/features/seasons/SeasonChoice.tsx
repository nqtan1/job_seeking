import { Choice } from '@/features/settings/Choices'
import { CHOICES, useSeasons } from './calendar'
import { useSeasonText } from './messages'

/** Which festivals dress the page, or none: in the season's own panel and in Settings, Appearance. */
export function SeasonChoice() {
  const w = useSeasonText()
  const [choice, set] = useSeasons()
  return (
    <Choice
      label={w('choice')}
      value={choice}
      options={CHOICES.map((c) => ({ value: c, name: w(c) }))}
      onPick={set}
    >
      <p className="t-note">{w('hint')}</p>
    </Choice>
  )
}
