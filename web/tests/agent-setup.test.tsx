import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SetupForm } from '@/features/agents/SetupForm'
import type { AgentDetail } from '@/features/agents/api'
import { cleanOutput, shapeProblem } from '@/features/agents/lib'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({ useMe: () => ({ data: { helpers_enabled: true } }) }))

const agent = {
  id: 'a1',
  current_version: 3,
  spec: {
    role: 'custom',
    instructions: 'Split the question.',
    model_tier: 'fast',
    inputs: [{ name: 'notes', label: 'Notes', required: true }],
    context_sources: [],
    output: { kind: 'text', fields: [] },
    tools: [],
    run_tools: false,
  },
} as unknown as AgentDetail

const tool = (id: string, chat: boolean, effect = 'read') => ({ id, chat, effect })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.GET.mockResolvedValue({
    data: [tool('web_search', true), tool('read_page', false), tool('research_report', false)],
  })
  mocks.POST.mockResolvedValue({ data: { version: 4 } })
})

test('an agent gets the page reader for its runs, a second input and separate answer fields', async () => {
  renderWithApp(<SetupForm agent={agent} />)
  const runs = 'Also use these tools when it runs in a flow'
  const page = await screen.findByRole('checkbox', { name: 'Read a web page' })
  expect(screen.queryByRole('checkbox', { name: /Research report/ })).not.toBeInTheDocument()
  expect(screen.queryByLabelText(runs)).not.toBeInTheDocument() // no tool yet: nothing to switch
  await userEvent.click(page)
  await userEvent.click(screen.getByLabelText(runs))

  await userEvent.click(screen.getByRole('button', { name: 'Add an input' }))
  const name = screen.getByLabelText('Name in flows 2')
  await userEvent.clear(name)
  await userEvent.type(name, 'notes')
  expect(screen.getByRole('alert')).toHaveTextContent('have the same name')
  expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
  await userEvent.type(name, '_two')

  await userEvent.selectOptions(screen.getByLabelText('What it gives back'), 'fields')
  await userEvent.click(screen.getByRole('button', { name: 'Add a field' }))
  await userEvent.selectOptions(screen.getByLabelText('Field type 2'), 'choice')
  expect(screen.getByRole('alert')).toHaveTextContent('2 to 8 different options')
  await userEvent.type(screen.getByLabelText('Choices, separated by commas 2'), 'easy, research')
  expect(mocks.POST).not.toHaveBeenCalled() // adding a row never submits the form
  await userEvent.click(screen.getByRole('button', { name: 'Save' }))

  await waitFor(() => expect(mocks.POST).toHaveBeenCalledTimes(1))
  expect(mocks.POST.mock.calls[0][1].body).toMatchObject({
    based_on: 3,
    spec: {
      instructions: 'Split the question.',
      tools: ['read_page'],
      run_tools: true,
      inputs: [
        { name: 'notes', label: 'Notes', required: true },
        { name: 'notes_two', required: true },
      ],
      output: {
        kind: 'fields',
        fields: [
          { name: 'field_1', type: 'text', options: [] },
          { name: 'field_2', type: 'choice', options: ['easy', 'research'] },
        ],
      },
    },
  })
})

test('a choice takes 2 to 8 options, and one text drops the fields', () => {
  const choice = (n: number) => ({
    kind: 'fields' as const,
    fields: [
      { name: 'c', type: 'choice' as const, options: Array.from({ length: n }, (_, i) => `o${i}`) },
    ],
  })
  expect([1, 2, 8, 9].map((n) => shapeProblem({ inputs: [], output: choice(n) }))).toEqual([
    'options',
    null,
    null,
    'options',
  ])
  expect(cleanOutput({ ...choice(2), kind: 'text' })).toEqual({ kind: 'text', fields: [] })
})
