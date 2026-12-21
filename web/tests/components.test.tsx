import { screen } from '@testing-library/react'
import { AiNote } from '@/components/AiNote'
import { ErrorMessage } from '@/components/ErrorMessage'
import { FitRing } from '@/components/FitRing'
import { FlowChain } from '@/components/FlowChain'
import { ProgressBar } from '@/components/ProgressBar'
import { renderWithApp } from './utils'

test('FitRing reads its value and clamps it', () => {
  renderWithApp(<FitRing value={128} />)
  expect(screen.getByRole('img', { name: 'Fit 100%' })).toHaveTextContent('100%')
})

test('ProgressBar exposes a known value, or none when indeterminate', () => {
  renderWithApp(
    <>
      <ProgressBar label="Known" value={60} />
      <ProgressBar label="Working" />
    </>,
  )
  expect(screen.getByRole('progressbar', { name: 'Known' })).toHaveAttribute('aria-valuenow', '60')
  expect(screen.getByRole('progressbar', { name: 'Working' })).not.toHaveAttribute('aria-valuenow')
})

test('FlowChain renders the steps in order', () => {
  renderWithApp(
    <FlowChain
      steps={[
        { label: 'Search', tone: 'info' },
        { label: 'Check', tone: 'warning' },
        { label: 'Save' },
      ]}
    />,
  )
  expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
    'Search',
    'Check',
    'Save',
  ])
})

test('the cv_required error says what to do and links to the CV page', () => {
  renderWithApp(
    <ErrorMessage
      error={{
        code: 'cv_required',
        detail: 'Upload your CV first: your fit, letters and advice start from it.',
      }}
    />,
    {
      at: '/',
      path: '/',
    },
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Upload your CV first: your fit, letters and advice start from it.',
  )
  expect(screen.getByRole('link', { name: 'Upload my CV' })).toHaveAttribute('href', '/profile')
})

test('AiNote says the text was written by AI', () => {
  renderWithApp(<AiNote />)
  expect(screen.getByText(/Written by AI/)).toBeInTheDocument()
})
