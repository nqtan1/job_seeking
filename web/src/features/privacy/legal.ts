/** The publisher's details come from the build (`VITE_LEGAL_*`), never from the public repo.
 *  An empty value means "hide that line". Read on call so tests can stub the env. */
export function legalInfo() {
  const get = (v: string | undefined) => v?.trim() ?? ''
  return {
    publisher: get(import.meta.env.VITE_LEGAL_PUBLISHER),
    contact: get(import.meta.env.VITE_LEGAL_CONTACT),
    address: get(import.meta.env.VITE_LEGAL_ADDRESS),
  }
}
