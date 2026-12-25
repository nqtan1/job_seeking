import { render, screen, waitFor } from '@testing-library/react'
import { Markdown } from '@/features/coach/Markdown'

test('maths between $ is drawn by KaTeX (loaded on demand) and a single line break is kept', async () => {
  const { container } = render(
    <Markdown>{'Tập $A = [-1, 5]$\nDòng hai\n\n$$m \\in [1, 3]$$'}</Markdown>,
  )
  await waitFor(() => expect(container.querySelectorAll('.katex').length).toBe(2))
  // alone in its paragraph: a line of its own, which can scroll by itself
  expect(container.querySelectorAll('.katex-display').length).toBe(1)
  expect(container.querySelector('br')).not.toBeNull() // "\n" is a new line, not a space
  expect(screen.getByText(/Dòng hai/)).toBeInTheDocument()
  expect(container.textContent).not.toContain('$') // no raw delimiters left
})
