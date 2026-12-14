/** Google's Search Suggestion chip, which must be shown with a web-grounded answer: unmodified, in
 *  a sandboxed frame (it is third-party HTML: no scripts, no access to this page). */
export function SearchSuggestions({
  html,
  title,
  tall,
}: {
  html: string
  title: string
  /** Several searches, so several chips (a research report). */
  tall?: boolean
}) {
  return (
    <iframe
      title={title}
      srcDoc={html}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      className={`${tall ? 'h-36' : 'h-14'} w-full rounded border-0`}
    />
  )
}
