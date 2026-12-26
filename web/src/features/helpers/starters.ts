import type { Key, Vars } from '@/i18n'
import { type Graph, type VersionSpec, newId } from './graph'

const LANG = 'Always answer in the language of the notes you are given.'
const text: VersionSpec['output'] = { kind: 'text', fields: [] }

export type Starter = {
  id: string
  name: Key
  /** Label of each declared input, in order, in the user's language. */
  inputLabels: Key[]
  spec: VersionSpec
}

/** Curated starting points: ordinary, editable helpers (no special powers, no sharing). */
export const STARTERS: Starter[] = [
  {
    id: 'followup',
    name: 'helpers.st.followup.name',
    inputLabels: ['helpers.st.followup.input'],
    spec: {
      role: 'custom',
      instructions: `Write a short, polite follow-up message (4 to 6 sentences) to a recruiter about an application. Use the notes for the company, the role and when I applied. Be warm, specific and never pushy. Do not invent facts. ${LANG}`,
      model_tier: 'fast',
      run_tools: false,
      inputs: [{ name: 'notes', label: 'Company, role, when I applied', required: true }],
      context_sources: [],
      output: text,
    },
  },
  {
    id: 'redflags',
    name: 'helpers.st.redflags.name',
    inputLabels: [],
    spec: {
      role: 'custom',
      instructions: `Read the job and list warning signs a job seeker should know about: vague duties, unrealistic requirements, pay or contract concerns, pressure wording. Then give a risk level. Only use what the job text says. ${LANG}`,
      model_tier: 'fast',
      run_tools: false,
      inputs: [],
      context_sources: ['job'],
      output: {
        kind: 'fields',
        fields: [
          { name: 'risk', type: 'choice', options: ['low', 'medium', 'high'] },
          { name: 'signs', type: 'list', options: [] },
        ],
      },
    },
  },
  {
    id: 'interview',
    name: 'helpers.st.interview.name',
    inputLabels: [],
    spec: {
      role: 'custom',
      instructions: `Ask me one realistic interview question for this job, then give three bullet points on what a strong answer covers, using only facts from my profile. ${LANG}`,
      model_tier: 'smart',
      run_tools: false,
      inputs: [],
      context_sources: ['job', 'profile'],
      output: text,
    },
  },
  {
    id: 'pitch',
    name: 'helpers.st.pitch.name',
    inputLabels: [],
    spec: {
      role: 'custom',
      instructions: `Write a 30-second "why me" pitch for this job, in the first person, using only real strengths from my profile that match the job. No clichés. ${LANG}`,
      model_tier: 'fast',
      run_tools: false,
      inputs: [],
      context_sources: ['job', 'profile'],
      output: text,
    },
  },
  {
    id: 'reply',
    name: 'helpers.st.reply.name',
    inputLabels: ['helpers.st.reply.input'],
    spec: {
      role: 'custom',
      instructions: `Draft a brief, professional reply to the recruiter message in the notes. Answer what they ask, propose next steps, keep it friendly. Do not promise anything that is not in the notes. ${LANG}`,
      model_tier: 'fast',
      run_tools: false,
      inputs: [{ name: 'notes', label: 'The recruiter’s message', required: true }],
      context_sources: [],
      output: text,
    },
  },
  {
    id: 'bestbuy',
    name: 'helpers.pages.tpl.shop.best',
    inputLabels: [
      'helpers.pages.tpl.shop.product',
      'helpers.pages.tpl.shop.budget',
      'helpers.pages.tpl.shop.country',
    ],
    spec: {
      role: 'custom',
      instructions: `Help me choose what to buy. Search the shops of my country with product_search, inside my budget; search again with other words if the offers are not the product I asked for. In Vietnam also look for vouchers with deals_search. Check what tests and buyers say with web_search. Then recommend at most 3 offers, the best one first: name, shop, price, link, why, and one weak point. Copy prices and links exactly as the tools gave them, say when shipping is not included, and say which shops could not be searched. If nothing fits, say so and tell me what would. ${LANG}`,
      model_tier: 'smart',
      run_tools: true,
      tools: ['product_search', 'deals_search', 'web_search', 'read_page'],
      inputs: [
        { name: 'product', label: 'What I want to buy', required: true },
        { name: 'budget', label: 'Budget', required: false },
        { name: 'country', label: 'Country (France or Vietnam)', required: true },
      ],
      context_sources: [],
      output: text,
    },
  },
]

const BLANK_SPEC: VersionSpec = {
  role: 'custom',
  instructions: 'Describe what this helper should do, in plain words.',
  model_tier: 'fast',
  run_tools: false,
  inputs: [{ name: 'notes', label: 'Notes', required: true }],
  context_sources: [],
  output: text,
}

type Translate = (key: Key, vars?: Vars) => string

/** The spec with its input labels in the user's language (the instructions stay as written: they
 *  are what the model reads, and the user can edit them). A blank helper gets a hint in their
 *  language instead of the English placeholder. */
export function localized(spec: VersionSpec, labels: Key[], t: Translate): VersionSpec {
  const blank = spec === BLANK_SPEC
  return {
    ...spec,
    instructions: blank ? t('helpers.blank.instructions') : spec.instructions,
    inputs: (spec.inputs ?? []).map((i, k) => ({
      ...i,
      label: labels[k] ? t(labels[k]) : i.label,
    })),
  }
}

/** The server's cap on helpers per account (backend MAX_AGENTS_PER_ORG): a hint, the server decides. */

/** A ready-made automation: which starter helpers it needs and how they are wired. Step 0 is Start,
 *  1..n the helpers (in order), n+1 the Result. A link is [from, to, [input, value][]]. */
export type Template = {
  id: string
  name: Key
  helpers: string[]
  start: { name: string; label: Key; required: boolean }[]
  result: { name: string; label: Key }[]
  links: [number, number, [string, string][]][]
}

const OPTIONAL_NOTES = { name: 'notes', label: 'helpers.fixed.notes', required: false } as const

export const TEMPLATES: Template[] = [
  {
    id: 'followup',
    name: 'helpers.pages.tpl.followup.name',
    helpers: ['followup'],
    start: [{ name: 'notes', label: 'helpers.st.followup.input', required: true }],
    result: [{ name: 'message', label: 'helpers.fixed.body' }],
    links: [
      [0, 1, [['notes', '{{notes}}']]],
      [1, 2, [['message', '{{text}}']]],
    ],
  },
  {
    id: 'redflags',
    name: 'helpers.pages.tpl.redflags.name',
    helpers: ['redflags'],
    start: [OPTIONAL_NOTES],
    result: [
      { name: 'risk', label: 'helpers.pages.tpl.risk' },
      { name: 'signs', label: 'helpers.pages.tpl.signs' },
    ],
    links: [
      [0, 1, []],
      [
        1,
        2,
        [
          ['risk', '{{risk}}'],
          ['signs', '{{signs}}'],
        ],
      ],
    ],
  },
  {
    id: 'interview',
    name: 'helpers.pages.tpl.interview.name',
    helpers: ['interview', 'pitch'],
    start: [OPTIONAL_NOTES],
    result: [
      { name: 'question', label: 'helpers.pages.tpl.question' },
      { name: 'pitch', label: 'helpers.st.pitch.name' },
    ],
    links: [
      [0, 1, []],
      [0, 2, []],
      [1, 3, [['question', '{{text}}']]],
      [2, 3, [['pitch', '{{text}}']]],
    ],
  },
]

/** Listed only where the shopping tools are on (ADR 0085). */
export const BEST_BUY: Template = {
  id: 'bestbuy',
  name: 'helpers.pages.tpl.shop.best',
  helpers: ['bestbuy'],
  start: [
    { name: 'product', label: 'helpers.pages.tpl.shop.product', required: true },
    { name: 'budget', label: 'helpers.pages.tpl.shop.budget', required: false },
    { name: 'country', label: 'helpers.pages.tpl.shop.country', required: true },
  ],
  result: [{ name: 'choice', label: 'helpers.pages.tpl.shop.choice' }],
  links: [
    [
      0,
      1,
      [
        ['product', '{{product}}'],
        ['budget', '{{budget}}'],
        ['country', '{{country}}'],
      ],
    ],
    [1, 2, [['choice', '{{text}}']]],
  ],
}

/** The graph of a template, once its helpers exist: `steps` are those helpers, in order. */
export function templateGraph(
  tpl: Template,
  steps: { agent_id: string; agent_version_id: string }[],
  t: Translate,
): Graph {
  const ids = Array.from({ length: steps.length + 2 }, newId)
  const mid = ((steps.length - 1) * 130) / 2
  const last = steps.length + 1
  const field = (f: { name: string; label: Key; required?: boolean }) => ({
    name: f.name,
    label: t(f.label),
    required: f.required ?? true,
  })
  return {
    schema_version: 1,
    scope: [],
    nodes: [
      { type: 'input', id: ids[0], position: { x: 0, y: mid }, fields: tpl.start.map(field) },
      ...steps.map((s, i) => ({
        type: 'agent' as const,
        id: ids[i + 1],
        position: { x: 340, y: i * 130 },
        ...s,
      })),
      {
        type: 'output',
        id: ids[last],
        position: { x: 680, y: mid },
        fields: tpl.result.map(field),
      },
    ],
    edges: tpl.links.map(([from, to, map]) => ({
      id: newId(),
      from: { node: ids[from], port: 'out' },
      to: ids[to],
      map: map.map(([input, value]) => ({ input, value })),
    })),
  }
}

/** "Research report" (ADR 0052): tool steps only, no agent. Start → research → your review →
 *  Result. The check notes of the research are what the review asks you to look at. */
export function researchGraph(t: Translate): Graph {
  const [start, research, review, end] = Array.from({ length: 4 }, newId)
  const at = (x: number) => ({ x, y: 0 })
  const link = (from: string, to: string, map: Record<string, string>) => ({
    id: newId(),
    from: { node: from, port: 'out' as const },
    to,
    map: Object.entries(map).map(([input, value]) => ({ input, value })),
  })
  const field = (name: string, label: Key, required = false) => ({
    name,
    label: t(label),
    required,
  })
  return {
    schema_version: 1,
    scope: [],
    nodes: [
      {
        type: 'input',
        id: start,
        position: at(0),
        fields: [
          field('question', 'helpers.pages.tpl.research.question', true),
          field('focus', 'helpers.pages.tpl.research.focus'),
          field('language', 'helpers.pages.tpl.research.language'),
        ],
      },
      {
        type: 'tool',
        id: research,
        position: at(340),
        tool: 'research_report',
        fixed: {},
        settings: {},
      },
      { type: 'tool', id: review, position: at(680), tool: 'review', fixed: {}, settings: {} },
      {
        type: 'output',
        id: end,
        position: at(1020),
        fields: [field('report', 'helpers.pages.tpl.research.report', true)],
      },
    ],
    edges: [
      link(start, research, {
        question: '{{question}}',
        focus: '{{focus}}',
        language: '{{language}}',
      }),
      link(research, review, { value: '{{report}}', instructions: '{{notes}}' }),
      link(review, end, { report: '{{value}}' }),
    ],
  }
}
