import { screen } from '@testing-library/react'
import { Shell } from '@/app/Shell'
import { renderWithApp } from './utils'

const me = vi.hoisted(() => ({ data: undefined as { daybook_ui?: boolean } | undefined }))
vi.mock('@/features/settings/api', () => ({ useMe: () => me }))
vi.mock('@/app/AppLayout', () => ({ AppLayout: () => <p>old shell</p> }))
vi.mock('@/app/DaybookShell', () => ({ DaybookShell: () => <p>daybook shell</p> }))

test('the old shell shows unless /me says daybook_ui, then the Daybook shell loads', async () => {
  me.data = { daybook_ui: false }
  const { unmount } = renderWithApp(<Shell />)
  expect(screen.getByText('old shell')).toBeInTheDocument()
  unmount()

  me.data = { daybook_ui: true }
  renderWithApp(<Shell />)
  expect(await screen.findByText('daybook shell')).toBeInTheDocument()
  expect(screen.queryByText('old shell')).toBeNull()
})
