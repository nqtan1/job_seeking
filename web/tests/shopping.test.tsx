import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ReadyMadePage } from '@/features/helpers/ReadyMade'
import { FollowTopic } from '@/features/today/FollowTopic'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

let tools: { id: string }[]
let telegram: string
beforeEach(() => {
  vi.clearAllMocks()
  tools = [{ id: 'product_search' }]
  telegram = 'none'
  mocks.GET.mockImplementation(async (path: string) => {
    if (path === '/api/v1/me') return { data: { helpers_enabled: true } }
    if (path === '/api/v1/tools') return { data: tools }
    if (path === '/api/v1/connections')
      return {
        data: { telegram_available: true, items: [{ provider: 'telegram', status: telegram }] },
      }
    return { data: [] }
  })
  mocks.POST.mockResolvedValue({ data: { id: 'f1' } })
  mocks.DELETE.mockResolvedValue({ data: null })
})

const page = () => renderWithApp(<ReadyMadePage />, { at: '/ready', path: '*' })

async function fill() {
  const user = userEvent.setup()
  await user.click(await screen.findByRole('button', { name: /: Watch a price/ }))
  await user.type(screen.getByLabelText('What I want to buy'), ' Sony WH-1000XM5 ')
  await user.type(screen.getByLabelText(/^Highest price/), '300')
  await user.selectOptions(screen.getByLabelText(/^Country/), 'FR')
  return user
}

test('watching a price makes a daily flow that ends in a Result only when an offer is found', async () => {
  telegram = 'active'
  page()
  const user = await fill()
  await screen.findByText(/on Telegram only when/)
  await user.click(screen.getByRole('button', { name: 'Watch this price' }))
  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(3))
  const [flow, schedule, run] = mocks.POST.mock.calls
  const { name, graph } = flow![1].body
  expect(name).toBe('Sony WH-1000XM5')
  type Node = { id: string; type: string; tool?: string }
  const kind = (id: string) => {
    const n = graph.nodes.find((x: Node) => x.id === id)
    return n.tool ?? n.type
  }
  const links = graph.edges.map(
    (e: { from: { node: string; port: string }; to: string }) =>
      `${kind(e.from.node)}.${e.from.port} > ${kind(e.to)}`,
  )
  expect(links).toEqual([
    'input.out > product_search',
    'product_search.out > condition',
    'condition.true > output',
    'product_search.out > output',
    'condition.true > telegram_send',
    'product_search.out > telegram_send',
  ])
  const inputs = { product: 'Sony WH-1000XM5', max_price: '300', country: 'FR' }
  expect(schedule![1].body).toMatchObject({ cadence: 'daily', at_time: '08:00', inputs })
  expect(run![1].body).toEqual({ inputs })
})

test('a refused schedule leaves no flow behind, for a price and for a topic', async () => {
  mocks.POST.mockImplementation(async (path: string) => {
    if (path.endsWith('/schedules')) throw new Error('cap')
    return { data: { id: 'f1' } }
  })
  const { unmount } = page()
  const user = await fill()
  await user.click(screen.getByRole('button', { name: 'Watch this price' }))
  await waitFor(() => expect(mocks.DELETE).toHaveBeenCalledTimes(1))
  unmount()
  const made = vi.fn()
  renderWithApp(<FollowTopic onMade={made} />)
  await user.type(screen.getByLabelText('Topic'), 'robots')
  await user.click(screen.getByRole('button', { name: 'Follow this topic' }))
  await waitFor(() => expect(mocks.DELETE).toHaveBeenCalledTimes(2))
  expect(made).not.toHaveBeenCalled()
})

test('without the shopping tools nothing about shopping is offered', async () => {
  tools = [{ id: 'web_search' }]
  page()
  await screen.findByRole('button', { name: /Research report/ })
  await waitFor(() => expect(mocks.GET).toHaveBeenCalledWith('/api/v1/tools'))
  expect(screen.queryByRole('button', { name: /Watch a price|best buy/ })).toBeNull()
})
