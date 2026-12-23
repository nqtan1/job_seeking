import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { JobsPage } from '@/features/job-search/JobsPage'
import { renderWithApp } from './utils'

const mocks = vi.hoisted(() => ({
  GET: vi.fn(),
  POST: vi.fn(),
  PATCH: vi.fn(),
  DELETE: vi.fn(),
}))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const job = {
  id: 'j1',
  source: 'manual',
  created_at: '2026-10-04T10:00:00Z',
  data: { title: 'Python Dev', company: { name: 'Acme' }, badges: {} },
}

const LONG_AD = `${'We build data products. '.repeat(200)}\nThe last line of the ad.`

beforeEach(() => {
  vi.clearAllMocks()
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/jobs/search'
      ? {
          data: {
            meta: {},
            results: [
              {
                id: 'ft1',
                title: 'Dev Python',
                company: 'Beta',
                location: 'Paris',
                description: LONG_AD,
              },
            ],
          },
        }
      : { data: [] },
  )
  mocks.POST.mockResolvedValue({ data: job, response: { status: 201 } })
})

const renderPage = () => renderWithApp(<JobsPage />, { at: '/jobs', path: '/jobs' })
/** The add form opens in the side column from the header button. */
const openAdd = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole('button', { name: /Add an offer yourself/ }))

test('empty inbox; manual entry validates, then adds a manual job', async () => {
  const user = userEvent.setup()
  renderPage()
  expect(await screen.findByText('No jobs yet')).toBeInTheDocument()
  await openAdd(user)

  await user.click(screen.getByRole('button', { name: 'Add job' }))
  expect(await screen.findByText('Paste the job description first.')).toBeInTheDocument()
  expect(mocks.POST).not.toHaveBeenCalled()

  await user.type(screen.getByLabelText('Job description text'), 'We hire a Python dev')
  await user.click(screen.getByRole('button', { name: 'Add job' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/jobs', {
      body: { source: 'manual', text: 'We hire a Python dev' },
    }),
  )
  expect(await screen.findByText('Job added: Python Dev')).toBeInTheDocument()
})

test('search results can be added by external id; a search error shows message + request id', async () => {
  const user = userEvent.setup()
  renderPage()
  await user.type(screen.getByLabelText('Keywords'), 'python')
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByRole('heading', { name: 'Dev Python' })).toBeInTheDocument()
  // the whole ad, in a box the keyboard can scroll
  const ad = screen.getByRole('region', { name: 'Offer text' })
  expect(ad).toHaveTextContent(/The last line of the ad\.$/)
  expect(ad).toHaveAttribute('tabindex', '0')
  expect(screen.getByRole('button', { name: 'Search results (1)' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/jobs/search', {
    params: { query: expect.objectContaining({ query: 'python' }) },
  })
  await user.click(screen.getByRole('button', { name: 'Save this offer' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/jobs', {
      body: { source: 'france_travail', external_id: 'ft1' },
    }),
  )

  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/jobs/search'
      ? { error: { detail: 'Job search is not configured.', request_id: 'rq9' } }
      : { data: [] },
  )
  await user.click(screen.getByRole('button', { name: /All France/ }))
  await user.click(screen.getByRole('checkbox', { name: 'Paris (75)' }))
  await user.click(screen.getByRole('button', { name: 'Search' }))
  expect(await screen.findByText(/not configured\. \(request id: rq9\)/)).toBeInTheDocument()
})

test('several files are uploaded, then analysed together in one call', async () => {
  const user = userEvent.setup()
  mocks.POST.mockImplementation(async (url: string, opts: { body: { file?: File } }) =>
    url === '/api/v1/documents'
      ? { data: { document_id: `id-${opts.body.file?.name}` } }
      : { data: [job, { ...job, id: 'j2' }], response: { status: 201 } },
  )
  renderPage()
  await openAdd(user)
  await user.click(screen.getByRole('button', { name: 'Upload job description files' }))
  const picker = screen.getByLabelText('Job description files')
  const a = new File(['%PDF'], 'a.pdf', { type: 'application/pdf' })
  const b = new File(['x'], 'b.png', { type: 'image/png' })
  const c = new File(['y'], 'c.png', { type: 'image/png' })
  await user.upload(picker, [a]) // a second pick ADDS to the batch, it does not replace it
  await user.upload(picker, [a, b, c]) // a is already there: not added twice
  // A drop bypasses the dialog's `accept` filter: unsupported types are skipped in code.
  fireEvent.drop(picker.parentElement!, {
    dataTransfer: { files: [new File(['d'], 'sheet.xlsx'), new File(['e'], 'e.pdf')] },
  })
  expect(screen.getByText(/Skipped sheet\.xlsx/)).toBeInTheDocument()
  expect(screen.getByText('e.pdf')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Remove e.pdf' }))
  await user.click(screen.getByRole('button', { name: 'Remove c.png' }))
  expect(screen.queryByText('c.png')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Upload and add' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/jobs/from-file', {
      body: { source: 'file', document_ids: ['id-a.pdf', 'id-b.png'] },
    }),
  )
  expect(mocks.POST.mock.calls.filter(([u]) => u === '/api/v1/jobs/from-file')).toHaveLength(1)
  expect(await screen.findByText('2 jobs added')).toBeInTheDocument()
})

test('the same text pasted twice says it is already there; a job is deleted after a confirmation', async () => {
  const user = userEvent.setup()
  const listed = { ...job, data: { ...job.data, source_meta: { apply_url: null } } }
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/jobs' ? { data: [listed] } : { data: [] },
  )
  mocks.POST.mockResolvedValue({ data: listed, response: { status: 200 } })
  mocks.DELETE.mockResolvedValue({ data: undefined })
  renderPage()
  await openAdd(user)

  await user.type(await screen.findByLabelText('Job description text'), 'We hire a Python dev')
  await user.click(screen.getByRole('button', { name: 'Add job' }))
  expect(
    await screen.findByText('Already in your jobs: nothing new was analysed.'),
  ).toBeInTheDocument()

  await user.click(await screen.findByRole('button', { name: 'Delete Python Dev' }))
  expect(mocks.DELETE).not.toHaveBeenCalled()
  expect(screen.getByText(/Your letters and tracked applications stay/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Confirm delete' }))
  await waitFor(() =>
    expect(mocks.DELETE).toHaveBeenCalledWith('/api/v1/jobs/{job_id}', {
      params: { path: { job_id: 'j1' } },
    }),
  )
})

test('a job missing its company shows a placeholder and a form that PATCHes only what was filled', async () => {
  const user = userEvent.setup()
  const listed = {
    ...job,
    data: { ...job.data, company: { name: '' }, source_meta: { apply_url: null } },
  }
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/jobs' ? { data: [listed] } : { data: [] },
  )
  mocks.PATCH.mockResolvedValue({ data: listed })
  renderWithApp(<JobsPage />, { at: '/jobs', path: '/jobs' })

  expect(await screen.findByText('Company not set')).toBeInTheDocument()
  expect(screen.getByText(/Missing: company \/ address/)).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Add' }))
  await user.type(screen.getByLabelText('Company'), 'Acme')
  await user.type(screen.getByLabelText('Location'), 'Lyon')
  await user.click(screen.getByRole('button', { name: 'Save' }))
  await waitFor(() =>
    expect(mocks.PATCH).toHaveBeenCalledWith('/api/v1/jobs/{job_id}', {
      params: { path: { job_id: 'j1' } },
      body: { company_name: 'Acme', company_address: '', location: 'Lyon' },
    }),
  )
})

test('workspace: fit ring and risk only when a fit exists, chips filter, detail and next steps', async () => {
  const user = userEvent.setup()
  const mk = (id: string, title: string) => ({
    ...job,
    id,
    data: {
      ...job.data,
      title,
      source_meta: { apply_url: null },
      missions: ['Build dashboards.'],
      job_description_text: id === 'b' ? LONG_AD : null,
    },
  })
  const fit = {
    id: 'f1',
    job_id: 'a',
    score: 82,
    created_at: '2026-10-05T10:00:00Z',
    data: {
      strengths: ['SQL and modelling'],
      gaps: [],
      constructive_feedback: 'Mention reporting.',
    },
  }
  mocks.GET.mockImplementation(async (url: string) => ({
    data:
      url === '/api/v1/jobs'
        ? [mk('a', 'Data Analyst'), mk('b', 'BI Analyst')]
        : url === '/api/v1/fit-analyses'
          ? [fit]
          : [],
  }))
  mocks.POST.mockResolvedValue({ data: { id: 'app1' } })
  renderPage()

  expect(await screen.findAllByRole('img', { name: 'Fit 82%' })).toHaveLength(2) // list + detail
  expect(screen.getAllByText('No red flags').length).toBeGreaterThan(0)
  const offers = screen.getByRole('list', { name: 'Offers' })
  expect(within(offers).getByRole('link', { name: 'Check my fit' })).toHaveAttribute(
    'href',
    '/jobs/b/fit',
  ) // no fit: no ring, a link instead
  const detail = screen.getByRole('article', { name: 'Data Analyst' })
  expect(within(detail).getByText('SQL and modelling')).toBeInTheDocument()
  expect(within(detail).getByText('Mention reporting.')).toBeInTheDocument()
  expect(within(detail).getByRole('link', { name: /Write a cover letter/ })).toHaveAttribute(
    'href',
    '/letters?job=a',
  )
  expect(within(detail).getByRole('link', { name: /Ask the Assistant/ })).toHaveAttribute(
    'href',
    '/chat?job=a',
  )
  await user.click(within(detail).getByRole('button', { name: /Add to my tracker/ }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/applications', {
      body: { job_id: 'a', source: 'other', status: 'to_apply' },
    }),
  )

  await user.click(screen.getByRole('button', { name: 'Fit ≥ 70%' }))
  expect(screen.queryByText('BI Analyst')).not.toBeInTheDocument()
  expect(screen.getByText('1 offer')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Fit ≥ 70%' }))
  await user.click(within(offers).getByRole('button', { name: /BI Analyst/ }))
  const other = screen.getByRole('article', { name: 'BI Analyst' })
  // a saved job shows its whole ad, not only the missions read from it
  expect(within(other).getByRole('region', { name: 'Offer text' })).toHaveTextContent(
    /The last line of the ad\.$/,
  )
})

test('status chips, group by company, saved views and "every morning" carry the search', async () => {
  const user = userEvent.setup()
  const mk = (id: string, title: string, company: string) => ({
    ...job,
    id,
    data: { ...job.data, title, company: { name: company }, source_meta: { apply_url: null } },
  })
  const me = { helpers_enabled: true, job_views: [] as Record<string, string>[] }
  mocks.GET.mockImplementation(async (url: string) => ({
    data:
      url === '/api/v1/me'
        ? me
        : url === '/api/v1/jobs'
          ? [
              mk('a', 'Data Analyst', 'Thales SA'),
              mk('b', 'BI Analyst', 'THALES'),
              mk('c', 'Dev', 'Beta'),
            ]
          : url === '/api/v1/letters'
            ? [{ id: 'l1', job_id: 'a' }]
            : url === '/api/v1/applications'
              ? [{ id: 'p1', job_id: 'b', status: 'interview' }]
              : url === '/api/v1/jobs/search'
                ? { meta: {}, results: [{ id: 'ft1', title: 'Hit Dev', company: 'Gamma' }] }
                : [],
  }))
  mocks.PATCH.mockImplementation(
    async (_u: string, o: { body: { job_views: typeof me.job_views } }) => {
      me.job_views = o.body.job_views
      return { data: {} }
    },
  )
  mocks.POST.mockResolvedValue({ data: { id: 'flow1' } })
  renderPage()
  const offers = await screen.findByRole('list', { name: 'Offers' })
  await screen.findByText('BI Analyst')

  await user.click(await screen.findByRole('button', { name: 'Interview (1)' }))
  expect(within(offers).queryByText('Data Analyst')).not.toBeInTheDocument()
  expect(within(offers).getByText('BI Analyst')).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Interview (1)' }))
  await user.click(screen.getByRole('button', { name: 'Letter written (1)' }))
  expect(within(offers).queryByText('BI Analyst')).not.toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Letter written (1)' }))

  await user.click(screen.getByRole('button', { name: 'Group by company' }))
  const thales = screen.getByRole('list', { name: 'THALES' }) // shortest spelling names the group
  expect(within(thales).getAllByRole('listitem')).toHaveLength(2)
  expect(within(screen.getByRole('list', { name: 'Beta' })).getByText('Dev')).toBeInTheDocument()

  // save the current search + filters as a view, clear, then apply it back
  await user.type(screen.getByLabelText('Keywords'), 'python')
  await user.click(screen.getByRole('button', { name: 'Search' }))
  await screen.findByRole('heading', { name: 'Hit Dev' })
  await user.click(screen.getByRole('button', { name: 'Save this view' }))
  await user.type(screen.getByLabelText('View name, then Enter'), 'Py{Enter}')
  await waitFor(() =>
    expect(mocks.PATCH).toHaveBeenCalledWith('/api/v1/me/preferences', {
      body: { job_views: [{ name: 'Py', query: 'python' }] },
    }),
  )
  await user.click(screen.getByRole('button', { name: /Saved offers/ }))
  await user.clear(screen.getByLabelText('Keywords'))
  await user.click(await screen.findByRole('button', { name: 'Py' }))
  expect(screen.getByLabelText('Keywords')).toHaveValue('python')
  expect(screen.getByRole('button', { name: /Search results/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await user.click(screen.getByRole('button', { name: 'Remove view Py' }))
  await waitFor(() =>
    expect(mocks.PATCH).toHaveBeenLastCalledWith('/api/v1/me/preferences', {
      body: { job_views: [] },
    }),
  )
  await user.click(screen.getByRole('button', { name: 'Search every morning' }))
  await waitFor(() =>
    expect(mocks.POST).toHaveBeenCalledWith('/api/v1/flows/starters/job-hunter', {
      body: { query: 'python', where: undefined },
    }),
  )
})

test('arrow keys move the selection; the actions sit in the detail header, above the analysis', async () => {
  const user = userEvent.setup()
  const mk = (id: string, title: string) => ({
    ...job,
    id,
    data: { ...job.data, title, source_meta: { apply_url: null } },
  })
  mocks.GET.mockImplementation(async (url: string) => ({
    data: url === '/api/v1/jobs' ? [mk('a', 'Data Analyst'), mk('b', 'BI Analyst')] : [],
  }))
  renderPage()
  const offers = await screen.findByRole('list', { name: 'Offers' })
  const detail = screen.getByRole('article', { name: 'Data Analyst' })
  expect(
    within(detail.querySelector('header')!).getByRole('link', { name: /Write a cover letter/ }),
  ).toBeInTheDocument()
  await user.click(within(offers).getByRole('button', { name: /Data Analyst/ }))
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('article', { name: 'BI Analyst' })).toBeInTheDocument()
  expect(within(offers).getByRole('button', { name: /BI Analyst/ })).toHaveFocus()
})

test('offers load 25 at a time with a total; typing searches the server from the first page', async () => {
  const user = userEvent.setup()
  const mk = (from: number, n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ...job,
      id: `j${from + i}`,
      data: { ...job.data, source_meta: {}, title: `Offer ${from + i}` },
    }))
  mocks.GET.mockImplementation(
    async (url: string, opts?: { params?: { query?: { offset?: number; q?: string } } }) => {
      if (url !== '/api/v1/jobs') return { data: [] }
      const { offset = 0, q } = opts?.params?.query ?? {}
      const all = q ? mk(900, 1) : mk(0, 30)
      return {
        data: all.slice(offset, offset + 25),
        response: { headers: new Headers({ 'X-Total-Count': String(all.length) }) },
      }
    },
  )
  renderPage()
  expect(await screen.findByText('Showing 25 of 30', {}, { timeout: 4000 })).toBeInTheDocument()
  await user.click(screen.getByRole('button', { name: 'Show 5 more (5 left)' }))
  expect(await screen.findByText('Showing 30 of 30', {}, { timeout: 4000 })).toBeInTheDocument()

  await user.type(screen.getByLabelText('Search saved offers'), 'old')
  expect(await screen.findByText('Showing 1 of 1', {}, { timeout: 4000 })).toBeInTheDocument()
  expect(mocks.GET).toHaveBeenCalledWith('/api/v1/jobs', {
    params: { query: { limit: 25, offset: 0, q: 'old' } },
  })
})

test('right click on an offer lists its actions; Delete asks again, and the browser menu stays in fields', async () => {
  const user = userEvent.setup()
  const listed = { ...job, data: { ...job.data, source_meta: { apply_url: null } } }
  mocks.GET.mockImplementation(async (url: string) =>
    url === '/api/v1/jobs' ? { data: [listed] } : { data: [] },
  )
  mocks.DELETE.mockResolvedValue({ data: undefined })
  renderPage()
  const row = (await screen.findByRole('list', { name: 'Offers' })).querySelector('li')!
  expect(fireEvent.contextMenu(row)).toBe(false) // default prevented: our menu
  const menu = await screen.findByRole('menu')
  const names = within(menu)
    .getAllByRole('menuitem')
    .map((i) => i.textContent)
  expect(names).toEqual([
    'Open',
    'Write a cover letter',
    'Add to my tracker',
    'Check my fit',
    'Ask the Assistant',
    'Copy title',
    'Delete',
  ])
  await user.click(within(menu).getByRole('menuitem', { name: 'Delete' }))
  expect(mocks.DELETE).not.toHaveBeenCalled()
  await user.click(within(menu).getByRole('menuitem', { name: 'Confirm delete' }))
  await waitFor(() => expect(mocks.DELETE).toHaveBeenCalledTimes(1))
})
