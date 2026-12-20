import { useEffect, useState } from 'react'

const XL = '(min-width: 1280px)'
const wideNow = () => window.matchMedia?.(XL).matches === true

/** True from the xl breakpoint: the chat list sits beside the chat; below it, it is a drawer. */
export function useWide() {
  const [wide, setWide] = useState(wideNow)
  useEffect(() => {
    const m = window.matchMedia?.(XL)
    if (!m) return
    const on = () => setWide(m.matches)
    m.addEventListener('change', on)
    return () => m.removeEventListener('change', on)
  }, [])
  return wide
}
