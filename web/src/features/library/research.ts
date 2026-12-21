import { useNavigate } from 'react-router'
import { useCreateWork } from '@/features/work/api'
import { useLibraryText } from './messages'

export type Paper = { id: string; title: string }

/** Start a research work on some papers and open it; the question (or a default one) starts the session. */
export function useStartResearch() {
  const t = useLibraryText()
  const create = useCreateWork()
  const navigate = useNavigate()
  const start = (papers: Paper[], question: string) =>
    create.mutate(
      {
        title: papers[0]?.title || t('library.research_title'),
        scope: papers.map((p) => p.id),
        message: question.trim() || t('library.research_default'),
      },
      { onSuccess: (w) => navigate(`/work/${w.id}`) },
    )
  return { start, pending: create.isPending, error: create.error }
}
