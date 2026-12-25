import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { useContextMenu } from '@/components/contextMenu'
import { useT } from '@/i18n'
import type { Citation } from './api'
import { CiteMenu, type CiteTarget } from './CiteMenu'
import { sameCite } from './lib'

const WIDTH = 288
type Place = { left: number; top?: number; bottom?: number }

/** One "[2]" marker. Pointing at it (or reaching it with the keyboard) shows what the source says;
 *  a click opens it in the pane; right click for the page and the link. */
export function CiteMarker({ c, n, onOpen }: { c: Citation; n: number; onOpen: () => void }) {
  const t = useT()
  const id = useId()
  const menu = useContextMenu<CiteTarget>(sameCite)
  const [place, setPlace] = useState<Place | null>(null)
  const target = { c, open: onOpen }
  const show = (e: { currentTarget: HTMLElement }) => {
    const box = e.currentTarget.getBoundingClientRect()
    const left = Math.max(8, Math.min(box.left, window.innerWidth - WIDTH - 8))
    const below = box.bottom < window.innerHeight * 0.65
    setPlace(
      below ? { left, top: box.bottom + 6 } : { left, bottom: window.innerHeight - box.top + 6 },
    )
  }
  const hide = () => setPlace(null)
  useEffect(() => {
    if (!place) return
    const key = (e: KeyboardEvent) => e.key === 'Escape' && setPlace(null)
    const gone = () => setPlace(null)
    window.addEventListener('scroll', gone, true)
    window.addEventListener('keydown', key)
    return () => {
      window.removeEventListener('scroll', gone, true)
      window.removeEventListener('keydown', key)
    }
  }, [place])
  return (
    <>
      <button
        type="button"
        aria-label={c.title}
        aria-describedby={place ? id : undefined}
        {...menu.rowProps(target)}
        onClick={() => {
          hide()
          onOpen()
        }}
        onPointerEnter={(e) => e.pointerType === 'mouse' && show(e)}
        onPointerLeave={hide}
        onFocus={(e) => e.currentTarget.matches(':focus-visible') && show(e)}
        onBlur={hide}
        className="mx-0.5 rounded px-0.5 align-super text-[0.7em] font-semibold text-vermilion underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-vermilion"
      >
        [{n}]
      </button>
      {place &&
        createPortal(
          <div
            role="tooltip"
            id={id}
            style={{ ...place, width: WIDTH }}
            className="t-ui pointer-events-none fixed z-50 space-y-1 border border-rule bg-sheet p-3 text-ink shadow-lg"
          >
            <p className="font-semibold break-words">{c.title}</p>
            {c.domain && c.domain !== c.title && <p className="text-soft">{c.domain}</p>}
            {c.quote && (
              <>
                {!c.document_id && <p className="text-soft">{t('coach.cite.found')}</p>}
                <p className="line-clamp-6 border-l-2 border-vermilion pl-2">{c.quote}</p>
              </>
            )}
          </div>,
          document.body,
        )}
      <CiteMenu menu={menu} />
    </>
  )
}
