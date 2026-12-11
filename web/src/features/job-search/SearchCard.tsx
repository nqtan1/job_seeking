import { Search } from 'lucide-react'
import { useState } from 'react'
import { Controller, useForm, type UseFormSetValue } from 'react-hook-form'
import { ContractPicker } from '@/components/ContractPicker'
import { ErrorMessage } from '@/components/ErrorMessage'
import { PlacePicker } from '@/components/PlacePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT } from '@/i18n'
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

/** The search card: what and where, then Search; a sentence and contract types are one click
 *  further. Nothing is searched until the user submits. */
export function SearchCard({
  onSearch,
  busy,
  values,
}: {
  onSearch: (p: SearchParams) => void
  busy: boolean
  /** The search to start from (a saved view remounts the card with its own). */
  values?: SearchParams
}) {
  const t = useT()
  const { register, handleSubmit, control, setValue } = useForm<SearchParams>({
    defaultValues: values,
  })
  return (
    <form
      role="search"
      aria-label={t('jobs.search_title')}
      className="space-y-3 rounded-xl border bg-card p-3"
      onSubmit={handleSubmit(onSearch)}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-[2_1_16rem] space-y-1">
          <Label htmlFor="q">{t('jobs.keywords')}</Label>
          <div className="relative">
            <Search
              className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input id="q" className="pl-8" {...register('query')} />
          </div>
        </div>
        <div className="min-w-0 flex-[1_1_12rem] space-y-1">
          <Label>{t('jobs.where')}</Label>
          <Controller
            control={control}
            name="department"
            render={({ field }) => (
              <PlacePicker value={field.value} onChange={(v) => field.onChange(v ?? undefined)} />
            )}
          />
        </div>
        <Button type="submit" className="mt-6 w-full sm:w-auto" disabled={busy}>
          {busy ? t('jobs.searching') : t('jobs.search')}
        </Button>
      </div>
      <details>
        <summary className="cursor-pointer text-sm text-muted-foreground">
          {t('jobs.more_options')}
        </summary>
        <div className="mt-3 space-y-3">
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
        </div>
      </details>
    </form>
  )
}
