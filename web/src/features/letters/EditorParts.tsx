import { FileText } from 'lucide-react'
import { EmptyState } from '@/components/EmptyState'
import { Button } from '@/components/ui/button'
import { useT } from '@/i18n'
import { describeError } from '@/lib/problem'
import type { usePdfPreview, useRender, useSpellcheck } from './api'

/** The spell-check toolbar above the paragraphs. */
export function CheckToolbar({
  spell,
  checkingAll,
  checkable,
  checkedCount,
  issueCount,
  unsaved,
  saving,
  onCheckAll,
  onApplyAll,
  onSaveAll,
}: {
  spell: ReturnType<typeof useSpellcheck>
  checkingAll: boolean
  checkable: number
  checkedCount: number
  issueCount: number
  unsaved: number
  saving: boolean
  onCheckAll: () => void
  onApplyAll: () => void
  onSaveAll: () => void
}) {
  const t = useT()
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button
        size="sm"
        variant="outline"
        loading={checkingAll}
        disabled={spell.isPending || checkable === 0}
        onClick={onCheckAll}
      >
        {checkingAll ? t('letters.page.checking_all') : t('letters.page.check_all')}
      </Button>
      {issueCount > 1 && (
        <Button size="sm" variant="outline" onClick={onApplyAll}>
          {t('letters.page.apply_all', { n: issueCount })}
        </Button>
      )}
      {unsaved > 1 && (
        <Button size="sm" loading={saving} onClick={onSaveAll}>
          {saving ? t('letters.page.saving') : t('letters.page.save_n', { n: unsaved })}
        </Button>
      )}
      <span role="status" aria-live="polite" className="text-sm text-muted-foreground">
        {checkedCount === 0
          ? ''
          : checkedCount < checkable
            ? issueCount === 0
              ? t('letters.page.progress_none', {
                  done: checkedCount,
                  total: checkable,
                })
              : t('letters.page.progress', {
                  done: checkedCount,
                  total: checkable,
                  count: issueCount,
                })
            : issueCount === 0
              ? t('letters.spell.none')
              : t('letters.page.below', { count: issueCount })}
      </span>
    </div>
  )
}

export function PreviewPane({
  pdf,
  render,
  renderFailed,
}: {
  pdf: ReturnType<typeof usePdfPreview>
  render: ReturnType<typeof useRender>
  renderFailed: boolean
}) {
  const t = useT()
  return (
    <>
      {pdf.failed && (
        <p role="alert" className="text-sm text-destructive">
          {t('letters.page.pdf_failed')}
        </p>
      )}
      {renderFailed && (
        <p role="alert" className="text-sm text-destructive">
          {render.isError ? describeError(render.error) : t('letters.page.render_failed')}
        </p>
      )}
      {pdf.url ? (
        <iframe
          title={t('letters.page.preview_title')}
          src={pdf.url}
          className="h-[70vh] w-full rounded-xl border bg-white shadow-xs"
        />
      ) : (
        <EmptyState
          icon={FileText}
          title={t('letters.page.no_preview')}
          description={t('letters.page.no_preview_desc')}
        />
      )}
    </>
  )
}
