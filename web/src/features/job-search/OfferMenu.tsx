import { useNavigate } from 'react-router'
import { ContextMenu } from '@/components/ContextMenu'
import { type ContextMenuApi, copyText, only, safeUrl } from '@/components/contextMenu'
import { useApply, usePipeline } from '@/features/pipeline/api'
import { useT } from '@/i18n'
import { toast } from '@/lib/toast'
import { useApplyUrl, useDeleteJob } from './api'
import type { Offer } from './offers'

/** The right-click menu of an offer: the same actions as the detail, through the same hooks. */
export function OfferMenu({
  menu,
  onOpen,
}: {
  menu: ContextMenuApi<Offer>
  onOpen: (key: string) => void
}) {
  const t = useT()
  const navigate = useNavigate()
  const pipeline = usePipeline()
  const apply = useApply()
  const del = useDeleteJob()
  const o = menu.state?.target
  const job = o?.job
  const applyUrl = useApplyUrl(job?.id)
  if (!o) return <ContextMenu menu={menu} items={[]} />
  const url = safeUrl(applyUrl ?? o.hit?.url)
  const letter = job && pipeline.letters(job.id)[0]
  const app = job && pipeline.application(job.id)
  const items = only([
    { id: 'open', label: t('menu.open'), onSelect: () => onOpen(o.key) },
    job && {
      id: 'letter',
      label: letter ? t('jobs.act_open_letter') : t('jobs.act_letter'),
      onSelect: () => navigate(letter ? `/letters/${letter.id}` : `/letters?job=${job.id}`),
    },
    job &&
      !app && {
        id: 'track',
        label: t('jobs.act_track'),
        onSelect: () =>
          apply.mutate(
            {
              jobId: job.id,
              status: 'to_apply',
              pdfDocumentId: letter?.pdf_document_id,
              source: job.source === 'france_travail' ? 'france_travail' : 'other',
            },
            { onSuccess: () => toast(t('pipeline.added_toast')) },
          ),
      },
    job &&
      !o.fit && {
        id: 'fit',
        label: t('jobs.check_my_fit'),
        onSelect: () => navigate(`/jobs/${job.id}/fit`),
      },
    job && {
      id: 'chat',
      label: t('jobs.act_ask'),
      onSelect: () => navigate(`/chat?job=${job.id}`),
    },
    url && {
      id: 'original',
      label: t('menu.original'),
      separator: true,
      onSelect: () => window.open(url, '_blank', 'noopener,noreferrer'),
    },
    url && {
      id: 'link',
      label: t('menu.copy_link'),
      onSelect: () => copyText(url, () => toast(t('menu.copied'))),
    },
    {
      id: 'title',
      label: t('menu.copy_title'),
      onSelect: () => copyText(o.title, () => toast(t('menu.copied'))),
    },
    job && {
      id: 'delete',
      label: t('jobs.delete'),
      confirmLabel: t('jobs.delete_confirm'),
      destructive: true,
      separator: true,
      onSelect: () => del.mutate(job.id),
    },
  ])
  return <ContextMenu menu={menu} items={items} />
}
