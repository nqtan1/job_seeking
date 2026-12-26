import type { components } from '@/lib/api/schema'

type S = components['schemas']

export const MAX_TOOLS = 12 // backend helpers/schemas.MAX_TOOLS
/** A tool an agent can be given (backend helpers/schemas.agent_tool): the chat ones, and the page
 *  reader, which only works in runs. */
export const givable = (t: S['ToolOut']) =>
  t.id === 'read_page' || (t.chat && t.effect !== 'outside')

export const FIELD_TYPES = ['text', 'number', 'boolean', 'choice', 'list'] as const
type Shape = Pick<S['VersionSpec'], 'inputs' | 'output'>
export type ShapeProblem = 'blank' | 'twice' | 'options'

/** The answer as the server takes it: choices trimmed, and only on a choice. */
export const cleanOutput = (o: S['OutputSpec']): S['OutputSpec'] => ({
  kind: o.kind,
  fields:
    o.kind === 'text'
      ? []
      : (o.fields ?? []).map((f) => ({
          ...f,
          options:
            f.type === 'choice' ? (f.options ?? []).map((x) => x.trim()).filter(Boolean) : [],
        })),
})

/** What is wrong with an agent's inputs or answer fields (the server checks the same), or null. */
export function shapeProblem({ inputs = [], output }: Shape): ShapeProblem | null {
  const fields = output ? (cleanOutput(output).fields ?? []) : []
  if (inputs.some((i) => !i.name || !i.label.trim()) || fields.some((f) => !f.name)) return 'blank'
  if ([inputs, fields].some((l) => new Set(l.map((x) => x.name)).size < l.length)) return 'twice'
  const bad = (o: string[]) =>
    o.length < 2 || o.length > 8 || new Set(o).size < o.length || o.some((x) => x.length > 40)
  return fields.some((f) => f.type === 'choice' && bad(f.options ?? [])) ? 'options' : null
}

export const SOURCES = ['profile', 'job', 'fit', 'memory', 'situation'] as const
export const PERMISSION_MAX_DAYS = 90 // backend helpers/authority.PERMISSION_MAX_DAYS

/** A tool that can get a standing permission: it acts outside and has a daily limit. */
export const grantable = (t: S['ToolOut']) => t.grantable && !!t.daily_cap

/** `YYYY-MM-DD` of a local day, `days` after `from`. */
export function day(from: Date, days = 0): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

export type PermissionDraft = { tool: string; target: string; cap: string; expiry: string }
export type PermissionProblem = 'target' | 'cap' | 'expiry'

/** What is wrong with a permission before it is sent (the server checks the same rules), or null. */
export function permissionProblem(
  d: PermissionDraft,
  tool: S['ToolOut'] | undefined,
  now = new Date(),
): PermissionProblem | null {
  if (!d.target.trim()) return 'target'
  const cap = Number(d.cap)
  if (!Number.isInteger(cap) || cap < 1 || cap > (tool?.daily_cap ?? 0)) return 'cap'
  if (d.expiry && (d.expiry < day(now, 1) || d.expiry > day(now, PERMISSION_MAX_DAYS)))
    return 'expiry'
  return null
}

/** The request body: the end day at local midnight (inside the 90 days), none = the server's 90 days. */
export const permissionBody = (d: PermissionDraft, agentId: string): S['PermissionIn'] => ({
  tool_id: d.tool,
  target: d.target.trim(),
  agent_id: agentId,
  daily_cap: Number(d.cap),
  expires_at: d.expiry ? new Date(`${d.expiry}T00:00:00`).toISOString() : null,
})

export const SKILL_TEXT_MAX = 6000 // backend: instructions limit
export const SKILL_NAME_MAX = 200 // backend: name limit
export const SKILL_CAP = { agent: 3, all: 2 } as const // active skills per agent / for every agent

/** The error codes of the skills routes that have their own sentence. */
export const SKILL_ERRORS = [
  'skill_stale',
  'skill_name_taken',
  'skills_limit',
  'skills_active_limit',
]
export const skillErrorCode = (e: unknown): string | null => {
  const code = (e as { code?: string } | null | undefined)?.code ?? ''
  return SKILL_ERRORS.includes(code) ? code : null
}

/** Only what changed; new text goes with `based_on`, the version the editor opened. */
export const skillPatch = (
  s: S['SkillOut'],
  d: { name: string; instructions: string; enabled: boolean },
): S['SkillPatch'] & { id: string } => ({
  id: s.id,
  ...(d.name !== s.name && { name: d.name }),
  ...(d.enabled !== s.enabled && { enabled: d.enabled }),
  ...(d.instructions !== s.instructions && { instructions: d.instructions, based_on: s.version }),
})

export const SKILL_FILE_MAX = 100_000 // bytes: a skill file is a few lines, never a book
export type SkillDraft = { name: string; instructions: string }
export type SkillFileProblem = 'big' | 'binary' | 'empty'

/** A `.md` file as a skill, the open SKILL.md format included (agentskills.io; its scripts and
 *  `allowed-tools` are never read). Front matter (`---` lines with `name:` / `description:`, other keys ignored),
 *  else the first `# Heading`, else the file name gives the name. The text stays plain text (untrusted). */
export function parseSkillMd(raw: string, fileName: string): SkillDraft {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n')
  const meta: Record<string, string> = {}
  if (lines[0]?.trim() === '---') {
    const end = lines.findIndex((l, i) => i > 0 && l.trim() === '---')
    if (end > 0) {
      let key = ''
      for (const l of lines.splice(0, end + 1).slice(1, -1)) {
        const m = /^([\w-]+)\s*:\s*(.*)$/.exec(l)
        if (m) {
          key = m[1].toLowerCase()
          // `>` or `|`: the value is the indented lines below
          meta[key] = /^[>|][+-]?$/.test(m[2].trim()) ? '' : m[2].trim()
        } else if (key && /^\s+\S/.test(l)) meta[key] = `${meta[key]} ${l.trim()}`.trim()
      }
      for (const k in meta) meta[k] = meta[k].replace(/^(["'])(.*)\1$/, '$2')
    }
  }
  const h = lines.findIndex((l) => /^#\s+\S/.test(l))
  const heading = h >= 0 ? lines.splice(h, 1)[0].replace(/^#\s+/, '').trim() : ''
  const stem = fileName.replace(/\.[^.]*$/, '')
  const name = (meta.name || heading || stem).trim().slice(0, SKILL_NAME_MAX)
  const body = lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
  return { name, instructions: [meta.description, body].filter(Boolean).join('\n\n') }
}

/** Why a file cannot be read as a skill, or null. `text` is the decoded content. */
export const skillFileProblem = (size: number, text: string): SkillFileProblem | null =>
  size > SKILL_FILE_MAX ? 'big' : text.includes('\0') ? 'binary' : null

/** A skill as a `.md` file the import reads back: name in the front matter, then the instructions. */
export const skillToMd = (s: SkillDraft) =>
  `---\nname: ${s.name.replace(/\s+/g, ' ')}\n---\n\n${s.instructions}\n`

/** Save text as a file in the browser (no server round trip). */
export function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown' }))
  const a = document.createElement('a')
  a.href = url
  a.download = fileName.replace(/[\\/:*?"<>|]+/g, '-')
  a.click()
  URL.revokeObjectURL(url)
}
