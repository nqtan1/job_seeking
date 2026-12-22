import 'katex/dist/katex.min.css'
import rehypeKatex from 'rehype-katex'
import remarkMath from 'remark-math'

/** The maths plugins and their stylesheet, one lazy chunk (see `useMath` in Markdown.tsx). */
export type Plugins = typeof math
export const math = { remark: remarkMath, rehype: rehypeKatex }
