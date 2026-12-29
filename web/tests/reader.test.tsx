/// <reference types="node" />
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PdfView } from '@/components/reader/PdfPages'
import { Reader } from '@/components/reader/Reader'
import { pagePx } from '@/components/reader/fit'
import type { DocumentPages } from '@/components/reader/types'

const mocks = vi.hoisted(() => ({ GET: vi.fn() }))
// a private file is read with the sign-in (lib/files)
vi.mock('@/lib/auth', () => ({ getAuthHeaders: async () => ({}) }))
vi.mock('@/lib/app-check', () => ({ getAppCheckHeaders: async () => ({}) }))
vi.mock('@/lib/api/client', () => ({ api: mocks }))

const getPage = vi.fn(async () => ({
  getViewport: () => ({
    width: 300,
    height: 400,
    convertToViewportPoint: (x: number, y: number) => [x, 400 - y],
  }),
  getTextContent: async () => ({
    items: [{ str: 'Bonjour', transform: [1, 0, 0, 1, 30, 300], width: 60, height: 20 }],
  }),
  render: () => ({ cancel: vi.fn(), promise: Promise.resolve() }),
}))
vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: {},
  getDocument: () => ({ promise: Promise.resolve({ getPage, numPages: 2 }), destroy: vi.fn() }),
}))
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: '/worker.js' }))

// boxes are fractions (0-1) of the page, as the API sends them
const box = (x: number, y: number, text: string) => ({ x, y, w: 0.4, h: 0.03, text })
const data: DocumentPages = {
  fileUrl: '/api/v1/documents/d1/content',
  pages: [1, 2, 3].map((n) => ({
    n,
    width: 600,
    height: 848,
    text: `Page ${n}`,
    boxes: [box(0.1, 0.12, `Line one of page ${n}`)],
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
  beforeEach(() => {
    const pdf = { headers: { 'content-type': 'application/pdf' } }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('%PDF-', pdf)),
    )
  })

  it('fits the whole page for heights 520, 588 and 860, and the page is that wide', () => {
    expect([520, 588, 860].map(pagePx)).toEqual([322, 370, 563])
    show()
    expect(pageEl(1).style.width).toBe('370px')
  })

  it('highlights a cited quote on its page only, placed from its boxes', () => {
    show({ cite: { page: 2, boxes: [{ x: 0.1, y: 0.25, w: 0.5, h: 0.05, text: 'Line' }] } })
    const marks = document.querySelectorAll<HTMLElement>('[data-highlight]')
    expect(marks).toHaveLength(1)
    expect(pageEl(2).contains(marks[0])).toBe(true)
    expect(marks[0].style.left).toBe('10%')
    expect(marks[0].style.top).toBe('25%')
    expect(marks[0].style.width).toBe('50%')
    expect(marks[0].style.height).toBe('5%')
  })

  it('has a selectable text layer aligned to the boxes; selecting a line reaches onQuote', async () => {
    const onQuote = vi.fn()
    show({ onQuote })
    const span = [...pageEl(1).querySelectorAll('span')].find(
      (e) => e.textContent === 'Line one of page 1',
    )!
    expect(span.style.left).toBe('10%')
    expect(span.style.top).toBe('12%')
    expect(getComputedStyle(span).pointerEvents).not.toBe('none')
    window.getSelection()!.selectAllChildren(span)
    fireEvent.mouseUp(pageEl(1))
    expect(onQuote).toHaveBeenCalledWith('Line one of page 1')
  })

  it('says so when a PDF has no selectable text', () => {
    show({ data: { ...data, pages: data.pages.map((p) => ({ ...p, boxes: [] })) } })
    expect(screen.getByText('This file has no selectable text.')).toBeInTheDocument()
  })

  it('scrolls sideways only in page-width mode', async () => {
    const user = userEvent.setup()
    show()
    const area = pageEl(1).parentElement!
    expect(area).toHaveClass('overflow-x-hidden')
    await user.click(screen.getByRole('button', { name: 'Page width' }))
    expect(area).toHaveClass('overflow-x-scroll')
    expect(area).not.toHaveClass('overflow-x-hidden')
  })

  it('the toolbar buttons are reachable with Tab, with their labels', async () => {
    const user = userEvent.setup()
    show()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Next page' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Page width' })).toHaveFocus()
    await user.tab()
    expect(screen.getByRole('button', { name: 'Zoom out' })).toHaveFocus()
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

  it('opens on the cited page', async () => {
    const seen: (string | undefined)[] = []
    const before = Element.prototype.scrollIntoView
    Element.prototype.scrollIntoView = function (this: HTMLElement) {
      seen.push(this.dataset.page)
    }
    show({ cite: { page: 2, boxes: [] } })
    await waitFor(() => expect(seen).toContain('2'))
    Element.prototype.scrollIntoView = before
  })

  it('draws only the pages near the screen, so a long paper stays light', async () => {
    const eyes: ((on: boolean) => void)[] = []
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        private seen: (e: { isIntersecting: boolean }[]) => void
        constructor(seen: (e: { isIntersecting: boolean }[]) => void) {
          this.seen = seen
        }
        observe(el: HTMLElement) {
          eyes[Number(el.dataset.page)] = (on) => this.seen([{ isIntersecting: on }])
        }
        disconnect() {}
      },
    )
    show()
    act(() => eyes[1](true))
    await waitFor(() => expect(pageEl(1).querySelector('canvas')).toBeInTheDocument())
    expect(pageEl(3).querySelector('canvas')).toBeNull()
    expect(pageEl(3)).toHaveTextContent('Line one of page 3') // its text stays, to find and select
    act(() => {
      eyes[1](false)
      eyes[3](true)
    })
    expect(pageEl(1).querySelector('canvas')).toBeNull()
    expect(pageEl(3).querySelector('canvas')).toBeInTheDocument()
    vi.unstubAllGlobals()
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
        <Reader docId="w1" height={588} />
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

  it('shows a file by its link alone: every page, its text in place, no iframe', async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <PdfView url="/api/v1/documents/d2/content" title="plan.pdf" />
      </QueryClientProvider>,
    )
    expect(await screen.findByRole('group', { name: 'plan.pdf' })).toBeInTheDocument()
    await waitFor(() => expect(document.querySelectorAll('[data-page]')).toHaveLength(2))
    const word = pageEl(1).querySelector('span')!
    expect(word).toHaveTextContent('Bonjour')
    expect([word.style.left, word.style.top, word.style.width]).toEqual(['10%', '20%', '20%'])
    expect(document.querySelector('iframe')).toBeNull()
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
