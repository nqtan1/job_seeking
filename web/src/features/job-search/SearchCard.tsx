import { ChevronRight, Search } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Controller, useForm, type UseFormSetValue } from 'react-hook-form'
import { ContractPicker } from '@/components/ContractPicker'
import { ErrorMessage } from '@/components/ErrorMessage'
import { PlacePicker } from '@/components/PlacePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT } from '@/i18n'
import { PANEL, SUMMARY } from '@/lib/ui'
import { cn } from 'cn'
import { useParseQuery, type SearchParams } from './api'

function SentenceFill({ setValue }: { setValue: UseFormSetValue<SearchParams> }) {
  const parse = useParseQuery()
  const [sentence, setSentence] = useState('')
  const t = useT()
  return (
    <div className="space-y-1">
      <Label htmlFor="sentence">{t('jobs.describe_label')}</Label>
      <div className="flex gap-2">
        <Input
          id="sentence"
          value={sentence}
          maxLength={300}
          placeholder={t('jobs.describe_placeholder')}
          onChange={(e) => setSentence(e.target.value)}
        />
        <Button
          type="button"
          variant="outline"
          disabled={parse.isPending || sentence.trim().length < 3}
          onClick={() =>
            parse.mutate(sentence.trim(), {
              onSuccess: (f) => {
                setValue('query', f.query ?? '')
                setValue('department', f.department ?? undefined)
                setValue('contract_type', f.contract_type ?? undefined)
              },
            })
          }
        >
          {parse.isPending ? t('jobs.reading') : t('jobs.fill_filters')}
        </Button>
      </div>
      {parse.isError && <ErrorMessage error={parse.error} />}
      {parse.data && (
        <p className="text-xs text-muted-foreground">
          {t('jobs.check_filters')}
          {parse.data.remote && t('jobs.remote_note')}
          {parse.data.notes.length > 0 &&
            t('jobs.not_filterable', { notes: parse.data.notes.join('; ') })}
        </p>
      )}
    </div>
  )
}

/** A collapsed part of the search panel; open, it takes the whole row. */
function Disclosure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="group min-w-0 open:basis-full">
      <summary className={cn(SUMMARY, 'w-fit text-sm text-muted-foreground hover:text-foreground')}>
        <ChevronRight className="size-4 transition-transform group-open:rotate-90" aria-hidden />
        {label}
      </summary>
      <div className="mt-3 space-y-3">{children}</div>
    </details>
  )
}

/** The search panel: what and where, then Search; a sentence and contract types are one click
 *  further, and so is whatever the page adds (`children`, e.g. "Add an offer yourself").
 *  Nothing is searched until the user submits. */
export function SearchCard({
  onSearch,
  busy,
  values,
  children,
}: {
  onSearch: (p: SearchParams) => void
  busy: boolean
  /** The search to start from (a saved view remounts the card with its own). */
  values?: SearchParams
  children?: ReactNode
}) {
  const t = useT()
  const { register, handleSubmit, control, setValue } = useForm<SearchParams>({
    defaultValues: values,
  })
  return (
    <div className={cn(PANEL, 'flex flex-wrap items-center gap-x-4 gap-y-2 p-3')}>
      <form
        role="search"
        aria-label={t('jobs.search_title')}
        className="flex min-w-0 flex-[1_1_28rem] flex-wrap items-center gap-2"
        onSubmit={handleSubmit(onSearch)}
      >
        <div className="min-w-0 flex-[2_1_14rem]">
          <Label htmlFor="q" className="sr-only">
            {t('jobs.keywords')}
          </Label>
          <div className="relative">
            <Search
              className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="q"
              className="h-9.5 pl-8"
              placeholder={t('jobs.keywords')}
              {...register('query')}
            />
          </div>
        </div>
        <div className="min-w-0 flex-[1_1_11rem]">
          <Label className="sr-only">{t('jobs.where')}</Label>
          <Controller
            control={control}
            name="department"
            render={({ field }) => (
              <PlacePicker value={field.value} onChange={(v) => field.onChange(v ?? undefined)} />
            )}
          />
        </div>
        <Button type="submit" className="h-9.5 w-full px-4 sm:w-auto" disabled={busy}>
          {busy ? t('jobs.searching') : t('jobs.search')}
        </Button>
      </form>
      {/* Outside the form element (no nested forms); react-hook-form still reads these fields. */}
      <Disclosure label={t('jobs.more_options')}>
        <SentenceFill setValue={setValue} />
        <div className="space-y-1">
          <Label>{t('jobs.contract_types')}</Label>
          <Controller
            control={control}
            name="contract_type"
            render={({ field }) => (
              <ContractPicker
                value={field.value}
                onChange={(v) => field.onChange(v ?? undefined)}
              />
            )}
          />
        </div>
      </Disclosure>
      {children}
    </div>
  )
}
