import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { SpecForm } from '@/components/forms/SpecForm'
import { GoogleReturnPage } from '@/features/tools/GoogleReturnPage'
import { takeGoogleAnswer } from '@/features/tools/lib'
import { ToolsPage } from '@/features/tools/ToolsPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn(), POST: vi.fn(), DELETE: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/features/settings/api', () => ({
  useMe: () => ({ isPending: false, data: { helpers_enabled: true, daybook_ui: true } }),
}))

const field = (key: string, kind: string, more: object = {}) => ({
  key,
  kind,
  label_key: `test.${key}`,
  required: false,
  choices: [],
  min: null,
  max: null,
  ...more,
})

beforeEach(() => vi.clearAllMocks())

test('SpecForm renders every kind and sends only what changed; an empty secret is kept', async () => {
  const onSave = vi.fn()
  const fields = [
    field('name', 'text'),
    field('size', 'number', { min: 1, max: 9 }),
    field('on', 'switch'),
    field('mode', 'choice', { choices: ['a', 'b'] }),
    field('key', 'secret'),
    field('tags', 'list'),
  ]
  const values = { name: 'Ann', size: 3, on: false, mode: 'a', key: { set: true }, tags: ['x'] }
  renderWithApp(<SpecForm id="f" fields={fields} values={values} onSave={onSave} />)
  expect(screen.getByLabelText('test.name')).toHaveValue('Ann')
  expect(screen.getByLabelText('test.size')).toHaveValue(3)
  expect(screen.getByRole('switch', { name: 'test.on' })).toHaveAttribute('aria-checked', 'false')
  expect(screen.getByLabelText('test.mode')).toHaveValue('a')
  expect(screen.getByLabelText('test.key')).toHaveValue('') // never the value, only "set"
  expect(screen.getByText('Set. Leave empty to keep it.')).toBeInTheDocument()
  expect(screen.getByLabelText('test.tags')).toHaveValue('x')
  const save = screen.getByRole('button', { name: 'Save changes' })
  expect(save).toBeDisabled() // nothing changed yet

  await userEvent.click(screen.getByRole('switch', { name: 'test.on' }))
  await userEvent.selectOptions(screen.getByLabelText('test.mode'), 'b')
  await userEvent.type(screen.getByLabelText('test.tags'), '\ny')
  await userEvent.type(screen.getByLabelText('test.name'), 'x')
  await userEvent.clear(screen.getByLabelText('test.name'))
  await userEvent.type(screen.getByLabelText('test.name'), 'Ann') // typed back: unchanged
  await userEvent.click(save)
  expect(onSave).toHaveBeenCalledWith({ on: true, mode: 'b', tags: ['x', 'y'] })
})

test('SpecForm shows a 422 field error under its field', () => {
  const error = {
    status: 422,
    code: 'validation_failed',
    errors: [{ field: 'name', code: 'required' }],
  }
  renderWithApp(
    <SpecForm
      id="f"
      fields={[field('name', 'text', { required: true })]}
      values={{}}
      error={error}
      onSave={vi.fn()}
    />,
  )
  expect(screen.getByLabelText(/test\.name/)).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByRole('alert')).toHaveTextContent('This is needed.')
})

test('a tool missing a required setting shows "Not set up" and its form; saving makes it ready', async () => {
  const fields = [field('region', 'text', { required: true })]
  let values: Record<string, unknown> = {}
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/tools')
      return {
        data: [
          {
            id: 'web_lookup',
            pack: 'research',
            inputs: [],
            outputs: [],
            effect: 'read',
            ai_uses: 0,
            daily_cap: null,
            needs_job: false,
            chat: true,
            page: null,
            mcp: true,
            settings: fields,
            level: 1,
          },
        ],
      }
    if (url === '/api/v1/tools/status')
      return { data: { tools: { web_lookup: { state: 'working', reason: null } } } }
    if (url === '/api/v1/tools/{tool_id}/settings') return { data: { fields, values } }
    return { data: { items: [] } }
  })
  mocks.PUT.mockImplementation(async (_u: string, init: { body: { values: object } }) => {
    values = { ...values, ...init.body.values }
    return { data: { fields, values } }
  })
  renderWithApp(<ToolsPage />, { at: '/tools?tool=web_lookup', path: '/tools' })

  const panel = await screen.findByRole('article')
  expect(await screen.findAllByText('Not set up')).toHaveLength(2) // the row and the panel
  await userEvent.type(screen.getByLabelText(/test\.region/), 'eu')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() => expect(screen.queryByText('Not set up')).not.toBeInTheDocument())
  expect(mocks.PUT.mock.calls[0][1]).toMatchObject({ body: { values: { region: 'eu' } } })
  expect(screen.getAllByText('Live')).toHaveLength(2)
  expect(panel).toHaveTextContent('A1') // the level the API computed
})

test('the Google return page clears code and state from the URL before it posts them', async () => {
  window.history.replaceState(null, '', '/connections/google?code=c1&state=s1')
  let searchWhenPosted: string | undefined
  mocks.POST.mockImplementation(async () => {
    searchWhenPosted = window.location.search
    return { data: { items: [], telegram_available: false, google_available: true } }
  })
  const router = createMemoryRouter(
    [
      { path: '/connections/google', loader: takeGoogleAnswer, Component: GoogleReturnPage },
      { path: '/tools', element: <p>tools screen</p> },
    ],
    { initialEntries: ['/connections/google?code=c1&state=s1'] },
  )
  render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  expect(await screen.findByText('tools screen')).toBeInTheDocument()
  expect(mocks.POST).toHaveBeenCalledTimes(1)
  expect(mocks.POST).toHaveBeenCalledWith('/api/v1/connections/google/callback', {
    body: { code: 'c1', state: 's1' },
  })
  expect(searchWhenPosted).toBe('')
  expect(router.state.location.search).toBe('?connect=google')
})
