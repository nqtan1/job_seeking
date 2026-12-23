import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ContextMenu } from '@/components/ContextMenu'
import { type MenuItem, useContextMenu } from '@/components/contextMenu'

const picked = vi.fn()
const ITEMS: MenuItem[] = [
  { id: 'a', label: 'First', onSelect: () => picked('a') },
  { id: 'b', label: 'Second', onSelect: () => picked('b') },
  { id: 'c', label: 'Third', disabledReason: 'Not now', onSelect: () => picked('c') },
]

function Harness() {
  const menu = useContextMenu<string>()
  return (
    <div>
      <ul>
        <li {...menu.rowProps('row')}>
          <button type="button">Row</button>
        </li>
      </ul>
      <textarea aria-label="Note" {...menu.rowProps('note')} />
      <ContextMenu menu={menu} items={ITEMS} />
    </div>
  )
}

test('opens at the pointer, moves with arrows, activates, closes with Esc and returns focus', async () => {
  const user = userEvent.setup()
  render(<Harness />)
  const row = screen.getByRole('button', { name: 'Row' })
  expect(fireEvent.contextMenu(row, { clientX: 30, clientY: 40 })).toBe(false)
  const menu = await screen.findByRole('menu')
  expect(menu).toHaveStyle({ left: '30px', top: '40px' })
  expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus()
  await user.keyboard('{ArrowDown}')
  expect(screen.getByRole('menuitem', { name: 'Second' })).toHaveFocus()
  await user.keyboard('{ArrowDown}{ArrowDown}') // the disabled item is reachable but inert
  await user.keyboard('{Home}')
  expect(screen.getByRole('menuitem', { name: 'First' })).toHaveFocus()
  await user.keyboard('{End}{Enter}')
  expect(picked).not.toHaveBeenCalled()
  expect(screen.getByRole('menuitem', { name: /Third/ })).toHaveAttribute('aria-disabled', 'true')
  await user.keyboard('{Home}{Enter}')
  expect(picked).toHaveBeenCalledWith('a')
  expect(screen.queryByRole('menu')).toBeNull()

  row.focus()
  await user.keyboard('{Shift>}{F10}{/Shift}') // the keyboard opens it at the row
  expect(await screen.findByRole('menu')).toBeInTheDocument()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('menu')).toBeNull()
  expect(row).toHaveFocus()

  fireEvent.contextMenu(row, { clientX: 30, clientY: 40 })
  const other = screen.getByLabelText('Note')
  other.getBoundingClientRect = () => new DOMRect(200, 0, 100, 100)
  fireEvent.scroll(other) // a list beside it scrolls: the menu stays
  expect(screen.getByRole('menu')).toBeInTheDocument()
  other.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100)
  fireEvent.scroll(other) // what is under it scrolls
  expect(screen.queryByRole('menu')).toBeNull()

  fireEvent.contextMenu(row)
  await screen.findByRole('menu')
  await user.click(document.body) // click outside
  expect(screen.queryByRole('menu')).toBeNull()
})

test('a long press on touch opens it; the browser menu stays in fields, on a selection, with Shift', () => {
  vi.useFakeTimers()
  render(<Harness />)
  const row = screen.getByRole('button', { name: 'Row' })
  fireEvent.touchStart(row, { touches: [{ clientX: 5, clientY: 5 }] })
  act(() => void vi.advanceTimersByTime(500))
  expect(screen.getByRole('menu')).toBeInTheDocument()
  fireEvent.touchEnd(row)
  vi.useRealTimers()
  fireEvent.keyDown(document.body, { key: 'Escape' })

  expect(fireEvent.contextMenu(screen.getByLabelText('Note'))).toBe(true) // native
  expect(fireEvent.contextMenu(row, { shiftKey: true })).toBe(true)
  vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => 'abc' } as Selection)
  expect(fireEvent.contextMenu(row)).toBe(true)
})
