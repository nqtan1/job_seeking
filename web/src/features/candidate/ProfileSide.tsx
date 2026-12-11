import { FileCheck2, FileUp, PenLine } from 'lucide-react'
import { useRef } from 'react'
import { Link } from 'react-router'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ProgressBar } from '@/components/ProgressBar'
import { StepProgress } from '@/components/StepProgress'
import { Button, buttonVariants } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Panel } from '@/features/today/Panels'
import { useI18n, useT, type Key } from '@/i18n'
import { relTime } from '@/lib/time'
import type { Profile, useExtractProfile } from './api'

/** Pick a CV file and extract a profile from it; the steps show while the model reads it. */
export function UploadCard({
  hasProfile,
  extract,
  onExtracted,
}: {
  hasProfile: boolean
  extract: ReturnType<typeof useExtractProfile>
  onExtracted: () => void
}) {
  const t = useT()
  const steps = [t('candidate.p.step1'), t('candidate.p.step2'), t('candidate.p.step3')]
  const file = useRef<HTMLInputElement>(null)
  return (
    <Card className="rounded-2xl">
      <CardHeader>
        <CardTitle>{hasProfile ? t('candidate.p.replace') : t('candidate.p.start')}</CardTitle>
        <CardDescription>{t('candidate.p.upload_hint')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Label htmlFor="cv">{t('candidate.p.cv_file')}</Label>
        <Input
          id="cv"
          type="file"
          accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
          ref={file}
          disabled={extract.isPending}
        />
        {extract.isError && <ErrorMessage error={extract.error} />}
        {extract.isPending && <StepProgress steps={steps} />}
        <Button
          loading={extract.isPending}
          onClick={() => {
            const f = file.current?.files?.[0]
            if (f) extract.mutate(f, { onSuccess: onExtracted })
          }}
        >
          {!extract.isPending && <FileUp />}
          {extract.isPending ? t('candidate.p.extracting') : t('candidate.p.extract')}
        </Button>
      </CardContent>
    </Card>
  )
}

/** Where the profile comes from (an uploaded CV or typed in) and the way to replace it. */
export function CvCard(props: { profile: Profile; replacing: boolean; onReplace: () => void }) {
  const { t, locale } = useI18n()
  const fromFile = !!props.profile.document_id
  const Icon = fromFile ? FileCheck2 : PenLine
  return (
    <Panel title={t('candidate.p.cv_card')}>
      <div className="flex items-center gap-3 px-2">
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 text-sm">
          <p className="font-medium">
            {fromFile ? t('candidate.p.from_file') : t('candidate.p.by_hand')}
          </p>
          <p className="text-muted-foreground">
            {t('candidate.p.updated', { when: relTime(props.profile.updated_at, locale) })}
          </p>
        </div>
      </div>
      <div className="px-2 pt-1">
        <Button variant="outline" aria-expanded={props.replacing} onClick={props.onReplace}>
          <FileUp />
          {t('candidate.p.update_cv')}
        </Button>
      </div>
    </Panel>
  )
}

/** How much of the profile is filled in, and what is missing (each one helps matching). */
export function Completeness({ profile, onEdit }: { profile: Profile; onEdit: () => void }) {
  const t = useT()
  const d = profile.data
  const parts: [Key, boolean][] = [
    ['candidate.l.name', !!d.personal_info.name],
    ['candidate.p.contact', !!(d.personal_info.email || d.personal_info.phone)],
    ['candidate.h.about', !!d.summary],
    ['candidate.h.skills', d.skills.length > 0],
    ['candidate.h.experience', d.experiences.length > 0],
    ['candidate.h.education', d.formations.length > 0],
  ]
  const missing = parts.filter(([, ok]) => !ok).map(([k]) => t(k))
  const pct = (100 * (parts.length - missing.length)) / parts.length
  return (
    <Panel title={t('candidate.p.completeness')}>
      <div className="space-y-2 px-2">
        <p className="text-2xl font-semibold tabular-nums">{Math.round(pct)}%</p>
        <ProgressBar label={t('candidate.p.completeness')} value={pct} />
        {missing.length > 0 && (
          <>
            <p className="text-sm text-muted-foreground">
              {t('candidate.p.missing', { list: missing.join(', ') })}
            </p>
            <Button size="sm" variant="outline" onClick={onEdit}>
              {t('candidate.p.complete_it')}
            </Button>
          </>
        )}
      </div>
    </Panel>
  )
}

export function CvReviewPromo() {
  const t = useT()
  return (
    <Panel title={t('cvr.promo.title')}>
      <div className="space-y-3 px-2">
        <p className="text-sm text-muted-foreground">{t('cvr.promo.desc')}</p>
        <Link to="/cv-review" className={buttonVariants({ size: 'sm' })}>
          {t('cvr.promo.cta')}
        </Link>
      </div>
    </Panel>
  )
}
