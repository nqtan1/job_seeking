/// <reference types="node" />
import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'

// Files come from our own API and are shown from memory: the storage has no place in the CSP.
describe('Hosting CSP', () => {
  it('shows pictures from memory and never a file from the storage itself', () => {
    const cfg = JSON.parse(readFileSync('../firebase.json', 'utf8'))
    const csp: string = cfg.hosting.headers[0].headers.find(
      (h: { key: string }) => h.key === 'Content-Security-Policy',
    ).value
    expect(csp.split(';').find((d) => d.trim().startsWith('img-src'))).toContain('blob:')
    expect(csp).not.toContain('storage.googleapis.com')
  })

  it('never answers a missing file with the page: browsers would keep it for a year', () => {
    const { rewrites } = JSON.parse(readFileSync('../firebase.json', 'utf8')).hosting
    expect(rewrites.at(-1)).toEqual({ source: '!/assets/**', destination: '/index.html' })
  })
})
