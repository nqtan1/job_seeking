import 'katex/dist/katex.min.css'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'

type Node = {
  type: string
  children?: Node[]
  data?: { hProperties?: object }
  spread?: boolean | null
}

const hasMath = (node: Node) => !!node.children?.some((c) => c.type === 'inlineMath')

const lines = (node: Node) => {
  const [only, more] = node.children ?? []
  if (node.type === 'paragraph' && only?.type === 'inlineMath' && !more)
    only.data = { ...only.data, hProperties: { className: ['language-math', 'math-display'] } }
  // a list item keeps its paragraph, the box that scrolls when a formula in it is too wide
  if (node.type === 'listItem' && node.children?.some(hasMath)) node.spread = true
  node.children?.forEach(lines)
}

/** remark-math, and a formula alone in its paragraph gets its own line also when `$$…$$` is written
 *  on one line (as models do): centred, and scrolling in its own box when it is wider than the text. */
function remark(this: ThisParameterType<typeof remarkMath>) {
  remarkMath.call(this)
  return lines
}

/** The maths plugins and their stylesheet, one lazy chunk (see `useMath` in Markdown.tsx). */
export type Plugins = typeof math
export const math = { remark, rehype: rehypeKatex }
