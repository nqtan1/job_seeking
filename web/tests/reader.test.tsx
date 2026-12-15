/// <reference types="node" />
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { Reader } from '@/components/reader/Reader'
import { pagePx } from '@/components/reader/fit'
import type { DocumentPages } from '@/components/reader/types'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const getPage = vi.fn(async () => ({
  getViewport: () => ({ width: 300, height: 424 }),
  render: () => ({ cancel: vi.fn(), promise: Promise.resolve() }),
}))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({ getPage }), destroy: vi.fn() }),
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.js' }))

const box = (x: number, y: number, text: string) => ({ x, y, w: 100, h: 20, text })
const data: DocumentPages = {
  fileUrl: 'https://files.example/cv.pdf',
  pages: [1, 2, 3].map((n) => ({
    n,
    width: 600,
    height: 848,
    text: `Page ${n}`,
    boxes: [box(60, 100, `Line one of page ${n}`)],
  })),
}

function show(props: Partial<Parameters<typeof Reader>[0]> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <Reader docId="d1" height={588} data={data} {...props} />
    </QueryClientProvider>,
  )
}
const pageEl = (n: number) => document.querySelector<HTMLElement>(`[data-page="${n}"]`)!

describe('Reader', () => {
  it('fits the whole page for heights 520, 588 and 860, and the page is that wide', () => {
    expect([520, 588, 860].map(pagePx)).toEqual([322, 370, 563])
    show()
    expect(pageEl(1).style.width).toBe('370px')
  })

  it('highlights a cited quote on its page only, placed from its boxes', () => {
    show({ cite: { page: 2, boxes: [{ x: 60, y: 212, w: 300, h: 42.4, text: 'Line' }] } })
    const marks = document.querySelectorAll<HTMLElement>('[data-highlight]')
    expect(marks).toHaveLength(1)
    expect(pageEl(2).contains(marks[0])).toBe(true)
    expect(marks[0].style.left).toBe('10%')
    expect(marks[0].style.top).toBe('25%')
    expect(marks[0].style.width).toBe('50%')
    expect(marks[0].style.height).toBe('5%')
  })

  it('reports selected text through onQuote', async () => {
    const onQuote = vi.fn()
    show({ onQuote })
    vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => ' Line one ' } as Selection)
    await userEvent.pointer([{ target: pageEl(1) }, { keys: '[MouseLeft]', target: pageEl(1) }])
    expect(onQuote).toHaveBeenCalledWith('Line one')
  })

  it('works from the keyboard: next page, page-width toggle, zoom limits', async () => {
    const user = userEvent.setup()
    show()
    const next = screen.getByRole('button', { name: 'Next page' })
    next.focus()
    await user.keyboard('{Enter}')
    expect(screen.getByText('Page 2 of 3')).toBeInTheDocument()
    await user.tab()
    await user.keyboard('{Enter}') // fit toggle
    expect(pageEl(1).style.width).toContain('100cqw')
    const out = screen.getByRole('button', { name: 'Zoom out' })
    for (let i = 0; i < 4; i++) await user.click(out)
    expect(out).toBeDisabled()
    await waitFor(() => expect(getPage).toHaveBeenCalled()) // pdf.js loaded on use
  })

  it('reads the typed pages route and draws a web item from its inline html, no file fetch', async () => {
    mocks.GET.mockResolvedValue({
      data: {
        pages: [],
        file_url: null,
        html: '<p>Saved page</p><img src="https://x.example/a.png">',
      },
    })
    const fetchSpy = vi.spyOn(globalThis, 'fetch')
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Reader docId="w1" height={588} kind="web" />
      </QueryClientProvider>,
    )
    const frame = await screen.findByTitle('Saved web page')
    expect(mocks.GET).toHaveBeenCalledWith('/api/v1/library/{doc_id}/pages', {
      params: { path: { doc_id: 'w1' } },
    })
    expect(frame.getAttribute('srcdoc')).toContain('<meta name="referrer" content="no-referrer">')
    expect(frame.getAttribute('srcdoc')).toContain('Saved page')
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer')
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('keeps pdf.js out of the first-load bundle (only a lazy import inside the reader)', () => {
    const dir = 'src/components/reader'
    for (const f of readdirSync(dir)) {
      const src = readFileSync(join(dir, f), 'utf8')
      expect(src).not.toMatch(/^import (?!type).*['"]pdfjs-dist/m)
    }
    expect(readFileSync(join(dir, 'PdfPages.tsx'), 'utf8')).toContain("import('pdfjs-dist')")
  })
})
