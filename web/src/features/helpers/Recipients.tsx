import { Mail, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router'
import { ConfirmButton } from '@/components/ConfirmButton'
import { ErrorMessage } from '@/components/ErrorMessage'
import { ListSkeleton } from '@/components/Skeleton'
import { Spinner } from '@/components/Spinner'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { useT } from '@/i18n'
import { Panel } from '@/components/Panel'
import { useAddContact, useContacts, useRemoveContact } from './api'

/** Who the user's automations may email: themselves, plus people who confirmed. */
export function ContactsTab() {
  const t = useT()
  const contacts = useContacts()
  const remove = useRemoveContact()
  return (
    <Panel title={t('helpers.contacts.title')} icon={Mail}>
      <AddContact />
      <ErrorMessage error={remove.error} />
      {contacts.isPending ? (
        <ListSkeleton />
      ) : contacts.error ? (
        <ErrorMessage error={contacts.error} />
      ) : contacts.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('helpers.contacts.empty')}</p>
      ) : (
        <ul className="divide-y">
          {contacts.data.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
              <span className="min-w-0 break-all text-sm font-medium">{c.email}</span>
              <span className="flex items-center gap-2">
                <StatusBadge tone={c.status === 'confirmed' ? 'success' : 'warning'}>
                  {c.status === 'confirmed'
                    ? t('helpers.contacts.confirmed')
                    : t('helpers.contacts.pending')}
                </StatusBadge>
                <ConfirmButton
                  variant="ghost"
                  label={
                    <>
                      <Trash2 aria-hidden /> {t('helpers.remove')}
                    </>
                  }
                  aria-label={t('ui.remove', { name: c.email })}
                  confirmLabel={t('helpers.contacts.remove_confirm')}
                  confirmAriaLabel={`${t('helpers.contacts.remove_confirm')}: ${c.email}`}
                  cancelLabel={t('helpers.cancel')}
                  pending={remove.isPending}
                  onConfirm={(reset) => remove.mutate(c.id, { onSettled: reset })}
                />
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function AddContact() {
  const t = useT()
  const add = useAddContact()
  const [email, setEmail] = useState('')
  const [sent, setSent] = useState('')
  const value = email.trim()
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!value || add.isPending) return
        setSent('')
        add.mutate(value, {
          onSuccess: () => {
            setSent(value)
            setEmail('')
          },
        })
      }}
    >
      <Label htmlFor="contact-email" className="sr-only">
        {t('helpers.contacts.add')}
      </Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="contact-email"
          type="email"
          autoComplete="off"
          className="min-w-0 flex-1 basis-56"
          placeholder={t('helpers.contacts.placeholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Button type="submit" disabled={!value || add.isPending}>
          {add.isPending && <Spinner />}
          {t('helpers.flow.add')}
        </Button>
      </div>
      <ErrorMessage error={add.error} />
      {(add.error as { code?: string } | null)?.code === 'email_not_verified' && (
        <Link to="/settings" className="text-sm text-primary underline">
          {t('app.settings')}
        </Link>
      )}
      {sent && (
        <p role="status" className="text-sm text-muted-foreground">
          {t('helpers.contacts.sent', { email: sent })}
        </p>
      )}
    </form>
  )
}
