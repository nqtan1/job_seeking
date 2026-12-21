import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createBrowserRouter, RouterProvider } from 'react-router'
import { routes } from '@/app/routes'
import { AnalyticsBanner } from '@/features/settings/Analytics'

// 30 s of freshness: moving between tabs shows cached data at once instead of refetching (each
// refetch costs a token check and a DB read). Mutations still invalidate what they change.
/** A 4xx answer will not change by asking again (a missing flow stayed a skeleton for ~7 s). */
const retry = (n: number, e: unknown) =>
  n < 3 && Math.floor(((e as { status?: number })?.status ?? 500) / 100) !== 4
const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry } } })
const router = createBrowserRouter(routes)

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
      <AnalyticsBanner />
    </QueryClientProvider>
  )
}
