import { useMutation } from '@tanstack/react-query'
import { api } from '@/lib/api/client'
import { unwrap } from '@/lib/api/unwrap'

/** The ask box: a question becomes a new work (titled with it) whose first message starts the
 *  agent session, in one request; the caller opens the work to watch it. */
export const useStartWork = () =>
  useMutation({
    mutationFn: async (question: string) =>
      unwrap(
        await api.POST('/api/v1/works', {
          body: { title: question.slice(0, 200), message: question },
        }),
      ),
  })
