import { data, type RouteObject } from 'react-router'
import { ErrorScreen } from '@/components/ErrorScreen'
import { tNow } from '@/i18n'
import { RequireAuth } from './RequireAuth'
import { Shell } from './Shell'

// The signed-in pages, inside the shell.
const shellPages: RouteObject[] = [
  {
    index: true, // Daybook Today with `/me.daybook_ui`, else the old Home
    lazy: () => import('@/features/today/HomeRoute').then((m) => ({ Component: m.HomeRoute })),
  },
  {
    path: '/chat',
    lazy: () => import('@/features/coach/ChatPage').then((m) => ({ Component: m.ChatPage })),
  },
  {
    path: '/chat/:conversationId',
    lazy: () => import('@/features/coach/ChatPage').then((m) => ({ Component: m.ChatPage })),
  },
  {
    // the job search group: with Daybook, one frame (kicker, tabs) around its old pages
    lazy: () =>
      import('@/features/job-search/JobSearchFrame').then((m) => ({
        Component: m.JobSearchFrame,
      })),
    children: [
      {
        path: '/profile',
        lazy: () =>
          import('@/features/candidate/ProfilePage').then((m) => ({
            Component: m.ProfilePage,
          })),
      },
      {
        path: '/jobs',
        lazy: () =>
          import('@/features/job-search/JobsPage').then((m) => ({ Component: m.JobsPage })),
      },
      {
        path: '/radar',
        lazy: () => import('@/features/radar/RadarPage').then((m) => ({ Component: m.RadarPage })),
      },
      {
        path: '/tracker',
        lazy: () =>
          import('@/features/tracker/TrackerPage').then((m) => ({ Component: m.TrackerPage })),
      },
      {
        path: '/tracker/proof',
        lazy: () =>
          import('@/features/tracker/ProofPage').then((m) => ({ Component: m.ProofPage })),
      },
      {
        path: '/tracker/:applicationId/prep',
        lazy: () => import('@/features/tracker/PrepPage').then((m) => ({ Component: m.PrepPage })),
      },
      {
        path: '/cv-review/:reviewId?',
        lazy: () =>
          import('@/features/cv-review/CvReviewPage').then((m) => ({
            Component: m.CvReviewPage,
          })),
      },
      {
        path: '/letters',
        lazy: () =>
          import('@/features/letters/LettersPage').then((m) => ({ Component: m.LettersPage })),
      },
      {
        path: '/letters/:letterId',
        lazy: () =>
          import('@/features/letters/LetterPage').then((m) => ({ Component: m.LetterPage })),
      },
      {
        path: '/jobs/:jobId/fit',
        lazy: () => import('@/features/fit/FitPage').then((m) => ({ Component: m.FitPage })),
      },
    ],
  },
  {
    path: '/studio',
    lazy: () => import('@/features/helpers/StudioPage').then((m) => ({ Component: m.StudioPage })),
  },
  {
    path: '/agents', // Daybook: the Agents screen (`?agent=` opens one)
    lazy: () => import('@/features/agents/AgentsPage').then((m) => ({ Component: m.AgentsPage })),
  },
  {
    path: '/helpers',
    lazy: () =>
      import('@/features/helpers/HelpersPage').then((m) => ({ Component: m.HelpersPage })),
  },
  {
    path: '/tools', // Daybook: the Tools screen; without it the old Job search URL goes to Jobs (ADR 0051)
    lazy: () => import('@/features/tools/ToolsPage').then((m) => ({ Component: m.ToolsPage })),
  },
  {
    path: '/connections/google', // Google's return: the loader clears code/state from the URL first
    lazy: () =>
      Promise.all([
        import('@/features/tools/GoogleReturnPage'),
        import('@/features/tools/lib'),
      ]).then(([m, l]) => ({ Component: m.GoogleReturnPage, loader: l.takeGoogleAnswer })),
  },
  {
    path: '/tools/:id',
    lazy: () => import('@/features/tools/ToolPage').then((m) => ({ Component: m.ToolPage })),
  },
  {
    path: '/activity',
    lazy: () => import('./ActivityPage').then((m) => ({ Component: m.ActivityPage })),
  },
  {
    path: '/agent-tools',
    lazy: () =>
      import('@/features/helpers/AgentToolsPage').then((m) => ({
        Component: m.AgentToolsPage,
      })),
  },
  {
    path: '/accounts',
    lazy: () =>
      import('@/features/helpers/AccountsPage').then((m) => ({
        Component: m.AccountsPage,
      })),
  },
  {
    path: '/automate', // Daybook: flows as a step list with live runs
    lazy: () =>
      import('@/features/automate/AutomatePage').then((m) => ({ Component: m.AutomatePage })),
  },
  {
    path: '/automations',
    lazy: () =>
      import('@/features/helpers/AutomationsPage').then((m) => ({
        Component: m.AutomationsPage,
      })),
  },
  {
    path: '/automations/:flowId',
    lazy: () => import('@/features/helpers/FlowEditor').then((m) => ({ Component: m.FlowEditor })),
  },
  {
    path: '/automations/runs/:runId',
    lazy: () => import('@/features/helpers/RunPage').then((m) => ({ Component: m.RunPage })),
  },
  {
    path: '/helpers/:agentId',
    lazy: () =>
      import('@/features/helpers/HelperEditor').then((m) => ({
        Component: m.HelperEditor,
      })),
  },
  {
    path: '/work', // Daybook: works, each a conversation with an agent
    lazy: () => import('@/features/work/WorksPage').then((m) => ({ Component: m.WorksPage })),
  },
  {
    path: '/work/:id',
    lazy: () => import('@/features/work/WorkPage').then((m) => ({ Component: m.WorkPage })),
  },
  {
    path: '/library',
    lazy: () => import('./LibraryRoute').then((m) => ({ Component: m.LibraryRoute })),
  },
  {
    path: '/results',
    lazy: () =>
      import('@/features/results/ResultsPage').then((m) => ({ Component: m.ResultsPage })),
  },
  {
    path: '/inbox', // Daybook: reviews, run results and reminders (without Daybook, back to Home)
    lazy: () => import('@/features/inbox/InboxPage').then((m) => ({ Component: m.InboxPage })),
  },
  {
    path: '/settings',
    lazy: () =>
      import('@/features/settings/SettingsPage').then((m) => ({
        Component: m.SettingsPage,
      })),
  },
  {
    path: '/admin',
    lazy: () =>
      import('@/features/admin/AdminUsersPage').then((m) => ({
        Component: m.AdminUsersPage,
      })),
  },
  {
    path: '/admin/ai',
    lazy: () => import('@/features/admin/AdminAiPage').then((m) => ({ Component: m.AdminAiPage })),
  },
  ...(import.meta.env.DEV
    ? [
        {
          path: '/dev/agents',
          lazy: () => import('./DevAgentsPage').then((m) => ({ Component: m.DevAgentsPage })),
        },
      ]
    : []),
  {
    path: '*',
    loader: () => {
      throw data(null, { status: 404 }) // ErrorScreen shows Page not found
    },
  },
]

// Pages load on demand: only the layout and auth guard are in the first bundle (sign-in pulls zod
// and react-hook-form, so it is lazy too).
const pages: RouteObject[] = [
  {
    path: '/signin',
    lazy: () => import('./SignInRoute').then((m) => ({ Component: m.SignInRoute })),
  },
  {
    path: '/privacy',
    lazy: () =>
      import('@/features/privacy/PrivacyPage').then((m) => ({ Component: m.PrivacyPage })),
  },
  {
    path: '/legal',
    lazy: () =>
      import('@/features/privacy/LegalPage').then((m) => ({ Component: m.LegalNoticePage })),
  },
  {
    path: '/terms',
    lazy: () => import('@/features/privacy/LegalPage').then((m) => ({ Component: m.TermsPage })),
  },
  {
    path: '/radar/link',
    lazy: () => import('@/features/radar/LinkPage').then((m) => ({ Component: m.LinkPage })),
  },
  {
    element: <RequireAuth />,
    HydrateFallback: () => <p className="p-8 text-muted-foreground">{tNow('app.loading')}</p>, // while the first page chunk loads
    children: [
      {
        element: <Shell />,
        children: [
          {
            // a page crash or an unknown address keeps the menu: only the page area shows the error
            errorElement: <ErrorScreen inShell />,
            children: shellPages,
          },
        ],
      },
    ],
  },
]

// One error screen for every page (a render or chunk-load error would otherwise blank the app).
export const routes: RouteObject[] = [{ errorElement: <ErrorScreen />, children: pages }]
