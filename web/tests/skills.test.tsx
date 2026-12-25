import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { AgentsPage } from '@/features/agents/AgentsPage'
import { STARTERS } from '@/features/agents/starters'
import {
  parseSkillMd,
  SKILL_NAME_MAX,
  SKILL_TEXT_MAX,
  skillFileProblem,
} from '@/features/agents/lib'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  PATCH: vi.fn(),
  DELETE: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))
vi.mock('@/lib/me', () => ({
  useMe: () => ({ isPending: false, data: { helpers_enabled: true } }),
}))

const avatar = {
  seed: '00000000-0000-7000-8000-000000000001',
  body: 1,
  palette: 2,
  eyes: 0,
  accessory: 0,
}
const spec = {
  role: 'custom',
  instructions: 'Be brief.',
  model_tier: 'fast',
  inputs: [],
  context_sources: [],
  output: { kind: 'text', fields: [] },
  tools: [],
  run_tools: false,
}
const skill = (id: string, agent_id: string | null, name: string, enabled = true) => ({
  id,
  agent_id,
  name,
  instructions: `Text of ${name}`,
  version: 2,
  enabled,
  created_at: '2026-12-20T10:00:00Z',
})
const SKILLS = [
  skill('s1', 'a1', 'Short letters'),
  skill('s2', 'a1', 'Cite sources', false),
  skill('s3', null, 'France terms'),
  skill('s4', 'a2', 'Other agent skill'),
]

beforeEach(() => {
  vi.clearAllMocks()
  const item = {
    id: 'a1',
    name: 'Scout',
    description: '',
    avatar,
    archived: false,
    level: 1,
    current_version: 1,
  }
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/agents') return { data: [{ ...item, tools: [] }] }
    if (url === '/api/v1/agents/{agent_id}') return { data: { ...item, version_id: 'v1', spec } }
    if (url === '/api/v1/skills') return { data: { items: SKILLS } }
    return { data: { items: [] } }
  })
})

const open = () =>
  renderWithApp(<AgentsPage />, { at: '/agents?agent=a1&tab=skills', path: '/agents' })

test('the tab lists its own skills with the counter, and the all-agents ones read-only; the screen has its own block', async () => {
  open()
  const tab = await screen.findByRole('region', { name: 'Skills' })
  expect(await within(tab).findByText('Short letters')).toBeInTheDocument()
  expect(within(tab).getByText('1 of 3 on')).toBeInTheDocument()
  expect(within(tab).getByText('France terms')).toBeInTheDocument()
  expect(within(tab).getByText('All agents')).toBeInTheDocument()
  expect(within(tab).queryByText('Other agent skill')).toBeNull()
  expect(within(tab).queryByRole('button', { name: 'Edit: France terms' })).toBeNull()
  const all = screen.getByRole('region', { name: 'Skills for every agent' })
  expect(within(all).getByText('1 of 2 on')).toBeInTheDocument()
  expect(within(all).getByText('France terms')).toBeInTheDocument()
})

test('with no shared skill yet, that block is only its title and the ways to add one', async () => {
  const base = mocks.GET.getMockImplementation()!
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/skills' ? { data: { items: [] } } : base(url),
  )
  open()
  const all = await screen.findByRole('region', { name: 'Skills for every agent' })
  expect(await within(all).findByRole('button', { name: 'Add a skill' })).toBeInTheDocument()
  expect(within(all).queryByText(/of 2 on/)).toBeNull()
  expect(within(all).queryByText(/No skills yet/)).toBeNull()
})

test('create from a starter, edit with based_on, toggle and delete after a confirm', async () => {
  mocks.POST.mockResolvedValue({ data: SKILLS[0] })
  mocks.PATCH.mockResolvedValue({ data: SKILLS[0] })
  mocks.DELETE.mockResolvedValue({ data: null, response: { status: 204 } })
  open()
  const tab = await screen.findByRole('region', { name: 'Skills' })
  await userEvent.click(await within(tab).findByRole('button', { name: 'Add a skill' }))
  const starter = STARTERS.en[0]
  await userEvent.selectOptions(screen.getByLabelText('Start from'), starter.id)
  expect(screen.getByLabelText('Instructions')).toHaveValue(starter.instructions)
  expect(screen.getByText(`${starter.instructions.length} / ${SKILL_TEXT_MAX}`)).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save skill' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/skills', {
      body: {
        name: starter.name,
        instructions: starter.instructions,
        agent_id: 'a1',
        enabled: true,
      },
    }),
  )
  expect(mocks.POST).toHaveBeenCalledTimes(1)

  await userEvent.click(await within(tab).findByRole('button', { name: 'Edit: Short letters' }))
  const text = screen.getByLabelText('Instructions')
  await userEvent.clear(text)
  await userEvent.type(text, 'New words')
  await userEvent.click(screen.getByRole('button', { name: 'Save skill' }))
  await waitFor(() => expect(mocks.PATCH).toHaveBeenCalledTimes(1))
  expect(mocks.PATCH.mock.calls[0]).toEqual([
    '/api/v1/skills/{skill_id}',
    { params: { path: { skill_id: 's1' } }, body: { instructions: 'New words', based_on: 2 } },
  ])

  await userEvent.click(await within(tab).findByRole('button', { name: 'Cite sources: On' }))
  await waitFor(() => expect(mocks.PATCH).toHaveBeenCalledTimes(2))
  expect(mocks.PATCH.mock.calls[1][1].body).toEqual({ enabled: true })

  await userEvent.click(within(tab).getByRole('button', { name: 'Delete: Short letters' }))
  expect(mocks.DELETE).not.toHaveBeenCalled()
  await userEvent.click(within(tab).getByRole('button', { name: 'Yes, delete' }))
  await waitFor(() =>
    expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/skills/{skill_id}', {
      params: { path: { skill_id: 's1' } },
    }),
  )
})

test.each([
  ['skill_stale', 'This skill changed since you opened it. Reload it.'],
  ['skill_name_taken', /already have a skill with this name/],
  ['skills_limit', /reached 30 skills/],
  ['skills_active_limit', /Turn one off first/],
])('the %s error shows its own sentence', async (code, sentence) => {
  mocks.PATCH.mockResolvedValue({ error: { status: 409, code } })
  open()
  const tab = await screen.findByRole('region', { name: 'Skills' })
  await userEvent.click(await within(tab).findByRole('button', { name: 'Cite sources: On' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(sentence)
})

test('each agent row shows its own and shared skills count and opens the Skills tab', async () => {
  renderWithApp(<AgentsPage />, { at: '/agents', path: '/agents' })
  await userEvent.click(
    await screen.findByRole('button', { name: 'Skills: 1 of its own on, 1 shared on' }),
  )
  expect(await screen.findByRole('region', { name: 'Skills' })).toBeInTheDocument()
})

test('a .md file becomes a skill: front matter, heading, file name; binary and big files are refused', () => {
  expect(
    parseSkillMd(
      '---\nname: "Brief"\ndescription: Be short.\nother: x\n---\n# Title\n\n\n\nBody',
      'a.md',
    ),
  ).toEqual({ name: 'Brief', instructions: 'Be short.\n\nBody' })
  // the open SKILL.md format: values on several lines, nested keys, tools it may not have
  expect(
    parseSkillMd(
      '---\nname: tidy-notes\ndescription: >\n  Sort notes\n  by topic.\nmetadata:\n  name: x\nallowed-tools: Bash\n---\nDo it.',
      'SKILL.md',
    ),
  ).toEqual({ name: 'tidy-notes', instructions: 'Sort notes by topic.\n\nDo it.' })
  expect(parseSkillMd('intro\n# My heading\nText', 'f.md')).toEqual({
    name: 'My heading',
    instructions: 'intro\nText',
  })
  expect(parseSkillMd('Just text', 'cite-sources.md')).toEqual({
    name: 'cite-sources',
    instructions: 'Just text',
  })
  expect(parseSkillMd(`# ${'n'.repeat(SKILL_NAME_MAX + 5)}\nx`, 'a.md').name).toHaveLength(
    SKILL_NAME_MAX,
  )
  expect(skillFileProblem(10, 'a\0b')).toBe('binary')
  expect(skillFileProblem(100_001, '')).toBe('big')
  expect(skillFileProblem(10, 'ok')).toBeNull()
})

const file = (text: string, name: string) => new File([text], name, { type: 'text/markdown' })

test('import: a short file opens the editor prefilled and Save posts; a long one keeps Save off with the counter', async () => {
  mocks.POST.mockResolvedValue({ data: SKILLS[0] })
  open()
  const tab = await screen.findByRole('region', { name: 'Skills' })
  const input = await within(tab).findByLabelText('Skill files (.md)')
  fireEvent.change(input, { target: { files: [file('# Calm tone\nStay calm.', 'x.md')] } })
  expect(await screen.findByLabelText('Name')).toHaveValue('Calm tone')
  expect(screen.getByLabelText('Instructions')).toHaveValue('Stay calm.')
  await userEvent.click(screen.getByRole('button', { name: 'Save skill' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/skills', {
      body: { name: 'Calm tone', instructions: 'Stay calm.', agent_id: 'a1', enabled: true },
    }),
  )

  const long = 'w'.repeat(SKILL_TEXT_MAX + 440)
  fireEvent.change(await within(tab).findByLabelText('Skill files (.md)'), {
    target: { files: [file(`# One\n${long}`, 'a.md'), file('# Two\nShort.', 'b.md')] },
  })
  expect(await screen.findByText(/File 1 of 2/)).toBeInTheDocument()
  expect(screen.getByText(/shorten it by 440 characters/)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save skill' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Skip this file' }))
  expect(await screen.findByLabelText('Name')).toHaveValue('Two')
})

test('export downloads the skill as a .md with its name in the front matter', async () => {
  const blobs: Blob[] = []
  URL.createObjectURL = vi.fn((b: Blob) => (blobs.push(b), 'blob:x'))
  URL.revokeObjectURL = vi.fn()
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  open()
  const tab = await screen.findByRole('region', { name: 'Skills' })
  await userEvent.click(
    await within(tab).findByRole('button', { name: 'Export as .md: Short letters' }),
  )
  expect(click).toHaveBeenCalled()
  expect(await blobs[0].text()).toBe('---\nname: Short letters\n---\n\nText of Short letters\n')
})
