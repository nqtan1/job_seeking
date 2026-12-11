import { FileUp, Pencil } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { EmptyState } from '@/components/EmptyState'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Page } from '@/components/Page'
import { ListSkeleton } from '@/components/Skeleton'
import { Button } from '@/components/ui/button'
import { useMe } from '@/features/settings/api'
import { SignatureCard } from '@/features/signature/SignatureCard'
import { useT } from '@/i18n'
import { useExtractProfile, useProfile, type Profile } from './api'
import { ProfileForm } from './ProfileForm'
import { Completeness, CvCard, CvReviewPromo, UploadCard } from './ProfileSide'
import { ProfileView } from './ProfileView'

/** The profile (ADR 0048 style): its sections as cards; on the side the CV it came from,
 *  how complete it is and the CV review. Editing is a separate mode. */
export function ProfilePage() {
  const t = useT()
  const profile = useProfile()
  const extract = useExtractProfile()
  const cvReview = useMe().data?.cv_review_enabled
  const [editing, setEditing] = useState(false)
  const [replacing, setReplacing] = useState(false)
  const edit = () => {
    setReplacing(false)
    setEditing(true)
  }

  if (profile.isPending)
    return (
      <Page title={t('candidate.p.title')}>
        <ListSkeleton rows={4} />
      </Page>
    )
  if (profile.isError)
    return (
      <Page title={t('candidate.p.title')}>
        <div className="space-y-2">
          <ErrorMessage error={profile.error} />
          <Button variant="outline" onClick={() => profile.refetch()}>
            {t('candidate.p.retry')}
          </Button>
        </div>
      </Page>
    )

  // A fresh extraction is reviewed in the form before it is trusted.
  const upload = <UploadCard hasProfile={!!profile.data} extract={extract} onExtracted={edit} />
  const data = profile.data
  const viewing = data && !editing

  return (
    <Page
      title={t('candidate.p.title')}
      description={
        data
          ? editing
            ? t('candidate.p.desc_edit')
            : t('candidate.p.desc_view')
          : t('candidate.p.desc_new')
      }
      actions={
        viewing && (
          <Button onClick={edit}>
            <Pencil />
            {t('candidate.p.edit')}
          </Button>
        )
      }
    >
      {!data ? (
        <div className="mx-auto max-w-xl space-y-6 pt-6">
          <EmptyState
            icon={FileUp}
            title={t('candidate.p.empty_title')}
            description={t('candidate.p.empty_desc')}
          />
          {upload}
        </div>
      ) : editing ? (
        <div className="mx-auto max-w-3xl">
          <ProfileForm
            key={data.document_id ?? data.id}
            profile={data}
            onSaved={() => setEditing(false)}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <ProfileShown
          profile={data}
          upload={replacing && upload}
          cvReview={cvReview}
          replacing={replacing}
          onReplace={() => setReplacing((r) => !r)}
          onEdit={edit}
        />
      )}
    </Page>
  )
}

/** Sections | the side cards, side by side when wide, stacked (side first) on a phone. */
function ProfileShown(props: {
  profile: Profile
  upload: ReactNode
  cvReview: boolean | undefined
  replacing: boolean
  onReplace: () => void
  onEdit: () => void
}) {
  const { profile } = props
  return (
    <div className="flex flex-wrap items-start gap-6">
      <aside className="flex min-w-0 flex-[1_1_18rem] flex-col gap-4 lg:order-last lg:sticky lg:top-20">
        <CvCard profile={profile} replacing={props.replacing} onReplace={props.onReplace} />
        {props.upload}
        <Completeness profile={profile} onEdit={props.onEdit} />
        {props.cvReview && <CvReviewPromo />}
      </aside>
      <div className="flex min-w-0 flex-[999_1_34rem] flex-col gap-4">
        <ProfileView profile={profile} />
        <SignatureCard name={profile.data.personal_info.name} />
      </div>
    </div>
  )
}
