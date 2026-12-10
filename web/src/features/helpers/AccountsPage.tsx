import '@/features/helpers/lib'
import { useT } from '@/i18n'
import { Page } from '@/components/Page'
import { ConnectionsTab } from './Connections'
import { ContactsTab } from './Recipients'

/** Studio › Accounts: where flows may send (Telegram, email contacts). */
export function AccountsPage() {
  const t = useT()
  return (
    <Page title={t('nav.accounts')} description={t('helpers.sub.accounts')}>
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <ConnectionsTab />
        <ContactsTab />
      </div>
    </Page>
  )
}
