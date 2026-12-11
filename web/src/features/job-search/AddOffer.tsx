import { X } from 'lucide-react'
import { useState } from 'react'
import { useForm } from 'react-hook-form'
import { ErrorMessage } from '@/components/ErrorMessage'
import { StepProgress } from '@/components/StepProgress'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { useT } from '@/i18n'
import { MAX_FILES, type useAddJob, useAddJobFiles } from './api'

type Added = (id: string) => void

const useSteps = () => {
  const t = useT()
  return [t('jobs.step_read'), t('jobs.step_extract')]
}

function ManualEntry({ add, onAdded }: { add: ReturnType<typeof useAddJob>; onAdded: Added }) {
  const t = useT()
  const { register, handleSubmit, reset, formState } = useForm<{ text: string }>()
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('jobs.paste_title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form
          className="space-y-3"
          onSubmit={handleSubmit(({ text }) =>
            add.mutate(
              { text },
              {
                onSuccess: (r) => {
                  reset()
                  onAdded(r.job.id)
                },
              },
            ),
          )}
        >
          <Label htmlFor="jd-text">{t('jobs.paste_label')}</Label>
          <Textarea id="jd-text" rows={6} {...register('text', { required: true })} />
          {formState.errors.text && (
            <p role="alert" className="text-sm text-destructive">
              {t('jobs.paste_required')}
            </p>
          )}
          <Button type="submit" loading={add.isPending}>
            {add.isPending ? t('jobs.analysing') : t('jobs.add_job')}
          </Button>
        </form>
      </CardContent>
    </Card>
  )
}

const ACCEPT =
  '.pdf,.docx,.txt,.png,.jpg,.jpeg,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,image/png,image/jpeg'
// Keep in step with ACCEPT and the backend allowlist (documents/service.py). Dropped files
// bypass the dialog's `accept`, so they are checked here; a screenshot may have no extension.
const ALLOWED_NAME = /\.(pdf|docx|txt|png|jpe?g)$/i
const ALLOWED_TYPE = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
  'image/png',
  'image/jpeg',
])
const isAllowed = (f: File) => ALLOWED_NAME.test(f.name) || ALLOWED_TYPE.has(f.type)
const fileKey = (f: File) => `${f.name}|${f.size}|${f.lastModified}`

function useFileBatch(add: ReturnType<typeof useAddJobFiles>) {
  const [files, setFiles] = useState<File[]>([])
  const [skipped, setSkipped] = useState<string[]>([])

  // Every pick (dialog or drop) ADDS to the batch: the user builds it up in as many picks as
  // they like; a file already in the batch is not added twice.
  const addFiles = (picked: File[]) => {
    const ok = picked.filter(isAllowed)
    setSkipped(picked.filter((f) => !isAllowed(f)).map((f) => f.name))
    setFiles((cur) => {
      const seen = new Set(cur.map(fileKey))
      return [...cur, ...ok.filter((f) => !seen.has(fileKey(f)))]
    })
    add.reset()
  }
  const clear = () => {
    setFiles([])
    setSkipped([])
  }
  return { files, setFiles, skipped, addFiles, clear }
}

function FileEntry({ onAdded }: { onAdded: Added }) {
  const t = useT()
  const steps = useSteps()
  const add = useAddJobFiles()
  const { files, setFiles, skipped, addFiles, clear } = useFileBatch(add)
  const [dragging, setDragging] = useState(false)
  const tooMany = files.length > MAX_FILES

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('jobs.upload_title')}</CardTitle>
        <CardDescription>{t('jobs.upload_desc', { max: MAX_FILES })}</CardDescription>
      </CardHeader>
      <CardContent
        className={`space-y-3 transition-colors ${dragging ? 'bg-accent/40' : ''}`}
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={(e) => {
          // Moving over a child fires dragleave too: only a real exit ends the highlight.
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
        }}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          addFiles([...e.dataTransfer.files])
        }}
      >
        <Label htmlFor="jd-file">{t('jobs.upload_label')}</Label>
        <Input
          id="jd-file"
          type="file"
          multiple
          accept={ACCEPT}
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])])
            e.target.value = '' // so choosing the same file again still fires onChange
          }}
        />
        <p className="text-xs text-muted-foreground">{t('jobs.upload_hint')}</p>
        <FileBatchList
          files={files}
          disabled={add.isPending}
          onRemove={(f) => setFiles((cur) => cur.filter((x) => x !== f))}
        />
        {skipped.length > 0 && (
          <p role="alert" className="text-sm text-destructive">
            {t('jobs.skipped', { names: skipped.join(', ') })}
          </p>
        )}
        {tooMany && (
          <p role="alert" className="text-sm text-destructive">
            {t('jobs.too_many', { max: MAX_FILES, extra: files.length - MAX_FILES })}
          </p>
        )}
        {add.isPending && <StepProgress steps={steps} />}
        {add.isError && <ErrorMessage error={add.error} />}
        <div className="flex items-center gap-2">
          <Button
            loading={add.isPending}
            disabled={files.length === 0 || tooMany}
            onClick={() =>
              add.mutate(files, {
                onSuccess: (r) => {
                  clear()
                  if (r.jobs[0]) onAdded(r.jobs[0].id)
                },
              })
            }
          >
            {add.isPending ? t('jobs.analysing') : t('jobs.upload_add')}
          </Button>
          {files.length > 0 && !add.isPending && (
            <Button variant="ghost" onClick={clear}>
              {t('jobs.clear')}
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

function FileBatchList({
  files,
  disabled,
  onRemove,
}: {
  files: File[]
  disabled: boolean
  onRemove: (f: File) => void
}) {
  const t = useT()
  if (files.length === 0) return null
  return (
    <ul className="space-y-1 text-sm">
      {files.map((f) => (
        <li key={fileKey(f)} className="flex items-center justify-between gap-2">
          <span className="truncate">{f.name}</span>
          <Button
            size="icon-xs"
            variant="ghost"
            aria-label={t('jobs.remove_aria', { name: f.name })}
            disabled={disabled}
            onClick={() => onRemove(f)}
          >
            <X />
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** Add an offer that is not in the search: paste its text or upload its files. */
export function AddOffer({ add, onAdded }: { add: ReturnType<typeof useAddJob>; onAdded: Added }) {
  const t = useT()
  const steps = useSteps()
  return (
    <details className="group rounded-xl border bg-card">
      <summary className="cursor-pointer rounded-xl px-4 py-3 text-sm font-medium focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none">
        {t('jobs.add_own')}
      </summary>
      <div className="space-y-4 border-t p-4">
        {add.isError && <ErrorMessage error={add.error} />}
        {add.isPending && <StepProgress steps={steps} />}
        <div className="grid gap-4 lg:grid-cols-2">
          <FileEntry onAdded={onAdded} />
          <ManualEntry add={add} onAdded={onAdded} />
        </div>
      </div>
    </details>
  )
}
