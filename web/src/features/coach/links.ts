/** The address a link of an answer may open, or none. Only one that stands in the answer's text as it
 *  is: the server took out those the agent never read (`known_links`), and Markdown would bring some
 *  back from an entity, an escape, `//site` or `www.`. Else a page of this app, or a plain mail address. */
export function shownLink(href: string | undefined, text: string): string | undefined {
  if (!href) return undefined
  if (/^https?:\/\//i.test(href))
    return text.includes(href) || text.includes(plain(href)) ? href : undefined
  if (/^mailto:[^?]+$/i.test(href)) return href
  return /^(#|\/(?![/\\]|%5c))/i.test(href) ? href : undefined
}

/** As it was written: Markdown percent-encodes accents. */
function plain(href: string) {
  try {
    return decodeURI(href)
  } catch {
    return href
  }
}
