import { cn } from 'cn'
import { SendHorizontal, Sparkles, Square } from 'lucide-react'
import { useId, useRef, useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { DictationRow, MicButton } from '@/features/voice/Dictate'
import { useDictation } from '@/features/voice/lib'
import { useT } from '@/i18n'
import { sendsMessage } from '@/lib/keys'
import type { ModelChoice } from '@/lib/useModelChoice'
import { AttachButton, DraftList } from './Files'
import { useFileDrop, type DraftFiles } from './files'
import { OptionList, OptionPills, type Option } from './Options'

const modelOption = (choice: ModelChoice, t: ReturnType<typeof useT>): Option => {
  const model = choice.models.find((m) => m.id === choice.model)
  return {
    id: 'model',
    icon: Sparkles,
    label: t('model.label'),
    rest: t('model.auto'),
    value: model?.name ?? '',
    clear: () => choice.set(''),
    note: t('model.hint'),
    chosen: model?.id ?? '',
    onPick: choice.set,
    items: [
      { id: '', name: t('model.auto') },
      ...choice.models.map((m) => ({ id: m.id, name: m.name, note: t(`model.${m.kind}`) })),
    ],
  }
}

/** Send, or stop while a reply streams; `talk` in its place while there is nothing to send. */
function SendButton(p: {
  pending: boolean
  ready: boolean
  onStop?: () => void
  talk?: ReactNode
}) {
  const t = useT()
  if (p.talk && !p.ready && !p.pending) return p.talk
  if (p.pending && p.onStop)
    return (
      <Button
        type="button"
        size="icon"
        variant="outline"
        className="size-9 shrink-0 rounded-full pointer-coarse:size-11"
        aria-label={t('coach.stop')}
        onClick={p.onStop}
      >
        <Square />
      </Button>
    )
  return (
    <Button
      type="submit"
      size="icon"
      className="size-9 shrink-0 rounded-full pointer-coarse:size-11"
      aria-label={t('coach.send')}
      disabled={!p.ready}
      loading={p.pending}
    >
      {!p.pending && <SendHorizontal />}
    </Button>
  )
}

/** The one message box (chat, Today, Work): files, the text, send, and under them one
 *  pill for each choice (a screen's own `options`, then the model). When room is short the open list
 *  scrolls: the text and Send never leave the window. */
export function MessageField(p: {
  label: string
  placeholder: string
  maxLength?: number
  text: string
  setText: (text: string) => void
  draft: DraftFiles
  choice: ModelChoice
  /** A message is on its way: with `onStop` the person may write the next one and stop this one. */
  pending: boolean
  onSend: () => void
  onStop?: () => void
  options?: Option[]
  /** The chat can be talked with: shown in the place of Send while the box is empty. */
  talk?: ReactNode
}) {
  const t = useT()
  const hint = useId()
  const panel = useId()
  const pill = useRef<HTMLElement>(null)
  const [view, setView] = useState('') // the option whose list is open
  const { draft, choice, pending } = p
  const drop = useFileDrop(draft, pending)
  const show = (next: string) => {
    if (next) pill.current = document.activeElement as HTMLElement
    setView(next)
  }
  const close = () => {
    setView('')
    pill.current?.focus() // the row that had the focus is gone
  }
  const field = useRef<HTMLTextAreaElement>(null)
  const mic = useDictation(p, field)
  const ready = !!p.text.trim() || draft.files.length > 0
  const send = () => {
    if (!ready || pending) return
    setView('')
    p.onSend()
  }
  const options = [...(p.options ?? []), ...(choice.models.length ? [modelOption(choice, t)] : [])]
  const open = options.find((o) => o.id === view)
  return (
    <form
      className="flex min-h-0 flex-col bg-paper pt-2 pb-1"
      onSubmit={(e) => {
        e.preventDefault()
        send()
      }}
      onKeyDown={(e) => e.key === 'Escape' && (view ? close() : mic.escape())}
    >
      <div
        {...drop.box}
        className={cn(
          'flex min-h-0 flex-col gap-1 rounded-[1.5rem] border border-ink/30 bg-sheet p-1 focus-within:border-ink/60 focus-within:ring-3 focus-within:ring-ring/30',
          drop.over && 'border-vermilion',
        )}
      >
        <DraftList draft={draft} disabled={pending} />
        <DictationRow mic={mic} />
        <div className="flex shrink-0 items-end gap-1">
          <AttachButton draft={draft} disabled={pending} />
          <textarea
            ref={field}
            aria-label={p.label}
            aria-describedby={hint}
            rows={1}
            value={p.text}
            maxLength={p.maxLength}
            readOnly={pending && !p.onStop}
            placeholder={p.placeholder}
            onChange={(e) => p.setText(e.target.value)}
            onPaste={drop.onPaste}
            onKeyDown={(e) => {
              if (!sendsMessage(e)) return
              e.preventDefault()
              send()
            }}
            className="max-h-40 min-h-9 min-w-0 flex-1 resize-none bg-transparent px-1 py-1.5 text-base outline-none [field-sizing:content] pointer-coarse:min-h-11 pointer-coarse:py-2.5"
          />
          <MicButton mic={mic} />
          <SendButton pending={pending} ready={ready} onStop={p.onStop} talk={p.talk} />
        </div>
        {options.length > 0 && (
          <OptionPills options={options} view={view} panel={panel} disabled={pending} show={show} />
        )}
        <div
          id={panel}
          hidden={!open}
          className="relative min-h-0 overflow-y-auto border-t border-rule px-3 pb-1"
        >
          {open && <OptionList key={open.id} option={open} disabled={pending} done={close} />}
        </div>
      </div>
      <p id={hint} className="sr-only">
        {t('coach.composer_hint')}
      </p>
    </form>
  )
}
