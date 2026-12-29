import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { Application } from '@/features/tracker/api'
import { DocumentsDrawer } from '@/features/tracker/DocumentsDrawer'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({ Authorization: 'Bearer t' }) }))
vi.mock('@/lib/app-check', () => ({ getAppCheckHeaders: async () => ({}) }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/components/reader/PdfPages', () => ({
  PdfView: (p: { url: string; title: string }) => <p>{`${p.title} drawn from ${p.url}`}</p>,
}))

const doc = (id: string, filename: string, mime: string) => ({
  document_id: id,
  filename,
  mime,
  kind: 'attachment',
  download_url: `/api/files/${id}`,
})

test('a PDF sent with an application is drawn by the app; a text file is read in place', async () => {
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url.startsWith('/api/v1/applications/')
      ? [doc('d1', 'cv.pdf', 'application/pdf'), doc('d2', 'notes.txt', 'text/plain')]
      : [],
  }))
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('My notes', { headers: { 'content-type': 'text/plain' } })),
  )
  const app = { id: 'a1' } as Application
  renderWithApp(<DocumentsDrawer app={app} name="Acme" onClose={() => {}} />)
  expect(await screen.findByText('cv.pdf drawn from /api/files/d1')).toBeInTheDocument()
  expect(document.querySelector('iframe')).toBeNull()
  await userEvent.setup().click(screen.getByRole('tab', { name: 'notes.txt' }))
  expect(await screen.findByLabelText('notes.txt')).toHaveTextContent('My notes')
  expect(document.querySelector('iframe, a[href*="/api/files"]')).toBeNull()
})
