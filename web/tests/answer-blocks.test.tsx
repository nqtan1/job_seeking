import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, expect, test, vi } from 'vitest'
import { plainBlocks } from '@/features/coach/blocks'
import { Markdown } from '@/features/coach/Markdown'
import { Rating } from '@/features/coach/Rating'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
beforeEach(() => vi.clearAllMocks())

const block = (kind: string, body: unknown) =>
  `\`\`\`${kind}\n${typeof body === 'string' ? body : JSON.stringify(body)}\n\`\`\``
const RENT = {
  type: 'bar',
  title: 'Rent per month',
  unit: '€',
  labels: ['Lyon', 'Paris'],
  series: [{ name: '2026', values: [780, 1240] }],
}
const K2 = { title: 'K2', shop: 'Keychron', price: '65 EUR', url: 'https://shop.example/k2' }
const cite = {
  title: 'service-public.fr',
  uri: 'https://service-public.example/1',
  domain: 'service-public.fr',
  document_id: null,
  page: null,
  quote: 'The notice is three months.',
}

test('an answer draws its verdict, chart, offers and marks, and copies as plain Markdown', async () => {
  const onCite = vi.fn()
  const text = [
    block('verdict', 'Choose Go [1]'),
    '| City | Rent |\n|---|---|\n| **Lyon [1]** | 780 [=] |',
    'So so [?] and `code [1]` and [9].',
    block('chart', RENT),
    block('offers', [K2, { ...K2, title: 'Trap', url: 'javascript:alert(1)' }]),
  ].join('\n\n')
  renderWithApp(
    <Markdown cites={[cite]} onCite={onCite}>
      {text}
    </Markdown>,
  )
  // a mark is a button in the verdict and in bold table text too, never in code or without a source
  const marks = screen.getAllByRole('button', { name: 'service-public.fr' })
  expect(marks).toHaveLength(2)
  fireEvent.pointerEnter(marks[1], { pointerType: 'mouse' })
  expect(screen.getByRole('tooltip')).toHaveTextContent('The notice is three months.')
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('tooltip')).toBeNull()
  await userEvent.click(marks[1])
  expect(onCite).toHaveBeenCalledWith(0)
  expect(screen.getByText('worked out')).toBeVisible()
  expect(screen.getByText('not checked')).toBeVisible()
  expect(screen.getByText(/\[9\]/)).toBeVisible()
  expect(screen.getAllByText(/^780/)[0].closest('td')!).toHaveAttribute('data-label', 'Rent')

  const chart = screen.getByRole('figure')
  expect(within(chart).getAllByText('1,240 €')).toHaveLength(2) // on the bar and in the table
  expect(screen.getByRole('link', { name: /K2/ })).toHaveAttribute('href', K2.url)
  expect(screen.queryByRole('link', { name: /Trap/ })).toBeNull()

  const copied = plainBlocks(text)
  expect(copied).not.toMatch(/```|\[=\]|\[\?\]/)
  expect(copied).toContain('**Choose Go [1]**')
  expect(copied).toContain('| Paris | 1240 € |')
})

test('a broken block stays readable, and one still being written does not flicker', () => {
  const bad = block('chart', { ...RENT, series: [{ name: 'x', values: [1] }] })
  const { rerender } = render(<Markdown>{bad}</Markdown>)
  expect(screen.queryByRole('figure')).toBeNull()
  expect(screen.getByText(/"labels"/)).toBeVisible()
  rerender(<Markdown live>{'```chart\n{"type": "ba'}</Markdown>)
  expect(screen.getByText('Drawing…')).toBeVisible()
})

test('steps go to My list in one click, without those already ticked', async () => {
  mocks.POST.mockResolvedValue({ data: {} })
  renderWithApp(<Markdown>{'- [ ] Call **Acme** [1]\n- [x] Done\n- [ ] Send the CV'}</Markdown>)
  await userEvent.click(screen.getByRole('button', { name: 'Add to my list' }))
  expect(await screen.findByRole('button', { name: 'In my list, on Today' })).toBeDisabled()
  expect(mocks.POST.mock.calls.map((c) => c[1].body.title)).toEqual(['Call Acme', 'Send the CV'])
})

test('a thumbs down counts at once, a reason is optional, a second press takes it back', async () => {
  mocks.PUT.mockResolvedValue({ data: undefined })
  const message = { id: 'm1', rating: null } as never
  const { unmount } = renderWithApp(<Rating conversationId="c1" message={message} />)
  const sent = () => mocks.PUT.mock.lastCall?.[1].body
  await userEvent.click(screen.getByRole('button', { name: 'Bad answer' }))
  expect(sent()).toEqual({ rating: -1 })
  await userEvent.click(screen.getByRole('button', { name: 'Too long' }))
  expect(sent()).toEqual({ rating: -1, reason: 'too_long', note: null })
  await userEvent.type(screen.getByLabelText('What should it do instead?'), 'Two lines')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(sent()).toEqual({ rating: -1, reason: 'other', note: 'Two lines' })
  await waitFor(() => expect(screen.queryByLabelText('What should it do instead?')).toBeNull())
  unmount()
  renderWithApp(
    <Rating
      conversationId="c1"
      message={{ id: 'm1', rating: { rating: 1, reason: null, note: null } } as never}
    />,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Good answer', pressed: true }))
  expect(sent()).toEqual({ rating: null })
})

test('only an address that stands in the answer is a link', () => {
  const { container } = renderWithApp(
    <Markdown>
      {[
        '[ok](https://known.test/a) and https://known.test/é and [here](/library/1) and a@b.test',
        'www.made.test/?d=S _www.made.test/?d=S_ [x](//made.test/S) [x](https\\://made.test/S)',
        '[x](https&#58;//made.test/S) https&#58;//made.test/S [x](mailto:a@made.test?body=S) [y]',
        '> [x](\n> //made.test/S)',
        '[y]: //made.test/S',
        '```offers\n[{"title":"K2","ur\\u006c":"\\u0068ttps://made.test/S","shop":"","price":"","note":""}]\n```',
      ].join('\n\n')}
    </Markdown>,
  )
  const links = [...container.querySelectorAll('a')].map((a) => a.getAttribute('href'))
  expect(links).toEqual([
    'https://known.test/a',
    'https://known.test/%C3%A9',
    '/library/1',
    'mailto:a@b.test',
  ])
})
