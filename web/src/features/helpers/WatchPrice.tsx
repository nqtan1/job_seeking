import { useState } from 'react'
import { ErrorMessage } from '@/components/ErrorMessage'
import { Spinner } from '@/components/Spinner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NativeSelect } from '@/components/ui/native-select'
import { useTelegramLinked } from '@/features/inbox/api'
import { useI18n, type useT } from '@/i18n'
import { useScheduledFlow } from './api'
import { type Graph, newId } from './graph'
import { detectZone } from './lib'
import { TimeFields } from './Schedules'

const NAME_MAX = 60
type Country = 'FR' | 'VN'

/** An ordinary flow the person can open and change: Start → product search → "found any?" → Result
 *  (and Telegram). The highest price goes into the search, so the question is only whether an offer
 *  is left; with none the run ends without a Result and says nothing (ADR 0085). */
function watchGraph(t: ReturnType<typeof useT>, telegram: boolean): Graph {
  const [start, search, found, end, send] = Array.from({ length: 5 }, newId)
  const at = (x: number, y = 0) => ({ x, y })
  const field = (name: string, label: string) => ({ name, label, required: true })
  const link = (
    from: string,
    to: string,
    map: Record<string, string>,
    port: 'out' | 'true' = 'out',
  ) => ({
    id: newId(),
    from: { node: from, port },
    to,
    map: Object.entries(map).map(([input, value]) => ({ input, value })),
  })
  const tool = (id: string, name: string, position: { x: number; y: number }) => ({
    type: 'tool' as const,
    id,
    position,
    tool: name,
    fixed: {},
    settings: {},
  })
  return {
    schema_version: 1,
    scope: [],
    nodes: [
      {
        type: 'input',
        id: start,
        position: at(0),
        fields: [
          field('product', t('helpers.pages.tpl.shop.product')),
          field('max_price', t('helpers.pages.tpl.shop.max_price')),
          field('country', t('helpers.pages.tpl.shop.country')),
        ],
      },
      tool(search, 'product_search', at(340)),
      { type: 'condition', id: found, position: at(680), op: 'gt', value: '0' },
      {
        type: 'output',
        id: end,
        position: at(1020),
        fields: [field('offers', t('helpers.pages.tpl.shop.offers'))],
      },
      ...(telegram ? [tool(send, 'telegram_send', at(1020, 220))] : []),
    ],
    edges: [
      link(start, search, {
        query: '{{product}}',
        max_price: '{{max_price}}',
        country: '{{country}}',
      }),
      link(search, found, { value: '{{count}}' }),
      link(found, end, {}, 'true'),
      link(search, end, { offers: '{{text}}' }),
      ...(telegram
        ? [link(found, send, {}, 'true'), link(search, send, { text: '{{text}}' })]
        : []),
    ],
  }
}

/** "Tell me when it costs less than": what, how much, where and at what time. */
export function WatchPrice({ onMade }: { onMade: (flowId: string) => void }) {
  const { t } = useI18n()
  const [product, setProduct] = useState('')
  const [price, setPrice] = useState('')
  const [country, setCountry] = useState<Country>(() =>
    /Ho_Chi_Minh|Saigon/.test(detectZone()) ? 'VN' : 'FR',
  )
  const [time, setTime] = useState('08:00')
  const linked = useTelegramLinked(true).data === true
  const make = useScheduledFlow()
  const name = product.trim()
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault()
        if (!name) return
        make.mutate(
          {
            name: name.slice(0, NAME_MAX),
            graph: watchGraph(t, linked),
            inputs: { product: name, max_price: price.trim(), country },
            when: { cadence: 'daily', at_time: time, weekday: null },
          },
          { onSuccess: onMade },
        )
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="watch-product">{t('helpers.pages.tpl.shop.product')}</Label>
        <Input
          id="watch-product"
          required
          maxLength={200}
          value={product}
          placeholder={t('helpers.pages.tpl.shop.product_eg')}
          onChange={(e) => setProduct(e.target.value)}
        />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="watch-price">
            {t('helpers.pages.tpl.shop.max_price')} ({country === 'VN' ? '₫' : '€'})
          </Label>
          <Input
            id="watch-price"
            required
            inputMode="decimal"
            maxLength={20}
            pattern="[0-9][0-9 .,]*"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="watch-country">{t('helpers.pages.tpl.shop.country')}</Label>
          <NativeSelect
            id="watch-country"
            className="w-full"
            value={country}
            onChange={(e) => setCountry(e.target.value as Country)}
          >
            <option value="FR">{t('helpers.pages.tpl.shop.fr')}</option>
            <option value="VN">{t('helpers.pages.tpl.shop.vn')}</option>
          </NativeSelect>
        </div>
      </div>
      <TimeFields
        weekly={false}
        time={time}
        setTime={setTime}
        weekday={0}
        setWeekday={() => undefined}
      />
      <p className="t-note">
        {t(linked ? 'helpers.pages.tpl.shop.note_telegram' : 'helpers.pages.tpl.shop.note')}
      </p>
      <ErrorMessage error={make.error} />
      <Button type="submit" disabled={make.isPending || !name || !price.trim()}>
        {make.isPending && <Spinner />}
        {t('helpers.pages.tpl.shop.watch_go')}
      </Button>
    </form>
  )
}
