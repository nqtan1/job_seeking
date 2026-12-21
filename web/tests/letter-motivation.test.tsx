import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { LettersPage } from '@/features/letters/LettersPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const QUESTIONS = [
  { question: "Qu'est-ce qui vous attire au CEA ?", hint: 'Un domaine précis' },
  { question: 'Un moment chez Alpha qui vous a marqué ?', hint: 'Un chiffre ou un blocage' },
  { question: 'Que voulez-vous apprendre ici ?', hint: 'Un sujet concret' },
]
const LONG = 'Mon grand-père était technicien à Cadarache, je veux servir la fusion.'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.GET.mockImplementation(async (url: string) => {
    if (url === '/api/v1/jobs')
      return {
        data: [
          { id: 'j1', data: { title: 'Dev', company: { name: 'Acme' } } },
          { id: 'j2', data: { title: 'Data', company: { name: 'Beta' } } },
        ],
      }
    if (url === '/api/v1/fit-analyses')
      return { data: [{ id: 'f1', data: { strengths: ['Python depuis 5 ans', 'CI/CD'] } }] }
    if (url === '/api/v1/tasks/{task_id}')
      return { data: { status: 'failed', result_ref: null, error_code: 'quota_exceeded' } }
    return { data: [] }
  })
  mocks.POST.mockImplementation(
    async (url: string) =>
      url === '/api/v1/letters/motivation-questions'
        ? { data: { questions: QUESTIONS } }
        : { data: { task_id: 't1', status_url: '/api/v1/tasks/t1' } }, // written in the background
  )
})

const open = async (user: ReturnType<typeof userEvent.setup>, job = 'j1') => {
  renderWithApp(<LettersPage />, { at: '/letters', path: '/letters' })
  await screen.findByRole('option', { name: /Dev/ })
  await user.selectOptions(screen.getByLabelText('Job'), job)
}

test('questions load on job choice; the letter stays locked until a real answer, then sends the answers', async () => {
  const user = userEvent.setup()
  await open(user)

  // No button to press: the three questions come as soon as the job is chosen.
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/letters/motivation-questions', {
      body: { job_id: 'j1', language: 'en' },
    }),
  )
  const generate = screen.getByRole('button', { name: 'Write my letter from my answers' })
  expect(generate).toBeDisabled()
  await user.click(await screen.findByRole('button', { name: 'Python depuis 5 ans' }))
  const first = await screen.findByLabelText(/1\. Qu'est-ce qui vous attire/)
  await user.type(first, 'trop court')
  expect(generate).toBeDisabled() // a slogan is not a reason
  await user.clear(first)
  await user.type(first, LONG)
  expect(generate).toBeEnabled()

  await user.click(generate)
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/letters', {
      body: expect.objectContaining({
        job_id: 'j1',
        highlights: ['Python depuis 5 ans'],
        // Only the answered questions are sent, each with its question.
        answers: [{ question: QUESTIONS[0].question, answer: LONG }],
      }),
    }),
  )
})

test('writing without reasons needs an explicit choice; switching job drops the answers', async () => {
  const user = userEvent.setup()
  await open(user)
  await user.type(await screen.findByLabelText(/1\. Qu'est-ce qui vous attire/), LONG)
  await user.selectOptions(screen.getByLabelText('Job'), 'j2')
  expect(await screen.findByLabelText(/1\. Qu'est-ce qui vous attire/)).toHaveValue('') // the new job's questions
  const generate = screen.getByRole('button', { name: 'Write my letter from my answers' })
  expect(generate).toBeDisabled()

  await user.click(screen.getByRole('button', { name: /Write it without my reasons/ }))
  expect(screen.getByText(/short and generic/)).toBeInTheDocument()
  await user.click(generate)
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/letters', {
      body: expect.objectContaining({ job_id: 'j2', answers: [] }),
    }),
  )
  // the background task failed: its code is said, and the form is usable again
  expect(await screen.findByRole('alert')).toHaveTextContent('today’s limit for AI actions')
  expect(screen.getByRole('button', { name: 'Write my letter from my answers' })).toBeEnabled()
})

test('"I write it myself" sends the own_words mode with the user\'s note', async () => {
  const user = userEvent.setup()
  await open(user)
  await user.click(screen.getByRole('radio', { name: /I write it myself/ }))
  await user.type(await screen.findByLabelText(/Anything else, in your own words/), 'Mon texte')
  await user.click(screen.getByRole('button', { name: 'Create my letter with ideas' }))

  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/letters', {
      body: expect.objectContaining({ mode: 'own_words', motivation: 'Mon texte' }),
    }),
  )
})

test('saved letters show as cards; picking one previews it with a way into the editor', async () => {
  const user = userEvent.setup()
  const letter = (id: string, subject: string, body: string) => ({
    id,
    job_id: 'j1',
    language: 'en',
    tone: 'warm',
    pdf_document_id: null,
    updated_at: '2026-12-01T10:00:00Z',
    content: { subject, salutation: 'Hello', opening: '', body: [body], closing: 'Bye' },
  })
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/letters'
      ? { data: [letter('l1', 'First', 'Body one'), letter('l2', 'Second', 'Body two')] }
      : { data: [{ id: 'j1', data: { title: 'Dev', company: { name: 'Acme' } } }] },
  )
  renderWithApp(<LettersPage />, { at: '/letters', path: '/letters' })
  expect(await screen.findByText('Body one')).toBeInTheDocument() // the newest is previewed
  expect(screen.queryByLabelText('Job')).not.toBeInTheDocument() // the form waits for a click
  await user.click(screen.getByRole('button', { name: /Second/ }))
  expect(screen.getByText('Body two')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Open in the editor' })).toHaveAttribute(
    'href',
    '/letters/l2',
  )
})
