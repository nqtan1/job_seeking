import { eventColor, type CalendarItem } from './lib'
import { useCalendarText } from './messages'

type Color = NonNullable<CalendarItem['color']>

/** The events a card will colour, under the name of their new colour. `events`: the server's lines,
 *  `colour | when | title`, sorted by colour. */
export function ColorList({ events }: { events: string }) {
  const t = useCalendarText()
  const groups = new Map<Color, { when: string; title: string }[]>()
  for (const line of events.split('\n')) {
    const [color, when, ...title] = line.split(' | ')
    const key = color as Color
    groups.set(key, [...(groups.get(key) ?? []), { when: when ?? '', title: title.join(' | ') }])
  }
  return (
    <div
      role="group"
      aria-label={t('c.new_colors')}
      tabIndex={0}
      className="relative max-h-72 space-y-3 overflow-y-auto focus-visible:outline-2 focus-visible:outline-vermilion"
    >
      {[...groups].map(([color, list]) => (
        <section key={color} style={eventColor(color)}>
          <h4 className="flex items-center gap-2 text-xs font-semibold">
            <span aria-hidden className="size-3 shrink-0 rounded-full bg-(--event)" />
            {t(`c.color.${color}`)} ({list.length})
          </h4>
          <ul className="mt-1 space-y-1 border-l-4 border-l-(--event) pl-2">
            {list.map((e, n) => (
              <li key={n} className="break-words">
                {e.title}{' '}
                <span className="text-xs text-muted-foreground tabular-nums">
                  {e.when.replace('↻', `· ${t('c.repeats')}`)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
