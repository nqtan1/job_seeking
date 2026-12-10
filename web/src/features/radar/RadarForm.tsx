import { Controller, useForm } from 'react-hook-form'
import { ContractPicker } from '@/components/ContractPicker'
import { ErrorMessage } from '@/components/ErrorMessage'
import { PlacePicker } from '@/components/PlacePicker'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT } from '@/i18n'
import { useCreateSearch, useUpdateSearch, type Search, type SearchIn } from './api'

/** A new radar, or `search` with its fields filled in (saving changes only that radar). */
export function RadarForm({ search, onDone }: { search?: Search; onDone: () => void }) {
  const t = useT()
  const create = useCreateSearch()
  const update = useUpdateSearch()
  const save = search ? update : create
  const id = (f: string) => (search ? `e-${f}-${search.id}` : `r-${f}`)
  const { register, handleSubmit, control } = useForm<SearchIn>({
    defaultValues: search
      ? {
          name: search.name,
          query: search.query ?? '',
          department: search.department ?? '',
          contract_type: search.contract_type,
          min_score: search.min_score,
          daily_limit: search.daily_limit,
        }
      : { min_score: 70, daily_limit: 5, enabled: true, contract_type: null },
  })
  const submit = handleSubmit((v) => {
    const changes = {
      name: v.name,
      query: v.query || null,
      department: v.department || null,
      contract_type: v.contract_type || null,
      min_score: Number(v.min_score),
      daily_limit: Number(v.daily_limit),
    }
    if (search) update.mutate({ id: search.id, changes }, { onSuccess: onDone })
    else create.mutate({ ...changes, enabled: true }, { onSuccess: onDone })
  })
  return (
    <form className="grid gap-3 sm:grid-cols-4" onSubmit={submit}>
      <div className="space-y-1">
        <Label htmlFor={id('name')}>{t('radar.f.name')}</Label>
        <Input
          id={id('name')}
          placeholder={t('radar.f.name_ph')}
          {...register('name', { required: true })}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id('query')}>{t('radar.f.keywords')}</Label>
        <Input id={id('query')} {...register('query')} />
        <p className="text-xs text-muted-foreground">{t('radar.f.keywords_hint')}</p>
      </div>
      <div className="space-y-1 sm:col-span-2">
        <Label>{t('radar.f.where')}</Label>
        <Controller
          control={control}
          name="department"
          render={({ field }) => <PlacePicker value={field.value} onChange={field.onChange} />}
        />
      </div>
      <div className="space-y-1 sm:col-span-4">
        <Label>{t('radar.f.contracts')}</Label>
        <Controller
          control={control}
          name="contract_type"
          render={({ field }) => <ContractPicker value={field.value} onChange={field.onChange} />}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id('score')}>{t('radar.f.min_fit')}</Label>
        <Input id={id('score')} type="number" min={0} max={100} {...register('min_score')} />
      </div>
      <div className="space-y-1">
        <Label htmlFor={id('limit')}>{t('radar.f.daily_limit')}</Label>
        <Input id={id('limit')} type="number" min={1} max={10} {...register('daily_limit')} />
      </div>
      {save.isError && (
        <div className="sm:col-span-4">
          <ErrorMessage error={save.error} />
        </div>
      )}
      <div className="flex gap-2 sm:col-span-4">
        <Button type="submit" disabled={save.isPending}>
          {search ? t('radar.f.save') : save.isPending ? t('radar.f.adding') : t('radar.f.add')}
        </Button>
        <Button type="button" variant="outline" onClick={onDone}>
          {t('radar.f.cancel')}
        </Button>
      </div>
    </form>
  )
}
