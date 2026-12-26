import {
  AlignLeft,
  Brain,
  Briefcase,
  CalendarDays,
  FileText,
  Globe,
  Library,
  Mail,
  PenLine,
  Plug,
  Search,
  Send,
  ShoppingCart,
  StickyNote,
  Tag,
  Target,
  type LucideIcon,
} from 'lucide-react'
import { LevelBadge } from '@/components/agent/LevelBadge'
import { Kicker } from '@/components/type/Kicker'
import { type Tool, toolText, useToolsStatus } from '@/lib/tools'
import { useT } from '@/i18n'
import { cn } from 'cn'
import { useToolSettings } from './api'
import { StateText } from './StateText'
import { needsSettings, toolLevel, toolState } from './lib'
import { useToolsText } from './messages'

const PACK_ICON: Record<string, LucideIcon> = {
  career: Briefcase,
  calendar: CalendarDays,
  messages: Send,
  web: Globe,
  shopping: ShoppingCart,
}
/** A tool with its own picture; the others wear their pack's. */
const TOOL_ICON: Record<string, LucideIcon> = {
  send_email: Mail,
  telegram_send: Send,
  web_search: Search,
  read_page: FileText,
  summarise: AlignLeft,
  save_note: StickyNote,
  knowledge_search: Library,
  remember: Brain,
  letter_draft: PenLine,
  fit_check: Target,
  fit_read: Target,
  deals_search: Tag,
}
const PACKS = ['career', 'calendar', 'messages', 'web', 'shopping'] as const

const CARD =
  'flex min-h-24 w-full flex-col items-start gap-2 rounded-(--control-radius) border border-rule p-3 text-left outline-offset-2 hover:bg-sheet focus-visible:outline-2 focus-visible:outline-vermilion'

function Tile({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="grid size-9 shrink-0 place-items-center rounded-(--control-radius) bg-sheet text-ink">
      <Icon className="size-5" aria-hidden />
    </span>
  )
}

function ToolCard({ tool, here, onOpen }: { tool: Tool; here: boolean; onOpen: () => void }) {
  const tt = useT()
  const settings = useToolSettings(tool.id, needsSettings(tool)).data
  const health = useToolsStatus().data?.tools[tool.id]
  return (
    <button
      type="button"
      aria-current={here || undefined}
      onClick={onOpen}
      className={cn(CARD, here && 'border-ink bg-sheet')}
    >
      <span className="flex w-full items-start gap-2">
        <Tile icon={TOOL_ICON[tool.id] ?? PACK_ICON[tool.pack] ?? Plug} />
        <span className="ml-auto">
          <LevelBadge level={toolLevel(tool)} />
        </span>
      </span>
      <span className="t-body font-semibold">{toolText(tt, tool.id, 'name')}</span>
      <StateText state={toolState(health, settings)} />
    </button>
  )
}

/** The tools of the packs that are on, one block per pack, each tool a card with its picture,
 *  level and state: what it is, whether it works, at a glance. */
export function ToolGrid({
  tools,
  chosen,
  onOpen,
}: {
  tools: Tool[]
  chosen: string
  onOpen: (id: string) => void
}) {
  const t = useToolsText()
  const packs = [...PACKS, ...new Set(tools.map((x) => x.pack))].filter(
    (p, i, all) => all.indexOf(p) === i && tools.some((x) => x.pack === p),
  )
  return (
    <>
      {packs.map((pack) => (
        <section
          key={pack}
          aria-label={pack in PACK_ICON ? t(`tools.pack.${pack as 'career'}`) : pack}
          className="space-y-2"
        >
          <Kicker>{pack in PACK_ICON ? t(`tools.pack.${pack as 'career'}`) : pack}</Kicker>
          <ul className="grid gap-2 sm:grid-cols-2">
            {tools
              .filter((x) => x.pack === pack)
              .map((x) => (
                <li key={x.id}>
                  <ToolCard tool={x} here={x.id === chosen} onOpen={() => onOpen(x.id)} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </>
  )
}

const CONNECTIONS = [
  { id: 'google', icon: CalendarDays, label: 'tools.google' },
  { id: 'telegram', icon: Send, label: 'tools.telegram' },
  { id: 'mcp', icon: Plug, label: 'tools.mcp' },
] as const

/** Google, Telegram and MCP servers: the outside accounts the tools use. */
export function ConnectionGrid({
  chosen,
  onOpen,
}: {
  chosen: string
  onOpen: (id: string) => void
}) {
  const t = useToolsText()
  return (
    <section aria-labelledby="tools-connections" className="space-y-2">
      <Kicker>
        <span id="tools-connections">{t('tools.connections')}</span>
      </Kicker>
      <ul className="grid gap-2 sm:grid-cols-2">
        {CONNECTIONS.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              aria-current={chosen === c.id || undefined}
              onClick={() => onOpen(c.id)}
              className={cn(CARD, 'min-h-20', chosen === c.id && 'border-ink bg-sheet')}
            >
              <Tile icon={c.icon} />
              <span className="t-body font-semibold">{t(c.label)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
