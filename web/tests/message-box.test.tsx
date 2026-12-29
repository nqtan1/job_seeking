import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MessageBox } from '@/features/work/MessageBox'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
const me = vi.hoisted(() => ({ data: {} as object }))
vi.mock('@/lib/me', () => ({ useMe: () => me }))

const MODELS = [
  { id: 'lite-1', name: 'Lite', kind: 'fast' },
  { id: 'big-1', name: 'Big', kind: 'careful' },
]
beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  me.data = { chat_models: MODELS }
})

test('a work takes a pasted picture and the model picked; a refusal keeps both', async () => {
  renderWithApp(<MessageBox workId="w1" />)
  const box = screen.getByRole('textbox', { name: 'Message' })
  const send = screen.getByRole('button', { name: 'Send' })
  expect(send).toBeDisabled()
  fireEvent.paste(box, {
    clipboardData: { files: [new File(['x'], 'shot.png', { type: 'image/png' })] },
  })
  const drafts = screen.getByRole('list', { name: 'Files to send with this message' })
  expect(within(drafts).getByText('shot.png')).toBeInTheDocument()
  // the model is in sight; its list opens in place, and closes once one is picked
  const pick = (name: string) => userEvent.click(screen.getByRole('button', { name }))
  await pick('Model: Auto')
  await pick('Lite fast')
  expect(screen.queryByRole('region', { name: 'Model' })).not.toBeInTheDocument()
  await pick('Model: Lite')
  expect(screen.getByRole('button', { name: 'Lite fast', pressed: true })).toBeInTheDocument()
  await pick('Big careful')
  expect(screen.getByRole('button', { name: 'Remove Big' })).toBeInTheDocument()

  let busy = true
  mocks.POST.mockImplementation(async (url: string) =>
    url.endsWith('/files')
      ? { data: { id: 'f1' } }
      : busy
        ? { error: { code: 'review_pending' } }
        : { data: { session_id: 's1', task_id: 't1' } },
  )
  await userEvent.click(send) // a picture alone is enough
  expect(await screen.findByText(/waits for your review/)).toBeInTheDocument() // said, not an error
  expect(mocks.POST).toHaveBeenCalledTimes(2)
  expect(screen.getByText('shot.png')).toBeInTheDocument()

  busy = false
  await userEvent.type(box, 'What is this?{Enter}')
  await waitFor(() => expect(screen.queryByText('shot.png')).not.toBeInTheDocument())
  expect(mocks.POST.mock.lastCall![1].body).toEqual({
    message: 'What is this?',
    file_ids: ['f1'],
    model: 'big-1',
  })
  expect(box).toHaveValue('')
})

test('the pick is remembered, dropped when no longer offered, and hidden with nothing to pick', async () => {
  const open = () => renderWithApp(<MessageBox workId="w1" />)
  const first = open()
  await userEvent.click(screen.getByRole('button', { name: 'Model: Auto' }))
  await userEvent.click(screen.getByRole('button', { name: 'Lite fast' }))
  first.unmount()
  const again = open()
  expect(screen.getByRole('button', { name: 'Model: Lite' })).toBeInTheDocument()
  again.unmount()
  me.data = { chat_models: [MODELS[1]] }
  const gone = open()
  expect(screen.getByRole('button', { name: 'Model: Auto' })).toBeInTheDocument()
  gone.unmount()
  me.data = {}
  open()
  expect(screen.queryByRole('button', { name: /^Model/ })).not.toBeInTheDocument()
})
