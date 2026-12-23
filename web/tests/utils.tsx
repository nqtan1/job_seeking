import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render } from '@testing-library/react'
import type { ReactElement } from 'react'
import { MemoryRouter, Route, Routes, type RouteObject } from 'react-router'
import { Toaster } from '@/components/Toaster'

/** Render a page with a fresh, retry-less QueryClient; `route` mounts it at a router path. */
export function renderWithApp(ui: ReactElement, route?: { at: string; path: string }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const page = route ? (
    <MemoryRouter initialEntries={[route.at]}>
      <Routes>
        <Route path={route.path} element={ui} />
      </Routes>
    </MemoryRouter>
  ) : (
    ui
  )
  return render(
    <QueryClientProvider client={client}>
      {page}
      <Toaster />
    </QueryClientProvider>,
  )
}

/** Compile every lazy route once (call in `beforeAll` with a long timeout): a test's 1 s
 *  `findBy` then measures the app, never a cold transform of a page chunk. */
export async function preloadRoutes(routes: RouteObject[]): Promise<void> {
  const loads: Promise<unknown>[] = []
  const walk = (list: RouteObject[]) => {
    for (const r of list) {
      if (typeof r.lazy === 'function') loads.push(r.lazy())
      if (r.children) walk(r.children)
    }
  }
  walk(routes)
  await Promise.all(loads)
}

/** An application sent 8 days ago without a reply: a follow-up is due. */
export const quietApp = {
  id: 'a1',
  job_id: null,
  company_name: 'Acme',
  job_title: null,
  status: 'applied',
  applied_at: null,
  updated_at: new Date(Date.now() - 8.5 * 864e5).toISOString(),
  interview_at: null,
}
