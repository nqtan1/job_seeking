import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { AiNote } from '@/components/AiNote'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { FlowChain } from '@/components/FlowChain'
import { ProgressBar } from '@/components/ProgressBar'
import { renderWithApp } from './utils'

test('FitRing reads its value and clamps it', () => {
  renderWithApp(<FitRing value={128} />)
  expect(screen.getByRole('img', { name: 'Fit 100%' })).toHaveTextContent('100%')
})

test('ProgressBar exposes a known value, or none when indeterminate', () => {
  renderWithApp(
    <>
      <ProgressBar label="Known" value={60} />
      <ProgressBar label="Working" />
    </>,
  )
  expect(screen.getByRole('progressbar', { name: 'Known' })).toHaveAttribute('aria-valuenow', '60')
  expect(screen.getByRole('progressbar', { name: 'Working' })).not.toHaveAttribute('aria-valuenow')
})

test('FlowChain renders the steps in order', () => {
  renderWithApp(
    <FlowChain
      steps={[
        { label: 'Search', tone: 'info' },
        { label: 'Check', tone: 'warning' },
        { label: 'Save' },
      ]}
    />,
  )
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Search',
    'Check',
    'Save',
  ])
})

test('the cv_required error says what to do and links to the CV page', () => {
  renderWithApp(
    <ErrorMessage
      error={{
        code: 'cv_required',
        detail: 'Upload your CV first: your fit, letters and advice start from it.',
      }}
    />,
    {
      at: '/',
      path: '/',
    },
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Upload your CV first: your fit, letters and advice start from it.',
  )
  expect(screen.getByRole('link', { name: 'Upload my CV' })).toHaveAttribute('href', '/profile')
})

test('a problem floats over the page: said once, opened for its fix, closed for all, inside a dialog when one is open', async () => {
  const user = userEvent.setup()
  const limit = (request_id: string) => ({
    code: 'quota_exceeded',
    detail: 'Limit reached.',
    request_id,
  })
  const page = (error: unknown) => (
    <main>
      <ErrorMessage error={error} />
      <ErrorMessage error={error && limit('r2')} />
    </main>
  )
  const { rerender, unmount } = render(<MemoryRouter>{page(limit('r1'))}</MemoryRouter>)
  const alert = screen.getByRole('alert') // two blocks, one notice
  expect(screen.getByRole('main')).toBeEmptyDOMElement() // takes no room in the page
  expect(alert).toHaveTextContent('Limit reached.')
  const fix = within(alert).getByText(/This is a daily limit/)
  expect(fix).not.toBeVisible()
  await user.click(within(alert).getByText('How to fix'))
  expect(fix).toBeVisible()
  await user.click(within(alert).getByRole('button', { name: 'Close this message' }))
  expect(screen.queryByRole('alert')).toBeNull()
  rerender(<MemoryRouter>{page(null)}</MemoryRouter>) // tried again...
  rerender(<MemoryRouter>{page(limit('r3'))}</MemoryRouter>) // ...and refused again: said again
  expect(screen.getByRole('alert')).toBeInTheDocument()
  unmount()

  render(
    <MemoryRouter>
      <dialog open>
        <ErrorMessage error={limit('r4')} />
      </dialog>
    </MemoryRouter>,
  )
  expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeInTheDocument()
})

test('AiNote says the text was written by AI', () => {
  renderWithApp(<AiNote />)
  expect(screen.getByText(/Written by AI/)).toBeInTheDocument()
})
