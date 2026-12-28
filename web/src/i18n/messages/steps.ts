import { defineMessages } from '../define'

/** What a run's steps show (tool names, step events, step errors): kept apart from `helpers`
 *  so the public page's free try does not download the whole Studio catalog. */
export const steps = defineMessages({
  en: {
    'helpers.events.title': 'What it did',
    'helpers.events.doing': 'What it is doing',
    'helpers.monitor.started': 'Started {time}',
    'helpers.monitor.running_for': 'Running for {time}',
    'helpers.monitor.step_of': 'Step {n} of {total}',
    'helpers.monitor.progress': 'Run progress',
    'helpers.run.cancel_confirm': 'Yes, stop it',
    'helpers.run.keep_going': 'Keep running',
    'helpers.events.suggestions': 'Google Search suggestions',
    'helpers.events.plan': 'Chose the tools to call',
    'helpers.events.answer': 'Wrote the answer',
    'helpers.events.running': 'in progress',
    'helpers.events.now': 'now',
    'helpers.events.more': 'more',
    'helpers.events.less': 'less',
    'helpers.used_failed': 'failed',
    'helpers.tool.telegram_send.name': 'Message me on Telegram',
    'helpers.tool.telegram_send.short': 'Telegram',
    'helpers.tool.telegram_send.about':
      'Sends a text message to your own Telegram chat (connect it in Connections first). It can only message you.',
    'helpers.rerr.not_connected': 'Connect Telegram first (Flows, Accounts).',
    'helpers.rerr.connection_lost':
      'Telegram no longer accepts messages from this chat. Connect it again.',
    'helpers.rerr.message_empty': 'There is no text to send.',
    'helpers.rerr.delivery_unknown':
      'The message may or may not have been delivered. Resume will not send it again.',
    'tools.rag.model_server': 'Your own model: server',
    'tools.rag.model_key': 'Its key',
    'tools.rag.embed_model': 'Model for meaning (embeddings)',
    'tools.rag.rerank_model': 'Model for ordering results (rerank)',
    'tools.rag.extract_model': 'Model for building the graph',
    'helpers.tool.knowledge_search.name': 'Search my library',
    'helpers.tool.knowledge_search.short': 'Library',
    'helpers.tool.knowledge_search.about':
      'Finds the passages of your saved papers closest to a question, with the paper and page of each.',
    'helpers.tool.web_search.name': 'Search the web',
    'helpers.tool.web_search.short': 'Google search',
    'helpers.tool.web_search.about':
      'Looks the question up on the web and gives back a short answer with its sources. Uses 1 AI use.',
    'helpers.tool.product_search.name': 'Search shops',
    'helpers.tool.product_search.short': 'Offers and prices',
    'helpers.tool.product_search.about':
      'Finds a product in online shops of France or Vietnam and gives back up to 15 offers, cheapest first, in euros or dong, with links. Offers far below the usual price are left out unless you set a lowest price. It never buys.',
    'helpers.tool.deals_search.name': 'Find vouchers',
    'helpers.tool.deals_search.short': 'Codes and promotions',
    'helpers.tool.deals_search.about':
      'Lists the vouchers running now at one shop in Vietnam, such as Shopee or Tiki, with the code and end date.',
    'helpers.rerr.shopping_input':
      'The shop search needs a product, a country (France or Vietnam) and prices in digits.',
    'helpers.rerr.shops_unavailable': 'No shop search answered.',
    'helpers.fix.shopping_input':
      'Check the product, the country (FR or VN) and the prices, then run again.',
    'helpers.fix.shops_unavailable': 'Try again later, or add a key in Tools to search more shops.',
    'helpers.tool.send_email.name': 'Send an email',
    'helpers.tool.send_email.short': 'Email',
    'helpers.tool.send_email.about':
      'Sends an email. It goes only to contacts who confirmed (add your own address too to get mail yourself), and always has an unsubscribe link.',
    'helpers.tool.research_report.name': 'Research report',
    'helpers.tool.research_report.short': 'Web research',
    'helpers.tool.research_report.about':
      'Searches the web, reads several pages and writes a report that cites its sources. Uses up to 5 AI uses.',
    'helpers.tool.review.name': 'Your review',
    'helpers.tool.review.short': 'You decide',
    'helpers.tool.review.about':
      'Stops the flow until you approve, correct or reject the text. Cancelled after 14 days without a decision.',
    'helpers.rerr.review_expired': 'Nobody reviewed it within 14 days, so the run was cancelled.',
    'helpers.tool.wait.name': 'Wait',
    'helpers.tool.wait.short': 'Pause',
    'helpers.tool.wait.about': 'Pauses the flow without using anything, then continues later.',
    'helpers.rerr.recipient_not_allowed':
      'That address is not one you may email. Add it in Contacts and ask its owner to confirm.',
    'helpers.rerr.email_empty': 'The email needs a subject and some text.',
    'helpers.rerr.too_many_waiting': 'Too many flows are waiting. Let one finish first.',
    'helpers.tool.calendar_plan_week.name': 'Plan my week',
    'helpers.tool.calendar_plan_week.short': 'Plan a week',
    'helpers.tool.calendar_plan_week.about':
      'Proposes work blocks in the free time of your Google Calendar this week. Writes nothing yet.',
    'helpers.tool.calendar_events.name': 'Read my calendar',
    'helpers.tool.calendar_events.short': 'Lists next events',
    'helpers.tool.calendar_events.about':
      'Reads the next timed events of your Google Calendar so the Assistant can check your agenda. Changes nothing.',
    'helpers.tool.calendar_add_blocks.name': 'Add blocks to my calendar',
    'helpers.tool.calendar_add_blocks.short': 'Writes blocks',
    'helpers.tool.calendar_add_blocks.about': 'Writes the proposed blocks to your Google Calendar.',
    'helpers.tool.calendar_create_event.name': 'Add a calendar event',
    'helpers.tool.calendar_create_event.short': 'Adds an event',
    'helpers.tool.calendar_create_event.about':
      'Adds one event to your Google Calendar at the time you ask for. You approve it first.',
    'helpers.tool.calendar_update_event.name': 'Change a calendar event',
    'helpers.tool.calendar_update_event.short': 'Edits an event',
    'helpers.tool.calendar_update_event.about':
      'Renames or moves one event of your Google Calendar, or colors many at once. You approve it first.',
    'helpers.tool.calendar_delete_event.name': 'Delete a calendar event',
    'helpers.tool.calendar_delete_event.short': 'Deletes an event',
    'helpers.tool.calendar_delete_event.about':
      'Deletes one event of your Google Calendar. You approve it first.',
    'helpers.tool.start_work.name': 'Work on it in the background',
    'helpers.tool.start_work.short': 'Hands it to a Work',
    'helpers.tool.start_work.about':
      'Hands a big request to a Work: its own to-do list, several agents, more time.',
    'helpers.tool.make_plan.name': 'Plan a flow',
    'helpers.tool.make_plan.short': 'Plans a flow',
    'helpers.tool.make_plan.about': 'Plans an automation from your request, for you to confirm.',
    'helpers.tool.manage_flow.name': 'Manage a flow',
    'helpers.tool.manage_flow.short': 'Manages a flow',
    'helpers.tool.manage_flow.about':
      'Runs, pauses, resumes or stops one of your flows, by its name.',
    'helpers.tool.run_routine.name': 'Run a flow',
    'helpers.tool.run_routine.short': 'Starts a flow',
    'helpers.tool.run_routine.about': 'Starts one of your flows now, by its name.',
    'helpers.tool.set_up_job_hunter.name': 'Set up a job hunter',
    'helpers.tool.set_up_job_hunter.short': 'Daily job hunt',
    'helpers.tool.set_up_job_hunter.about':
      'Sets up a daily flow that finds new job offers for a search and prepares the good ones.',
    'helpers.tool.job_search.name': 'Search jobs',
    'helpers.tool.job_search.short': 'Job offers',
    'helpers.tool.job_search.about':
      'Looks for job offers on the job board and gives back the first five.',
    'helpers.tool.read_page.name': 'Read a web page',
    'helpers.tool.read_page.short': 'Reads a page',
    'helpers.tool.read_page.about': 'Opens a public web page (https only) and gives back its text.',
    'helpers.tool.job_lookup.name': 'My job',
    'helpers.tool.job_lookup.short': 'Your saved job',
    'helpers.tool.job_lookup.about':
      'Gives back the job you pick when you run the flow: title, company, place, description and link.',
    'helpers.tool.add_to_tracker.name': 'Add to tracker',
    'helpers.tool.remember.name': 'Remember this',
    'helpers.tool.letter_draft.name': 'Draft a cover letter',
    'helpers.tool.add_to_tracker.short': 'Tracker card',
    'helpers.tool.add_to_tracker.about':
      'Adds a card to your tracker. A step that already added its card is never repeated.',
    'helpers.rerr.url_not_allowed': 'This web address cannot be opened. Use a public https page.',
    'helpers.rerr.page_unavailable':
      'That page could not be read. Check the address or try another page.',
    'helpers.rerr.no_job': 'This flow needs a job: pick one when you run it.',
    'helpers.rerr.search_unavailable': 'Web search is not available right now.',
    'helpers.rerr.daily_limit': 'You reached today’s limit for this action. Try again tomorrow.',
    'helpers.rerr.cancelled': 'You stopped this run.',
    'helpers.rerr.email_not_verified': 'Confirm your email address first, then resume the run.',
    'helpers.rerr.generic': 'This step failed. Resume to try again: finished steps are kept.',
    'helpers.rerr.quota_exceeded':
      'You reached today’s AI limit. Resume tomorrow: finished steps are kept.',
    'helpers.rerr.invalid_flow': 'This flow no longer matches the saved run. Start a new one.',
    'helpers.rerr.validation_failed':
      'An agent needs something that is missing, such as your profile or a job.',
    'helpers.fix.title': 'What to do',
    'helpers.fix.email_not_verified':
      'Open the link we sent you (resend it from Settings), then resume: finished steps are kept.',
    'helpers.fix.generic':
      'Resume the run to try again: finished steps are kept. If it fails again, check this step’s settings.',
    'helpers.fix.quota_exceeded':
      'You used today’s AI allowance; it resets at midnight UTC. Resume the run after that.',
    'helpers.fix.daily_limit': 'This action has a daily limit; it resets at midnight UTC.',
    'helpers.fix.page_unavailable':
      'That page could not be read; check the address or try another page.',
    'helpers.fix.url_not_allowed': 'Use a public page whose address starts with https://.',
    'helpers.fix.not_connected': 'Connect the account in Studio › Accounts, then resume.',
    'helpers.fix.connection_lost': 'Connect the account again in Studio › Accounts, then resume.',
    'helpers.fix.job_provider_unavailable': 'The job board is down; try again later.',
    'helpers.fix.search_unavailable': 'Web search is down for now; try again later.',
    'helpers.fix.web_unavailable': 'Web search is down for now; try again later.',
    'helpers.fix.tools_unavailable':
      'A tool this step uses is down; check Studio › Tools and try again later.',
    'helpers.fix.tool_off':
      'A tool this step uses is down; check Studio › Tools and try again later.',
    'helpers.fix.ai_unavailable': 'The AI service is busy or down; try again in a few minutes.',
    'helpers.fix.ai_timeout': 'The AI took too long; try again, or give this step less text.',
    'helpers.fix.rate_limited': 'Too many requests at once; wait a minute, then resume.',
    'helpers.fix.too_many_waiting':
      'Let a waiting run finish, or open one in your Inbox and decline it.',
    'helpers.fix.no_job': 'Run the flow again and pick a job.',
    'helpers.fix.validation_failed':
      'Add what is missing (your profile, or a job when you run it), then run again.',
    'helpers.fix.invalid_flow': 'The flow changed since this run; start a new run.',
    'helpers.fix.recipient_not_allowed':
      'Add the address in Studio › Accounts and ask its owner to confirm.',
    'helpers.fix.worker_stopped':
      'The app restarted during the run; resume it: finished steps are kept.',
    'helpers.fix.wake_lost':
      'The app restarted during the run; resume it: finished steps are kept.',
    'helpers.tool.for_each.name': 'Start a flow for each',
    'helpers.tool.for_each.short': 'One run per item',
    'helpers.tool.find_offers.name': 'Find new job offers',
    'helpers.tool.find_offers.short': 'New offers, saved as Jobs',
    'helpers.tool.find_offers.about':
      'Searches the job board, skips offers already saved in your Jobs, and saves up to five new ones with their full text. Gives back the list, for “Start a flow for each”. Empty when nothing is new.',
    'helpers.tool.fit_check.name': 'Check my fit',
    'helpers.tool.fit_check.short': 'Fit score',
    'helpers.tool.fit_check.about':
      'Runs the app’s own fit analysis of the run’s job against your profile, the same tested check as the Fit page. Gives back the score, verdict, strengths, gaps and missing requirements. Needs a job; uses 1 AI use (none if the job already has one).',
    'helpers.tool.for_each.about':
      'Takes a list (such as new job offers) and starts one run of another flow for each item, up to five, two at a time. Each item’s job becomes the job of its run. Each run appears in Runs. This step is done once they are started.',
    'helpers.tool.profile_read.name': 'Read my profile',
    'helpers.tool.profile_read.about':
      'Gives back your profile summary and skills. Your name, email and phone are never included.',
    'helpers.tool.cv_review_latest.name': 'My latest CV review',
    'helpers.tool.cv_review_latest.about':
      'Gives back the score of your newest CV review and its top fixes.',
    'helpers.tool.letter_draft.about':
      'Writes a cover letter for the job and saves it in Letters. Needs a job; uses 2 AI uses.',
    'helpers.tool.fit_read.name': 'Read my fit',
    'helpers.tool.fit_read.about':
      'Gives back the fit analysis already done for the job, without a new AI use. Needs a job.',
    'helpers.tool.save_note.name': 'Save a note',
    'helpers.tool.save_note.about':
      'Saves a note in your Notes: a title, the text and an optional link.',
    'helpers.tool.summarise.name': 'Summarise a text',
    'helpers.tool.summarise.about':
      'Sums up a long text in a few lines, with its key quotes. Uses 1 AI use.',
  },
  fr: {
    'helpers.events.title': 'Ce qu’il a fait',
    'helpers.events.doing': 'Ce qu’il fait',
    'helpers.monitor.started': 'Démarré à {time}',
    'helpers.monitor.running_for': 'En cours depuis {time}',
    'helpers.monitor.step_of': 'Étape {n} sur {total}',
    'helpers.monitor.progress': 'Avancement de l’exécution',
    'helpers.run.cancel_confirm': 'Oui, l’arrêter',
    'helpers.run.keep_going': 'Continuer',
    'helpers.events.suggestions': 'Suggestions de Google Search',
    'helpers.events.plan': 'A choisi les outils à appeler',
    'helpers.events.answer': 'A rédigé la réponse',
    'helpers.events.running': 'en cours',
    'helpers.events.now': 'maintenant',
    'helpers.events.more': 'plus',
    'helpers.events.less': 'moins',
    'helpers.used_failed': 'échec',
    'helpers.tool.telegram_send.name': 'M’écrire sur Telegram',
    'helpers.tool.telegram_send.short': 'Telegram',
    'helpers.tool.telegram_send.about':
      'Envoie un message texte dans votre propre conversation Telegram (connectez-la d’abord dans Connexions). Il ne peut écrire qu’à vous.',
    'helpers.rerr.not_connected': 'Connectez d’abord Telegram (Flux, Comptes).',
    'helpers.rerr.connection_lost':
      'Telegram n’accepte plus les messages de cette conversation. Reconnectez-la.',
    'helpers.rerr.message_empty': 'Il n’y a aucun texte à envoyer.',
    'helpers.rerr.delivery_unknown':
      'Le message a peut-être été remis, peut-être pas. Reprendre ne le renverra pas.',
    'tools.rag.model_server': 'Votre propre modèle : serveur',
    'tools.rag.model_key': 'Sa clé',
    'tools.rag.embed_model': 'Modèle pour le sens (embeddings)',
    'tools.rag.rerank_model': 'Modèle pour classer les résultats (rerank)',
    'tools.rag.extract_model': 'Modèle pour construire le graphe',
    'helpers.tool.knowledge_search.name': 'Chercher dans ma bibliothèque',
    'helpers.tool.knowledge_search.short': 'Bibliothèque',
    'helpers.tool.knowledge_search.about':
      'Trouve les passages de vos articles enregistrés les plus proches d’une question, avec l’article et la page de chacun.',
    'helpers.tool.web_search.name': 'Rechercher sur le web',
    'helpers.tool.web_search.short': 'Recherche Google',
    'helpers.tool.web_search.about':
      'Cherche la question sur le web et renvoie une courte réponse avec ses sources. Utilise 1 usage d’IA.',
    'helpers.tool.product_search.name': 'Chercher dans les boutiques',
    'helpers.tool.product_search.short': 'Offres et prix',
    'helpers.tool.product_search.about':
      'Cherche un produit dans les boutiques en ligne de France ou du Vietnam et renvoie jusqu’à 15 offres, de la moins chère à la plus chère, en euros ou en dongs, avec les liens. Les offres très en dessous du prix habituel sont écartées sauf si vous fixez un prix minimum. N’achète jamais.',
    'helpers.tool.deals_search.name': 'Trouver des bons de réduction',
    'helpers.tool.deals_search.short': 'Codes et promotions',
    'helpers.tool.deals_search.about':
      'Liste les bons valables en ce moment dans une boutique du Vietnam, comme Shopee ou Tiki, avec le code et la date de fin.',
    'helpers.rerr.shopping_input':
      'La recherche a besoin d’un produit, d’un pays (France ou Vietnam) et de prix en chiffres.',
    'helpers.rerr.shops_unavailable': 'Aucune recherche de boutique n’a répondu.',
    'helpers.fix.shopping_input':
      'Vérifiez le produit, le pays (FR ou VN) et les prix, puis relancez.',
    'helpers.fix.shops_unavailable':
      'Réessayez plus tard, ou ajoutez une clé dans Outils pour chercher dans plus de boutiques.',
    'helpers.tool.send_email.name': 'Envoyer un e-mail',
    'helpers.tool.send_email.short': 'E-mail',
    'helpers.tool.send_email.about':
      'Envoie un e-mail. Il part uniquement vers des contacts qui ont confirmé (ajoutez aussi votre adresse pour en recevoir), et contient toujours un lien de désinscription.',
    'helpers.tool.research_report.name': 'Rapport de recherche',
    'helpers.tool.research_report.short': 'Recherche web',
    'helpers.tool.research_report.about':
      'Cherche sur le web, lit plusieurs pages et rédige un rapport qui cite ses sources. Utilise jusqu’à 5 utilisations d’IA.',
    'helpers.tool.review.name': 'Votre relecture',
    'helpers.tool.review.short': 'Vous décidez',
    'helpers.tool.review.about':
      'Arrête le flux jusqu’à ce que vous approuviez, corrigiez ou rejetiez le texte. Annulé après 14 jours sans décision.',
    'helpers.rerr.review_expired': 'Personne ne l’a relu en 14 jours : l’exécution a été annulée.',
    'helpers.tool.wait.name': 'Attendre',
    'helpers.tool.wait.short': 'Pause',
    'helpers.tool.wait.about':
      'Met le flux en pause sans rien consommer, puis le reprend plus tard.',
    'helpers.rerr.recipient_not_allowed':
      'Vous ne pouvez pas écrire à cette adresse. Ajoutez-la dans Contacts et demandez à son propriétaire de confirmer.',
    'helpers.rerr.email_empty': 'L’e-mail a besoin d’un objet et d’un texte.',
    'helpers.rerr.too_many_waiting': 'Trop de flux sont en attente. Laissez-en finir un d’abord.',
    'helpers.tool.calendar_plan_week.name': 'Planifier ma semaine',
    'helpers.tool.calendar_plan_week.short': 'Planifie la semaine',
    'helpers.tool.calendar_plan_week.about':
      'Propose des plages de travail dans le temps libre de votre Google Agenda cette semaine. N’écrit encore rien.',
    'helpers.tool.calendar_events.name': 'Lire mon agenda',
    'helpers.tool.calendar_events.short': 'Liste les prochains événements',
    'helpers.tool.calendar_events.about':
      "Lit les prochains événements horaires de votre Google Agenda pour que l'Assistant vérifie votre emploi du temps. Ne modifie rien.",
    'helpers.tool.calendar_add_blocks.name': 'Ajouter des plages à mon agenda',
    'helpers.tool.calendar_add_blocks.short': 'Écrit des plages',
    'helpers.tool.calendar_add_blocks.about':
      'Écrit les plages proposées dans votre Google Agenda.',
    'helpers.tool.calendar_create_event.name': 'Ajouter un événement',
    'helpers.tool.calendar_create_event.short': 'Ajoute un événement',
    'helpers.tool.calendar_create_event.about':
      'Ajoute un événement à votre Google Agenda à l’heure demandée. Vous l’approuvez d’abord.',
    'helpers.tool.calendar_update_event.name': 'Modifier un événement',
    'helpers.tool.calendar_update_event.short': 'Modifie un événement',
    'helpers.tool.calendar_update_event.about':
      'Renomme ou déplace un événement de votre Google Agenda, ou en colore plusieurs à la fois. Vous l’approuvez d’abord.',
    'helpers.tool.calendar_delete_event.name': 'Supprimer un événement',
    'helpers.tool.calendar_delete_event.short': 'Supprime un événement',
    'helpers.tool.calendar_delete_event.about':
      'Supprime un événement de votre Google Agenda. Vous l’approuvez d’abord.',
    'helpers.tool.start_work.name': 'Y travailler en arrière-plan',
    'helpers.tool.start_work.short': 'Le confie à un travail',
    'helpers.tool.start_work.about':
      'Confie une grosse demande à un travail : sa liste de tâches, plusieurs agents, plus de temps.',
    'helpers.tool.make_plan.name': 'Planifier un flux',
    'helpers.tool.make_plan.short': 'Planifie un flux',
    'helpers.tool.make_plan.about':
      'Prépare une automatisation à partir de votre demande, à confirmer.',
    'helpers.tool.manage_flow.name': 'Gérer un flux',
    'helpers.tool.manage_flow.short': 'Gère un flux',
    'helpers.tool.manage_flow.about':
      'Lance, met en pause, reprend ou arrête un de vos flux, par son nom.',
    'helpers.tool.run_routine.name': 'Lancer un flux',
    'helpers.tool.run_routine.short': 'Lance un flux',
    'helpers.tool.run_routine.about': 'Lance maintenant un de vos flux, par son nom.',
    'helpers.tool.set_up_job_hunter.name': 'Configurer une veille d’emploi',
    'helpers.tool.set_up_job_hunter.short': 'Veille quotidienne',
    'helpers.tool.set_up_job_hunter.about':
      'Configure un flux quotidien qui trouve les nouvelles offres d’une recherche et prépare les bonnes.',
    'helpers.tool.job_search.name': 'Chercher des offres',
    'helpers.tool.job_search.short': 'Offres d’emploi',
    'helpers.tool.job_search.about':
      'Cherche des offres sur le site d’emploi et renvoie les cinq premières.',
    'helpers.tool.read_page.name': 'Lire une page web',
    'helpers.tool.read_page.short': 'Lit une page',
    'helpers.tool.read_page.about':
      'Ouvre une page web publique (https uniquement) et renvoie son texte.',
    'helpers.tool.job_lookup.name': 'Mon offre',
    'helpers.tool.job_lookup.short': 'Votre offre enregistrée',
    'helpers.tool.job_lookup.about':
      'Renvoie l’offre choisie au lancement du flux : titre, entreprise, lieu, description et lien.',
    'helpers.tool.add_to_tracker.name': 'Ajouter au suivi',
    'helpers.tool.remember.name': 'Retenir ceci',
    'helpers.tool.letter_draft.name': 'Rédiger une lettre',
    'helpers.tool.add_to_tracker.short': 'Carte de suivi',
    'helpers.tool.add_to_tracker.about':
      'Ajoute une carte à votre suivi. Une étape qui a déjà ajouté sa carte ne la répète jamais.',
    'helpers.rerr.url_not_allowed':
      'Cette adresse ne peut pas être ouverte. Utilisez une page publique en https.',
    'helpers.rerr.page_unavailable':
      'Impossible de lire cette page. Vérifiez l’adresse ou essayez une autre page.',
    'helpers.rerr.no_job': 'Ce flux a besoin d’une offre : choisissez-en une au lancement.',
    'helpers.rerr.search_unavailable': 'La recherche web n’est pas disponible pour le moment.',
    'helpers.rerr.daily_limit':
      'Vous avez atteint la limite du jour pour cette action. Réessayez demain.',
    'helpers.rerr.cancelled': 'Vous avez arrêté ce lancement.',
    'helpers.rerr.email_not_verified':
      'Confirmez d’abord votre adresse e-mail, puis reprenez l’exécution.',
    'helpers.rerr.generic':
      'Cette étape a échoué. Reprenez pour réessayer : les étapes finies sont gardées.',
    'helpers.rerr.quota_exceeded':
      'Vous avez atteint la limite d’IA du jour. Reprenez demain : les étapes terminées sont conservées.',
    'helpers.rerr.invalid_flow':
      'Ce flux ne correspond plus au lancement enregistré. Démarrez-en un nouveau.',
    'helpers.rerr.validation_failed':
      'Un agent a besoin d’un élément manquant, comme votre profil ou une offre.',
    'helpers.fix.title': 'Que faire',
    'helpers.fix.email_not_verified':
      'Ouvrez le lien que nous vous avons envoyé (renvoyez-le depuis les Paramètres), puis reprenez : les étapes terminées sont conservées.',
    'helpers.fix.generic':
      'Reprenez l’exécution pour réessayer : les étapes terminées sont gardées. Si l’échec se répète, vérifiez les réglages de cette étape.',
    'helpers.fix.quota_exceeded':
      'Vous avez utilisé votre quota d’IA du jour ; il repart à minuit UTC. Reprenez l’exécution ensuite.',
    'helpers.fix.daily_limit': 'Cette action a une limite par jour ; elle repart à minuit UTC.',
    'helpers.fix.page_unavailable':
      'Cette page n’a pas pu être lue ; vérifiez l’adresse ou essayez une autre page.',
    'helpers.fix.url_not_allowed':
      'Utilisez une page publique dont l’adresse commence par https://.',
    'helpers.fix.not_connected': 'Connectez le compte dans Studio › Comptes, puis reprenez.',
    'helpers.fix.connection_lost': 'Reconnectez le compte dans Studio › Comptes, puis reprenez.',
    'helpers.fix.job_provider_unavailable':
      'Le site d’offres est indisponible ; réessayez plus tard.',
    'helpers.fix.search_unavailable':
      'La recherche web est indisponible pour le moment ; réessayez plus tard.',
    'helpers.fix.web_unavailable':
      'La recherche web est indisponible pour le moment ; réessayez plus tard.',
    'helpers.fix.tools_unavailable':
      'Un outil de cette étape est indisponible ; voyez Studio › Outils et réessayez plus tard.',
    'helpers.fix.tool_off':
      'Un outil de cette étape est indisponible ; voyez Studio › Outils et réessayez plus tard.',
    'helpers.fix.ai_unavailable':
      'Le service d’IA est occupé ou indisponible ; réessayez dans quelques minutes.',
    'helpers.fix.ai_timeout':
      'L’IA a mis trop de temps ; réessayez, ou donnez moins de texte à cette étape.',
    'helpers.fix.rate_limited': 'Trop de demandes à la fois ; attendez une minute, puis reprenez.',
    'helpers.fix.too_many_waiting':
      'Laissez finir une exécution en attente, ou ouvrez-en une dans votre boîte de réception et rejetez-la.',
    'helpers.fix.no_job': 'Relancez le flux et choisissez une offre.',
    'helpers.fix.validation_failed':
      'Ajoutez ce qui manque (votre profil, ou une offre au lancement), puis relancez.',
    'helpers.fix.invalid_flow': 'Le flux a changé depuis cette exécution ; lancez-en une nouvelle.',
    'helpers.fix.recipient_not_allowed':
      'Ajoutez l’adresse dans Studio › Comptes et demandez à son titulaire de confirmer.',
    'helpers.fix.worker_stopped':
      'L’application a redémarré pendant l’exécution ; reprenez-la : les étapes terminées sont gardées.',
    'helpers.fix.wake_lost':
      'L’application a redémarré pendant l’exécution ; reprenez-la : les étapes terminées sont gardées.',
    'helpers.tool.for_each.name': 'Lancer un flux pour chaque',
    'helpers.tool.for_each.short': 'Une exécution par élément',
    'helpers.tool.find_offers.name': 'Trouver de nouvelles offres',
    'helpers.tool.find_offers.short': 'Nouvelles offres, enregistrées',
    'helpers.tool.find_offers.about':
      'Cherche sur le site d’emploi, ignore les offres déjà enregistrées dans vos offres, et en enregistre jusqu’à cinq nouvelles avec leur texte complet. Renvoie la liste, pour « Lancer un flux pour chaque ». Vide s’il n’y a rien de nouveau.',
    'helpers.tool.fit_check.name': 'Vérifier mon adéquation',
    'helpers.tool.fit_check.short': 'Score d’adéquation',
    'helpers.tool.fit_check.about':
      'Lance l’analyse d’adéquation de l’application sur l’offre de l’exécution, avec votre profil, la même vérification testée que la page Adéquation. Renvoie le score, le verdict, les points forts, les manques et les exigences non remplies. Demande une offre ; utilise 1 usage IA (aucun si l’offre en a déjà une).',
    'helpers.tool.for_each.about':
      'Prend une liste (comme les nouvelles offres) et lance une exécution d’un autre flux pour chaque élément, cinq au plus, deux à la fois. L’offre de chaque élément devient celle de son exécution. Chaque exécution apparaît dans Exécutions. Cette étape est terminée une fois qu’elles sont lancées.',
    'helpers.tool.profile_read.name': 'Lire mon profil',
    'helpers.tool.profile_read.about':
      'Renvoie le résumé et les compétences de votre profil. Votre nom, e-mail et téléphone ne sont jamais inclus.',
    'helpers.tool.cv_review_latest.name': 'Ma dernière revue de CV',
    'helpers.tool.cv_review_latest.about':
      'Renvoie la note de votre revue de CV la plus récente et ses corrections prioritaires.',
    'helpers.tool.letter_draft.about':
      'Rédige une lettre de motivation pour l’offre et l’enregistre dans Lettres. Demande une offre ; utilise 2 usages IA.',
    'helpers.tool.fit_read.name': 'Lire mon adéquation',
    'helpers.tool.fit_read.about':
      'Renvoie l’analyse d’adéquation déjà faite pour l’offre, sans nouvel usage IA. Demande une offre.',
    'helpers.tool.save_note.name': 'Enregistrer une note',
    'helpers.tool.save_note.about':
      'Enregistre une note dans vos Notes : un titre, le texte et un lien facultatif.',
    'helpers.tool.summarise.name': 'Résumer un texte',
    'helpers.tool.summarise.about':
      'Résume un long texte en quelques lignes, avec ses citations clés. Utilise 1 usage IA.',
  },
  vi: {
    'helpers.events.title': 'Những gì nó đã làm',
    'helpers.events.doing': 'Những gì nó đang làm',
    'helpers.monitor.started': 'Bắt đầu lúc {time}',
    'helpers.monitor.running_for': 'Đang chạy được {time}',
    'helpers.monitor.step_of': 'Bước {n}/{total}',
    'helpers.monitor.progress': 'Tiến độ lần chạy',
    'helpers.run.cancel_confirm': 'Có, dừng lại',
    'helpers.run.keep_going': 'Tiếp tục chạy',
    'helpers.events.suggestions': 'Gợi ý của Google Search',
    'helpers.events.plan': 'Đã chọn công cụ để gọi',
    'helpers.events.answer': 'Đã viết câu trả lời',
    'helpers.events.running': 'đang chạy',
    'helpers.events.now': 'bây giờ',
    'helpers.events.more': 'xem thêm',
    'helpers.events.less': 'thu gọn',
    'helpers.used_failed': 'lỗi',
    'helpers.tool.telegram_send.name': 'Nhắn tin cho tôi trên Telegram',
    'helpers.tool.telegram_send.short': 'Telegram',
    'helpers.tool.telegram_send.about':
      'Gửi một tin nhắn văn bản vào cuộc trò chuyện Telegram của chính bạn (hãy kết nối trước trong Kết nối). Chỉ nhắn được cho bạn.',
    'helpers.rerr.not_connected': 'Hãy kết nối Telegram trước (Quy trình, Tài khoản).',
    'helpers.rerr.connection_lost':
      'Telegram không còn nhận tin nhắn từ cuộc trò chuyện này. Hãy kết nối lại.',
    'helpers.rerr.message_empty': 'Không có nội dung để gửi.',
    'helpers.rerr.delivery_unknown':
      'Tin nhắn có thể đã hoặc chưa được gửi. Tiếp tục sẽ không gửi lại.',
    'tools.rag.model_server': 'Mô hình của riêng bạn: máy chủ',
    'tools.rag.model_key': 'Khóa của máy chủ',
    'tools.rag.embed_model': 'Mô hình hiểu nghĩa (embedding)',
    'tools.rag.rerank_model': 'Mô hình xếp hạng kết quả (rerank)',
    'tools.rag.extract_model': 'Mô hình dựng đồ thị',
    'helpers.tool.knowledge_search.name': 'Tìm trong thư viện',
    'helpers.tool.knowledge_search.short': 'Thư viện',
    'helpers.tool.knowledge_search.about':
      'Tìm các đoạn trong bài báo bạn đã lưu gần nhất với câu hỏi, kèm bài báo và trang của từng đoạn.',
    'helpers.tool.web_search.name': 'Tìm trên web',
    'helpers.tool.web_search.short': 'Tìm trên Google',
    'helpers.tool.web_search.about':
      'Tra cứu câu hỏi trên web và trả về câu trả lời ngắn kèm nguồn. Dùng 1 lượt AI.',
    'helpers.tool.product_search.name': 'Tìm trong các shop',
    'helpers.tool.product_search.short': 'Hàng và giá',
    'helpers.tool.product_search.about':
      'Tìm một món trong các shop trực tuyến ở Pháp hoặc Việt Nam và trả về tối đa 15 nơi bán, rẻ nhất trước, tính bằng euro hoặc đồng, kèm link. Hàng rẻ hơn hẳn mức thường gặp bị bỏ ra, trừ khi bạn đặt giá thấp nhất. Không bao giờ tự mua.',
    'helpers.tool.deals_search.name': 'Tìm mã giảm giá',
    'helpers.tool.deals_search.short': 'Mã và khuyến mãi',
    'helpers.tool.deals_search.about':
      'Liệt kê các mã đang có hiệu lực của một shop ở Việt Nam, như Shopee hoặc Tiki, kèm mã và ngày hết hạn.',
    'helpers.rerr.shopping_input':
      'Tìm hàng cần tên món, quốc gia (Pháp hoặc Việt Nam) và giá bằng chữ số.',
    'helpers.rerr.shops_unavailable': 'Không nguồn tìm hàng nào trả lời.',
    'helpers.fix.shopping_input': 'Kiểm tra tên món, quốc gia (FR hoặc VN) và giá, rồi chạy lại.',
    'helpers.fix.shops_unavailable':
      'Thử lại sau, hoặc thêm khóa trong Công cụ để tìm ở nhiều shop hơn.',
    'helpers.tool.send_email.name': 'Gửi email',
    'helpers.tool.send_email.short': 'Email',
    'helpers.tool.send_email.about':
      'Gửi một email. Email chỉ đến những liên hệ đã xác nhận (hãy thêm cả địa chỉ của bạn để tự nhận), và luôn có liên kết hủy đăng ký.',
    'helpers.tool.research_report.name': 'Báo cáo nghiên cứu',
    'helpers.tool.research_report.short': 'Tìm hiểu trên web',
    'helpers.tool.research_report.about':
      'Tìm trên web, đọc nhiều trang rồi viết báo cáo có trích dẫn nguồn. Dùng tối đa 5 lượt AI.',
    'helpers.tool.review.name': 'Bạn duyệt',
    'helpers.tool.review.short': 'Bạn quyết định',
    'helpers.tool.review.about':
      'Dừng quy trình cho đến khi bạn duyệt, sửa hoặc từ chối văn bản. Bị hủy sau 14 ngày không có quyết định.',
    'helpers.rerr.review_expired': 'Quá 14 ngày không ai duyệt nên lần chạy đã bị hủy.',
    'helpers.tool.wait.name': 'Chờ',
    'helpers.tool.wait.short': 'Tạm dừng',
    'helpers.tool.wait.about': 'Tạm dừng quy trình mà không tốn gì, rồi tiếp tục sau.',
    'helpers.rerr.recipient_not_allowed':
      'Bạn không thể gửi email đến địa chỉ này. Hãy thêm vào Liên hệ và nhờ chủ địa chỉ xác nhận.',
    'helpers.rerr.email_empty': 'Email cần có tiêu đề và nội dung.',
    'helpers.rerr.too_many_waiting': 'Quá nhiều quy trình đang chờ. Hãy để một cái xong trước.',
    'helpers.tool.calendar_plan_week.name': 'Lên kế hoạch tuần',
    'helpers.tool.calendar_plan_week.short': 'Lên kế hoạch tuần',
    'helpers.tool.calendar_plan_week.about':
      'Đề xuất các khung giờ làm việc vào thời gian trống trong Google Calendar tuần này. Chưa ghi gì.',
    'helpers.tool.calendar_events.name': 'Đọc lịch của tôi',
    'helpers.tool.calendar_events.short': 'Liệt kê sự kiện sắp tới',
    'helpers.tool.calendar_events.about':
      'Đọc các sự kiện có giờ sắp tới trong Google Calendar để Trợ lý kiểm tra lịch của bạn. Không thay đổi gì.',
    'helpers.tool.calendar_add_blocks.name': 'Thêm khung giờ vào lịch',
    'helpers.tool.calendar_add_blocks.short': 'Ghi khung giờ',
    'helpers.tool.calendar_add_blocks.about':
      'Ghi các khung giờ đã đề xuất vào Google Calendar của bạn.',
    'helpers.tool.calendar_create_event.name': 'Thêm sự kiện lịch',
    'helpers.tool.calendar_create_event.short': 'Thêm một sự kiện',
    'helpers.tool.calendar_create_event.about':
      'Thêm một sự kiện vào Google Lịch đúng giờ bạn yêu cầu. Bạn duyệt trước.',
    'helpers.tool.calendar_update_event.name': 'Sửa sự kiện lịch',
    'helpers.tool.calendar_update_event.short': 'Sửa một sự kiện',
    'helpers.tool.calendar_update_event.about':
      'Đổi tên hoặc dời một sự kiện trong Google Lịch, hoặc tô màu nhiều sự kiện cùng lúc. Bạn duyệt trước.',
    'helpers.tool.calendar_delete_event.name': 'Xóa sự kiện lịch',
    'helpers.tool.calendar_delete_event.short': 'Xóa một sự kiện',
    'helpers.tool.calendar_delete_event.about':
      'Xóa một sự kiện trong Google Lịch. Bạn duyệt trước.',
    'helpers.tool.start_work.name': 'Làm ở chế độ nền',
    'helpers.tool.start_work.short': 'Giao cho Công việc',
    'helpers.tool.start_work.about':
      'Giao một yêu cầu lớn cho Công việc: có danh sách việc riêng, nhiều agent, nhiều thời gian hơn.',
    'helpers.tool.make_plan.name': 'Lập quy trình',
    'helpers.tool.make_plan.short': 'Lập một quy trình',
    'helpers.tool.make_plan.about': 'Lập quy trình tự động từ yêu cầu của bạn, để bạn xác nhận.',
    'helpers.tool.manage_flow.name': 'Quản lý quy trình',
    'helpers.tool.manage_flow.short': 'Quản lý quy trình',
    'helpers.tool.manage_flow.about':
      'Chạy, tạm dừng, tiếp tục hoặc dừng một quy trình của bạn, theo tên.',
    'helpers.tool.run_routine.name': 'Chạy một quy trình',
    'helpers.tool.run_routine.short': 'Bắt đầu quy trình',
    'helpers.tool.run_routine.about': 'Chạy ngay một trong các quy trình của bạn, theo tên.',
    'helpers.tool.set_up_job_hunter.name': 'Thiết lập săn việc',
    'helpers.tool.set_up_job_hunter.short': 'Săn việc hằng ngày',
    'helpers.tool.set_up_job_hunter.about':
      'Thiết lập quy trình hằng ngày tìm tin tuyển dụng mới cho một tìm kiếm và chuẩn bị những tin phù hợp.',
    'helpers.tool.job_search.name': 'Tìm việc làm',
    'helpers.tool.job_search.short': 'Tin tuyển dụng',
    'helpers.tool.job_search.about':
      'Tìm tin tuyển dụng trên trang việc làm và trả về năm tin đầu.',
    'helpers.tool.read_page.name': 'Đọc một trang web',
    'helpers.tool.read_page.short': 'Đọc trang',
    'helpers.tool.read_page.about':
      'Mở một trang web công khai (chỉ https) và trả về nội dung chữ.',
    'helpers.tool.job_lookup.name': 'Việc của tôi',
    'helpers.tool.job_lookup.short': 'Việc đã lưu',
    'helpers.tool.job_lookup.about':
      'Trả về việc bạn chọn khi chạy quy trình: chức danh, công ty, nơi làm, mô tả và liên kết.',
    'helpers.tool.add_to_tracker.name': 'Thêm vào bảng theo dõi',
    'helpers.tool.remember.name': 'Ghi nhớ điều này',
    'helpers.tool.letter_draft.name': 'Soạn thư xin việc',
    'helpers.tool.add_to_tracker.short': 'Thẻ theo dõi',
    'helpers.tool.add_to_tracker.about':
      'Thêm một thẻ vào bảng theo dõi của bạn. Bước đã thêm thẻ sẽ không bao giờ thêm lại.',
    'helpers.rerr.url_not_allowed': 'Không thể mở địa chỉ này. Hãy dùng trang công khai https.',
    'helpers.rerr.page_unavailable':
      'Không thể đọc trang này. Hãy kiểm tra địa chỉ hoặc thử trang khác.',
    'helpers.rerr.no_job': 'Quy trình này cần một việc làm: hãy chọn khi chạy.',
    'helpers.rerr.search_unavailable': 'Tìm kiếm trên web hiện không khả dụng.',
    'helpers.rerr.daily_limit':
      'Bạn đã đạt giới hạn hôm nay cho hành động này. Hãy thử lại vào ngày mai.',
    'helpers.rerr.cancelled': 'Bạn đã dừng lần chạy này.',
    'helpers.rerr.email_not_verified': 'Hãy xác nhận địa chỉ email trước, rồi tiếp tục lần chạy.',
    'helpers.rerr.generic':
      'Bước này thất bại. Hãy tiếp tục để thử lại: các bước đã xong được giữ lại.',
    'helpers.rerr.quota_exceeded':
      'Bạn đã dùng hết lượt AI hôm nay. Ngày mai hãy tiếp tục: các bước đã xong được giữ lại.',
    'helpers.rerr.invalid_flow':
      'Luồng này không còn khớp với lần chạy đã lưu. Hãy bắt đầu lần mới.',
    'helpers.rerr.validation_failed':
      'Một agent cần thứ còn thiếu, như hồ sơ của bạn hoặc một tin tuyển dụng.',
    'helpers.fix.title': 'Cần làm gì',
    'helpers.fix.email_not_verified':
      'Mở liên kết chúng tôi đã gửi (gửi lại từ Cài đặt), rồi tiếp tục: các bước đã xong được giữ lại.',
    'helpers.fix.generic':
      'Tiếp tục lần chạy để thử lại: các bước đã xong được giữ lại. Nếu vẫn lỗi, hãy kiểm tra cài đặt của bước này.',
    'helpers.fix.quota_exceeded':
      'Bạn đã dùng hết lượt AI hôm nay; lượt được làm mới lúc nửa đêm UTC. Hãy tiếp tục lần chạy sau đó.',
    'helpers.fix.daily_limit':
      'Hành động này có giới hạn mỗi ngày; giới hạn được làm mới lúc nửa đêm UTC.',
    'helpers.fix.page_unavailable':
      'Không đọc được trang đó; hãy kiểm tra địa chỉ hoặc thử trang khác.',
    'helpers.fix.url_not_allowed': 'Hãy dùng một trang công khai có địa chỉ bắt đầu bằng https://.',
    'helpers.fix.not_connected': 'Hãy kết nối tài khoản trong Studio › Tài khoản, rồi tiếp tục.',
    'helpers.fix.connection_lost':
      'Hãy kết nối lại tài khoản trong Studio › Tài khoản, rồi tiếp tục.',
    'helpers.fix.job_provider_unavailable': 'Trang tuyển dụng đang gặp sự cố; hãy thử lại sau.',
    'helpers.fix.search_unavailable': 'Tìm kiếm web tạm thời không dùng được; hãy thử lại sau.',
    'helpers.fix.web_unavailable': 'Tìm kiếm web tạm thời không dùng được; hãy thử lại sau.',
    'helpers.fix.tools_unavailable':
      'Một công cụ của bước này đang gặp sự cố; xem Studio › Công cụ và thử lại sau.',
    'helpers.fix.tool_off':
      'Một công cụ của bước này đang gặp sự cố; xem Studio › Công cụ và thử lại sau.',
    'helpers.fix.ai_unavailable': 'Dịch vụ AI đang bận hoặc gặp sự cố; hãy thử lại sau vài phút.',
    'helpers.fix.ai_timeout':
      'AI phản hồi quá lâu; hãy thử lại, hoặc đưa ít văn bản hơn cho bước này.',
    'helpers.fix.rate_limited': 'Quá nhiều yêu cầu cùng lúc; hãy đợi một phút rồi tiếp tục.',
    'helpers.fix.too_many_waiting':
      'Hãy để một lần chạy đang chờ kết thúc, hoặc mở một lần trong Hộp thư rồi từ chối.',
    'helpers.fix.no_job': 'Hãy chạy lại quy trình và chọn một tin tuyển dụng.',
    'helpers.fix.validation_failed':
      'Hãy bổ sung phần còn thiếu (hồ sơ của bạn, hoặc tin tuyển dụng khi chạy), rồi chạy lại.',
    'helpers.fix.invalid_flow':
      'Quy trình đã thay đổi từ lần chạy này; hãy bắt đầu một lần chạy mới.',
    'helpers.fix.recipient_not_allowed':
      'Hãy thêm địa chỉ trong Studio › Tài khoản và nhờ chủ địa chỉ xác nhận.',
    'helpers.fix.worker_stopped':
      'Ứng dụng đã khởi động lại trong lúc chạy; hãy tiếp tục: các bước đã xong được giữ lại.',
    'helpers.fix.wake_lost':
      'Ứng dụng đã khởi động lại trong lúc chạy; hãy tiếp tục: các bước đã xong được giữ lại.',
    'helpers.tool.for_each.name': 'Chạy một quy trình cho mỗi mục',
    'helpers.tool.for_each.short': 'Mỗi mục một lần chạy',
    'helpers.tool.find_offers.name': 'Tìm tin tuyển dụng mới',
    'helpers.tool.find_offers.short': 'Tin mới, lưu vào Việc làm',
    'helpers.tool.find_offers.about':
      'Tìm trên trang việc làm, bỏ qua các tin đã lưu trong Việc làm của bạn, và lưu tối đa năm tin mới cùng nội dung đầy đủ. Trả về danh sách, để chuyển cho “Chạy một quy trình cho mỗi mục”. Để trống nếu không có gì mới.',
    'helpers.tool.fit_check.name': 'Kiểm tra độ phù hợp của tôi',
    'helpers.tool.fit_check.short': 'Điểm phù hợp',
    'helpers.tool.fit_check.about':
      'Chạy phân tích độ phù hợp của ứng dụng cho tin tuyển dụng của lần chạy, so với hồ sơ của bạn, cùng bước kiểm tra đã thử nghiệm như trang Độ phù hợp. Trả về điểm, kết luận, điểm mạnh, điểm thiếu và yêu cầu chưa đáp ứng. Cần một tin tuyển dụng; dùng 1 lượt AI (không nếu tin đã có phân tích).',
    'helpers.tool.for_each.about':
      'Nhận một danh sách (như các tin mới) và chạy một quy trình khác cho mỗi mục, tối đa năm, mỗi lần hai. Tin tuyển dụng của mỗi mục trở thành tin của lần chạy đó. Mỗi lần chạy hiện trong mục Lần chạy. Bước này xong khi các lần chạy đã được bắt đầu.',
    'helpers.tool.profile_read.name': 'Đọc hồ sơ của tôi',
    'helpers.tool.profile_read.about':
      'Trả lại phần tóm tắt và kỹ năng trong hồ sơ. Tên, email và số điện thoại của bạn không bao giờ được đưa vào.',
    'helpers.tool.cv_review_latest.name': 'Lần nhận xét CV mới nhất',
    'helpers.tool.cv_review_latest.about':
      'Trả lại điểm của lần nhận xét CV mới nhất và các điểm cần sửa trước.',
    'helpers.tool.letter_draft.about':
      'Viết thư xin việc cho tin tuyển dụng và lưu vào mục Thư. Cần một tin tuyển dụng; dùng 2 lượt AI.',
    'helpers.tool.fit_read.name': 'Đọc mức độ phù hợp',
    'helpers.tool.fit_read.about':
      'Trả lại phân tích mức độ phù hợp đã có cho tin tuyển dụng, không tốn lượt AI mới. Cần một tin tuyển dụng.',
    'helpers.tool.save_note.name': 'Lưu ghi chú',
    'helpers.tool.save_note.about':
      'Lưu một ghi chú vào mục Ghi chú: tiêu đề, nội dung và một đường dẫn (không bắt buộc).',
    'helpers.tool.summarise.name': 'Tóm tắt văn bản',
    'helpers.tool.summarise.about':
      'Tóm tắt một văn bản dài trong vài dòng, kèm các trích dẫn chính. Dùng 1 lượt AI.',
  },
})
