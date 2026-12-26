import { PanelLeft, PanelRight, SquarePen } from 'lucide-react'
import { Link, useNavigate } from 'react-router'
import { AgentAvatar } from '@/components/agent/AgentAvatar'
import { Rule } from '@/components/type/Rule'
import { Button, buttonVariants } from '@/components/ui/button'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useAgent, useAgents, useFlow, useFlows } from '@/features/helpers/api'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { DeleteChatButton } from './ChatParts'

/** On a phone a button is its icon (the words stay for a screen reader), so the bar is one line. */
const ICON = 'max-md:size-11 max-md:px-0'
const WORD = 'max-md:sr-only'

/** The chat's top bar: chats toggle, who you talk to (a new chat can pick any agent), new chat,
 *  delete. The attached job lives in the message box. */
export function ChatBar({
  agentId,
  flowId,
  conversationId,
  shared,
  listOpen,
  onToggleList,
  paneOpen,
  onTogglePane,
}: {
  agentId: string | null
  flowId: string | null
  conversationId: string | undefined
  /** The Assistant conversation: it holds the inbox, so it is not deleted from here. */
  shared?: boolean
  listOpen: boolean
  onToggleList: () => void
  paneOpen: boolean
  onTogglePane: () => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const agent = useAgent(agentId ?? undefined)
  const agents = useAgents().data ?? []
  const flow = useFlow(flowId ?? undefined)
  const flows = (useFlows().data ?? []).filter((f) => !f.archived)
  const picks = !conversationId && agents.length + flows.length > 0
  return (
    <header className="shrink-0 space-y-2 pb-3 max-md:space-y-1">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 max-md:gap-x-1">
        <Button
          variant="ghost"
          size="sm"
          className={ICON}
          aria-expanded={listOpen}
          onClick={onToggleList}
        >
          <PanelLeft /> <span className={WORD}>{t('coach.chats')}</span>
        </Button>
        {/* a new chat's picker already names who you talk to: a phone shows it once */}
        <h1
          className={cn(
            'flex min-w-0 items-center gap-2 font-display text-2xl max-md:flex-1',
            picks && WORD,
          )}
        >
          {agent.data && <AgentAvatar spec={agent.data.avatar} size={26} />}
          <span className="truncate">
            {flowId ? (
              <Link
                to={`/automate?flow=${flowId}`}
                title={t('coach.team.open')}
                className="underline-offset-4 hover:underline"
              >
                {flow.data?.name ?? t('coach.team.open')}
              </Link>
            ) : agentId ? (
              (agent.data?.name ?? t('coach.agent'))
            ) : (
              t('coach.title')
            )}
          </span>
        </h1>
        {picks && <WhoPicker agentId={agentId} flowId={flowId} agents={agents} flows={flows} />}
        <div className="ml-auto flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            className={ICON}
            aria-expanded={paneOpen}
            onClick={onTogglePane}
          >
            <PanelRight /> <span className={WORD}>{t('coach.pane.toggle')}</span>
          </Button>
          <Link to="/chat" className={cn(buttonVariants({ size: 'sm', variant: 'outline' }), ICON)}>
            <SquarePen /> <span className={WORD}>{t('nav.new_chat')}</span>
          </Link>
          {conversationId && !shared && (
            <DeleteChatButton
              id={conversationId}
              onDeleted={() => navigate('/chat', { replace: true })}
            />
          )}
        </div>
      </div>
      <Rule kind="ink" />
    </header>
  )
}

type Named = { id: string; name: string }

/** Who a new chat is with: the Assistant, an agent or a flow. */
function WhoPicker(p: {
  agentId: string | null
  flowId: string | null
  agents: Named[]
  flows: Named[]
}) {
  const t = useT()
  const navigate = useNavigate()
  const { agentId, flowId, agents, flows } = p
  return (
    <NativeSelect
      size="sm"
      aria-label={t('coach.agent')}
      value={flowId ? `flow=${flowId}` : (agentId ?? '')}
      onChange={(e) => {
        const v = e.target.value
        navigate(!v ? '/chat' : v.startsWith('flow=') ? `/chat?${v}` : `/chat?agent=${v}`)
      }}
      className="max-w-48 min-w-0"
    >
      <NativeSelectOption value="">{t('coach.title')}</NativeSelectOption>
      {agents.length > 0 && (
        <optgroup label={t('coach.team.agents')}>
          {agents.map((a) => (
            <NativeSelectOption key={a.id} value={a.id}>
              {a.name}
            </NativeSelectOption>
          ))}
        </optgroup>
      )}
      {flows.length > 0 && (
        <optgroup label={t('coach.team.flows')}>
          {flows.map((f) => (
            <NativeSelectOption key={f.id} value={`flow=${f.id}`}>
              {f.name}
            </NativeSelectOption>
          ))}
        </optgroup>
      )}
    </NativeSelect>
  )
}
