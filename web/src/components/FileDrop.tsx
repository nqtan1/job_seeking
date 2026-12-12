import { FileCheck2, Upload } from 'lucide-react'
import { useState } from 'react'
import { cn } from 'cn'

/** A dashed drop zone instead of the browser's "Choose File" box: drop a file or click to pick one.
 *  The real input stays (visually hidden) and is named by `label`, so it works with the keyboard,
 *  screen readers and `setInputFiles`. */
export function FileDrop({
  id,
  label,
  prompt,
  hint,
  accept,
  disabled,
  multiple,
  onFiles,
}: {
  id: string
  /** The input's accessible name. */
  label: string
  /** The visible call to action ("Drop your CV here, or choose a file"); defaults to `label`. */
  prompt?: string
  /** Under the label: the accepted formats, a size limit. */
  hint?: string
  accept: string
  disabled?: boolean
  /** Several files per pick or drop (the caller keeps the list and shows it). */
  multiple?: boolean
  onFiles: (files: File[]) => void
}) {
  const [name, setName] = useState('')
  const [over, setOver] = useState(false)
  const take = (list: FileList | null) => {
    const files = [...(list ?? [])].slice(0, multiple ? undefined : 1)
    if (files.length === 0 || disabled) return
    if (!multiple) setName(files[0].name)
    onFiles(files)
  }
  return (
    <label
      htmlFor={id}
      onDragOver={(e) => {
        e.preventDefault() // also while disabled: a drop must never open the file in the tab
        if (!disabled) setOver(true)
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault()
        setOver(false)
        take(e.dataTransfer.files)
      }}
      className={cn(
        'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition-colors hover:border-primary/50 hover:bg-accent/40 has-focus-visible:ring-3 has-focus-visible:ring-ring/50',
        over && 'border-primary bg-accent/60',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span className="grid size-10 place-items-center rounded-xl bg-accent text-primary">
        {name ? (
          <FileCheck2 className="size-5" aria-hidden />
        ) : (
          <Upload className="size-5" aria-hidden />
        )}
      </span>
      <span className="text-sm font-medium">{name || prompt || label}</span>
      {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      <input
        id={id}
        type="file"
        accept={accept}
        multiple={multiple}
        aria-label={label}
        disabled={disabled}
        className="sr-only"
        onChange={(e) => {
          take(e.target.files)
          e.target.value = '' // picking the same file again still fires onChange
        }}
      />
    </label>
  )
}
