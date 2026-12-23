import { cn } from 'cn'

const LOOK = {
  double: 'border-t-[3px] border-double border-ink',
  ink: 'border-t-2 border-ink',
  hairline: 'border-t border-rule',
  dotted: 'border-t border-dotted border-soft',
}

/** A horizontal rule between sections: double (page head), ink (section), hairline, dotted. */
export function Rule({
  kind = 'hairline',
  className,
}: {
  kind?: keyof typeof LOOK
  className?: string
}) {
  // no margin utility here: it would cancel the space a parent's `space-y-*` puts under the line
  return <hr className={cn('w-full border-0', LOOK[kind], className)} />
}
