import { createContext, useContext } from 'react'

/** How `Page` draws its header: 'daybook' inside a Daybook frame (display title, the frame's margins). */
export const PageLook = createContext<'plain' | 'daybook'>('plain')
export const usePageLook = () => useContext(PageLook)
