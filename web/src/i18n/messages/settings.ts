import { APP_NAME } from '@/lib/brand'
export const settings = {
  'settings.title': 'Settings',
  'settings.denied': 'We could not confirm it is you, so nothing was done.',
  'settings.account': 'Account',
  'settings.signed_in_as': 'Signed in as {email}',
  'settings.plan': 'Plan',
  'settings.free': 'Free',
  'settings.plan_hint': 'Paid plans are coming soon.',
  'settings.rem.title': 'Email reminders',
  'settings.memory.title': 'Memory',
  'settings.memory.desc':
    'The assistant and the agents you allow use them. Never shown to anyone else.',
  'settings.memory.empty': 'Nothing yet. Ask the assistant to remember something, or add it below.',
  'settings.memory.add_label': 'Add a fact',
  'settings.memory.add': 'Add',
  'settings.memory.save': 'Save',
  'settings.memory.cancel': 'Cancel',
  'settings.memory.edit_aria': 'Edit “{text}”',
  'settings.memory.delete': 'Delete',
  'settings.rem.desc':
    'One short email in the morning when an application has had no reply for a week, or an interview is 3 days or 1 day away. Nothing else, and never marketing.',
  'settings.rem.send': 'Send me reminders',
  'settings.rem.goal':
    'Monday goal: mention 3 quality applications a week (no streaks, no pressure)',
  'settings.ai.title': 'AI activity',
  'settings.ai.desc':
    'When you use the AI (CV reading, fit, letters, assistant), the text it needs is sent to the AI provider for that request only. Below, the latest calls made for you: what was used, never your text.',
  'settings.ai.none': 'No AI calls yet.',
  'settings.ai.failed': ' (failed)',
  'settings.ai.row': '{when} · {tokens} tokens',
  'settings.export.title': 'Export your data',
  'settings.export.desc':
    'A ZIP with your profile, jobs, letters and applications. The link expires, so download it right away.',
  'settings.export.preparing': 'Preparing your export…',
  'settings.export.request': 'Request export',
  'settings.export.failed': 'The export failed. Please try again.',
  'settings.export.download': 'Download your export (ZIP)',
  'settings.sessions.title': 'Sign out of all devices',
  'settings.sessions.desc':
    'Ends every session of your account, including this one. Other devices are signed out at once.',
  'settings.sessions.button': 'Sign out everywhere',
  'settings.delete.title': 'Delete your account',
  'settings.delete.desc':
    'Permanently deletes your profile, jobs, letters, applications and files, and your sign-in. This cannot be undone.',
  'settings.delete.confirm': 'Type {word} to confirm',
  'settings.delete.deleting': 'Deleting…',
  'settings.delete.button': 'Delete my account',
  'analytics.label': 'Usage statistics',
  'analytics.ask': `Help us improve ${APP_NAME} with anonymous usage statistics?`,
  'analytics.more': 'Learn more',
  'analytics.accept': 'Accept',
  'analytics.decline': 'No thanks',
  'analytics.desc':
    'Anonymous counts of the steps you use (for example “letter made”), never your content. Sent to PostHog in the EU.',
  'analytics.share': 'Share anonymous usage statistics',
} as const
