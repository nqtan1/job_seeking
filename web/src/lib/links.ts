/** An address from the API or a tool, only when it is http(s): the one check before any `href`
 *  (a `javascript:` or `data:` address becomes no link at all). */
export const safeLink = (url: string | null | undefined) =>
  url && /^https?:\/\//i.test(url) ? url : undefined
