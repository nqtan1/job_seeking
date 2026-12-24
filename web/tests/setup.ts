import '@testing-library/jest-dom/vitest'

// jsdom has no modal <dialog>: mark it open so its content is reachable by role and text.
HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
  this.setAttribute('open', '')
}
HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
  this.removeAttribute('open')
}
// jsdom scrolls nothing: whatever is watched counts as on screen.
globalThis.IntersectionObserver ??= class {
  private seen: IntersectionObserverCallback
  constructor(seen: IntersectionObserverCallback) {
    this.seen = seen
  }
  observe(target: Element) {
    this.seen([{ isIntersecting: true, target } as IntersectionObserverEntry], this as never)
  }
  unobserve() {}
  disconnect() {}
} as unknown as typeof IntersectionObserver
// jsdom lays nothing out, so nothing ever resizes.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
