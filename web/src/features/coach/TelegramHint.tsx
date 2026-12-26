import { X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { Button } from '@/components/ui/button'
import { useTelegramLinked } from '@/features/inbox/api'
import { useMe } from '@/lib/me'
import { useChiefText } from './chiefText'

const KEY = 'chief-telegram-hint'

function dismissed() {
  try {
    return localStorage.getItem(KEY) === 'off'
  } catch {
    return false
  }
}

/** In the Assistant's chat, while Telegram is available and not linked. */
export function TelegramHint() {
  const text = useChiefText()
  const [hidden, setHidden] = useState(dismissed)
  const chief = !!useMe().data?.chief_enabled
  const linked = useTelegramLinked(chief && !hidden).data
  if (hidden || !chief || linked !== false) return null
  const dismiss = () => {
    setHidden(true)
    try {
      localStorage.setItem(KEY, 'off')
    } catch {
      // private mode: gone for this visit only
    }
  }
  return (
    <p className="t-ui flex items-center gap-2 text-soft">
      <span className="min-w-0 flex-1">
        {text('hint.telegram')}{' '}
        <Link to="/tools?connect=telegram" className="text-vermilion underline underline-offset-2">
          {text('hint.connect')}
        </Link>
      </span>
      <Button size="icon-sm" variant="ghost" aria-label={text('hint.dismiss')} onClick={dismiss}>
        <X />
      </Button>
    </p>
  )
}
