import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { InstructionsField, AgentSpecForm } from '@/features/helpers/HelperForm'
import type { VersionSpec } from '@/features/helpers/graph'

const custom: VersionSpec = {
  role: 'custom',
  instructions: 'Write a follow-up.',
  model_tier: 'fast',
  run_tools: false,
  inputs: [{ name: 'notes', label: 'Notes', required: true }],
  context_sources: [],
  output: { kind: 'text', fields: [] },
}

test('a built-in role keeps its own prompt and format: only extra preferences are editable', async () => {
  const onChange = vi.fn()
  const user = userEvent.setup()
  const client = new QueryClient() // the tool picker asks for /tools (off here: no /me)
  const { rerender } = render(<AgentSpecForm spec={custom} onChange={onChange} />, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  expect(screen.getByText('What you give it')).toBeInTheDocument()

  await user.selectOptions(screen.getByLabelText('Type of agent'), 'letter')
  expect(onChange).toHaveBeenCalledWith(
    expect.objectContaining({
      role: 'letter',
      inputs: [],
      context_sources: ['profile', 'job', 'fit'],
    }),
  )

  rerender(<AgentSpecForm spec={{ ...custom, role: 'letter', inputs: [] }} onChange={onChange} />)
  expect(screen.queryByText('What you give it')).not.toBeInTheDocument() // locked by the role
  rerender(<InstructionsField spec={{ ...custom, role: 'letter' }} onChange={onChange} />)
  expect(screen.getByLabelText('Your extra preferences')).toBeInTheDocument()
  rerender(<AgentSpecForm spec={{ ...custom, role: 'letter', inputs: [] }} onChange={onChange} />)
  expect(screen.getByText(/writes a cover letter of about 200 words/)).toBeInTheDocument()
})
