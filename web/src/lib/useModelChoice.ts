import { useState } from 'react'
import { useMe } from './me'

const KEY = 'chat_model'

const read = () => {
  try {
    return localStorage.getItem(KEY) ?? ''
  } catch {
    return '' // storage can be blocked; the choice then lasts for this page only
  }
}

/** The model the person picked, for every chat and work on this device; `undefined` = the app
 *  chooses (also when the picked one is no longer offered). */
export function useModelChoice() {
  const models = useMe().data?.chat_models ?? []
  const [picked, setPicked] = useState(read)
  const set = (id: string) => {
    setPicked(id)
    try {
      if (id) localStorage.setItem(KEY, id)
      else localStorage.removeItem(KEY)
    } catch {
      /* see read() */
    }
  }
  return { models, model: models.find((m) => m.id === picked)?.id, set }
}
export type ModelChoice = ReturnType<typeof useModelChoice>
