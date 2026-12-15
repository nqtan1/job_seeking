import { defineMessages } from '../define'

// The public page (ADR 0044): loaded with its lazy chunk, never in the first bundle.
export const landing = defineMessages({
  en: {
    // also in helpers.ts: the free try shows step events without the Studio catalog
    'landing.hero.example': 'Example run',
    'landing.hero.checker': 'Job red-flag checker',
    'landing.hero.yourself': 'Try it yourself',
    'landing.badge': 'Personal AI assistant',
    'landing.title': 'Your personal assistant researches and automates. You review and decide.',
    'landing.lead':
      'Ask a question, or hand over work that repeats: the AI searches the web, compares and drafts. You check what it produced and stay in charge. Job search comes ready as one pack.',
    'landing.get.scams': 'Spot scam offers',
    'landing.get.scams.text':
      'Unpaid trials, fees, requests for your ID or bank details: flagged before you reply.',
    'landing.get.fit': 'Know your fit before applying',
    'landing.get.fit.text': 'See how your CV matches a job and what to put forward.',
    'landing.get.letters': 'Letters drafted for you',
    'landing.get.letters.text': 'A cover letter for each job, from your CV, ready to edit.',
    'landing.get.results': 'See every step, keep every result',
    'landing.get.results.text':
      'Watch each run as it happens and find everything again in Results.',
    'landing.try.ai': 'Answer written by AI. It can be wrong.',
    'landing.try.private':
      'What you paste is used only for this answer and is not stored on our servers.',
    'landing.try.busy': 'Busy right now, try again in a minute.',
    'landing.try': 'Try it free',
    'landing.sign_in': 'Sign in',
    'landing.sign_up': 'Sign up free',
    'landing.how.title': 'How it works',
    'landing.how.1.title': 'Say what you need',
    'landing.how.1.text':
      'Ask the Assistant, or set up an agent or a flow. Looking for a job? Add your CV once.',
    'landing.how.2.title': 'Agents and flows work for you',
    'landing.how.2.text':
      'The Assistant and your agents search, compare and draft. In chat, anything that writes or sends waits for your OK; a flow does the steps you gave it.',
    'landing.how.3.title': 'You see every step and keep the results',
    'landing.how.3.text': 'Follow each run in the Live view and keep what matters in Results.',
    'landing.get.ask': 'Research by asking',
    'landing.get.ask.text':
      'Ask a question and the Assistant searches the web. Or get a research report that cites its sources.',
    'landing.get.automate': 'Automate what repeats',
    'landing.get.automate.text':
      'Build agents and flows, then run them when you like or on a schedule.',
    'landing.get.decide': 'You decide',
    'landing.get.decide.text':
      'Review a report before it goes further: approve, edit or reject it, and rate it for next time. In chat, nothing is written until you confirm.',
    'landing.pack.title': 'One pack: job search',
    'landing.get.title': 'What you get',
    'landing.try.title': 'Try it free',
    'landing.try.lead':
      'Paste a job ad, or keep the sample: the Job red-flag checker reads it and tells you what to watch out for.',
    'landing.try.label': 'Job ad',
    'landing.try.sample':
      'Sales Ninja wanted! Join our fast-growing family. Unpaid trial week, then commission only (earn up to €10,000 a month!). No experience needed, but you must be available 7 days a week and start tomorrow. Send a copy of your ID and your bank details to apply.',
    'landing.try.run': 'Run it',
    'landing.try.recorded': 'Recorded example',
    'landing.try.full': 'The free try is full for today. Here is a recorded example instead.',
    'landing.try.failed':
      'The free try is not available right now. Here is a recorded example instead.',
    'landing.try.used':
      'You already used your free try in this browser. Here is a recorded example.',
    'landing.try.risk': 'Risk level',
    'landing.try.risk.low': 'Low',
    'landing.try.risk.medium': 'Medium',
    'landing.try.risk.high': 'High',
    'landing.try.signs': 'Warning signs',
    'landing.try.none': 'No warning signs found.',
    'landing.try.save': 'Save this result: sign up',
    'landing.try.rec.1': 'Unpaid trial week, then commission only: no guaranteed pay.',
    'landing.try.rec.2': 'Asks for your ID and bank details before any interview.',
    'landing.try.rec.3': 'Pressure wording: start tomorrow, available 7 days a week.',
    'landing.saved.title': 'Save your first result',
    'landing.saved.text': 'The red-flag check you ran before signing up can be kept as a note.',
    'landing.saved.save': 'Save as a note',
    'landing.saved.dismiss': 'No thanks',
    'landing.saved.note': 'Free try: job red-flag check',
    'landing.saved.done': 'Saved in your notes.',
    'landing.try.limit':
      'Free try: 1 run, no account needed. Sign up free to keep the result and run it again.',
    'landing.privacy':
      'Your data stays yours: never used to train AI models, export or delete it anytime.',
  },
  fr: {
    'landing.hero.example': 'Exemple d’exécution',
    'landing.hero.checker': 'Détecteur de signaux d’alerte',
    'landing.hero.yourself': 'Essayez vous-même',
    'landing.badge': 'Assistant IA personnel',
    'landing.title': 'Votre assistant personnel recherche et automatise. Vous vérifiez et décidez.',
    'landing.lead':
      'Posez une question, ou confiez les tâches répétitives : l’IA cherche sur le web, compare et rédige. Vous vérifiez le résultat et gardez la main. La recherche d’emploi est fournie comme un premier pack.',
    'landing.get.scams': 'Repérez les offres frauduleuses',
    'landing.get.scams.text':
      'Essai non payé, frais, demande de pièce d’identité ou de RIB : signalés avant que vous répondiez.',
    'landing.get.fit': 'Votre adéquation avant de postuler',
    'landing.get.fit.text':
      'Voyez comment votre CV correspond à une offre et quoi mettre en avant.',
    'landing.get.letters': 'Des lettres rédigées pour vous',
    'landing.get.letters.text':
      'Une lettre de motivation par offre, à partir de votre CV, prête à modifier.',
    'landing.get.results': 'Chaque étape visible, chaque résultat gardé',
    'landing.get.results.text':
      'Suivez chaque exécution en direct et retrouvez tout dans Résultats.',
    'landing.try.ai': 'Réponse rédigée par une IA. Elle peut se tromper.',
    'landing.try.private':
      'Ce que vous collez sert uniquement à cette réponse et n’est pas stocké sur nos serveurs.',
    'landing.try.busy': 'Trop de demandes pour le moment, réessayez dans une minute.',
    'landing.try': 'Essayer gratuitement',
    'landing.sign_in': 'Se connecter',
    'landing.sign_up': 'S’inscrire gratuitement',
    'landing.how.title': 'Comment ça marche',
    'landing.how.1.title': 'Dites ce qu’il vous faut',
    'landing.how.1.text':
      'Demandez à l’Assistant, ou créez un agent ou un flux. En recherche d’emploi ? Ajoutez votre CV une fois.',
    'landing.how.2.title': 'Les agents et les flux travaillent pour vous',
    'landing.how.2.text':
      'L’Assistant et vos agents cherchent, comparent et rédigent. Dans le chat, tout ce qui écrit ou envoie attend votre accord ; un flux exécute les étapes que vous lui avez données.',
    'landing.how.3.title': 'Vous voyez chaque étape et gardez les résultats',
    'landing.how.3.text':
      'Suivez chaque exécution dans le Suivi en direct et gardez l’essentiel dans Résultats.',
    'landing.get.ask': 'Une recherche en demandant',
    'landing.get.ask.text':
      'Posez une question : l’Assistant cherche sur le web. Ou obtenez un rapport de recherche qui cite ses sources.',
    'landing.get.automate': 'Automatisez le répétitif',
    'landing.get.automate.text':
      'Créez des agents et des flux, lancez-les quand vous voulez ou à heures fixes.',
    'landing.get.decide': 'Vous décidez',
    'landing.get.decide.text':
      'Relisez un rapport avant qu’il aille plus loin : approuvez, modifiez ou rejetez, puis notez-le pour la suite. Dans la discussion, rien n’est écrit sans votre confirmation.',
    'landing.pack.title': 'Un pack : la recherche d’emploi',
    'landing.get.title': 'Ce que vous obtenez',
    'landing.try.title': 'Essayer gratuitement',
    'landing.try.lead':
      'Collez une offre, ou gardez l’exemple : le Détecteur de signaux d’alerte la lit et vous dit à quoi faire attention.',
    'landing.try.label': 'Offre d’emploi',
    'landing.try.sample':
      'Recherche Ninja de la vente ! Rejoignez notre famille en pleine croissance. Semaine d’essai non payée, puis rémunération à la commission uniquement (jusqu’à 10 000 € par mois !). Aucune expérience requise, mais vous devez être disponible 7 jours sur 7 et commencer demain. Envoyez une copie de votre pièce d’identité et votre RIB pour postuler.',
    'landing.try.run': 'Lancer',
    'landing.try.recorded': 'Exemple enregistré',
    'landing.try.full':
      'L’essai gratuit est complet pour aujourd’hui. Voici un exemple enregistré.',
    'landing.try.failed':
      'L’essai gratuit n’est pas disponible pour le moment. Voici un exemple enregistré.',
    'landing.try.used':
      'Vous avez déjà utilisé votre essai gratuit dans ce navigateur. Voici un exemple enregistré.',
    'landing.try.risk': 'Niveau de risque',
    'landing.try.risk.low': 'Faible',
    'landing.try.risk.medium': 'Moyen',
    'landing.try.risk.high': 'Élevé',
    'landing.try.signs': 'Signaux d’alerte',
    'landing.try.none': 'Aucun signal d’alerte trouvé.',
    'landing.try.save': 'Garder ce résultat : s’inscrire',
    'landing.try.rec.1':
      'Semaine d’essai non payée, puis commission seulement : aucun salaire garanti.',
    'landing.try.rec.2': 'Demande votre pièce d’identité et votre RIB avant tout entretien.',
    'landing.try.rec.3': 'Formulation pressante : commencer demain, disponible 7 jours sur 7.',
    'landing.saved.title': 'Gardez votre premier résultat',
    'landing.saved.text':
      'La vérification faite avant votre inscription peut être gardée comme note.',
    'landing.saved.save': 'Garder comme note',
    'landing.saved.dismiss': 'Non merci',
    'landing.saved.note': 'Essai gratuit : signaux d’alerte d’une offre',
    'landing.saved.done': 'Gardé dans vos notes.',
    'landing.try.limit':
      'Essai gratuit : 1 exécution, sans compte. Inscrivez-vous gratuitement pour garder le résultat et le relancer.',
    'landing.privacy':
      'Vos données restent les vôtres : jamais utilisées pour entraîner l’IA, exportables ou supprimables à tout moment.',
  },
  vi: {
    'landing.hero.example': 'Ví dụ một lần chạy',
    'landing.hero.checker': 'Dò dấu hiệu cảnh báo',
    'landing.hero.yourself': 'Tự thử ngay',
    'landing.badge': 'Trợ lý AI cá nhân',
    'landing.title': 'Trợ lý cá nhân của bạn tìm hiểu và tự động hóa. Bạn xem lại và quyết định.',
    'landing.lead':
      'Đặt câu hỏi, hoặc giao những việc lặp đi lặp lại: AI tìm trên web, so sánh và soạn thảo. Bạn kiểm tra kết quả và luôn là người quyết định. Tìm việc là một gói có sẵn.',
    'landing.get.scams': 'Nhận ra tin lừa đảo',
    'landing.get.scams.text':
      'Thử việc không lương, đòi phí, đòi giấy tờ tùy thân hay tài khoản ngân hàng: được cảnh báo trước khi bạn trả lời.',
    'landing.get.fit': 'Biết mức phù hợp trước khi ứng tuyển',
    'landing.get.fit.text':
      'Xem CV của bạn khớp với tin tuyển dụng đến đâu và nên nhấn mạnh điều gì.',
    'landing.get.letters': 'Thư xin việc soạn sẵn',
    'landing.get.letters.text':
      'Mỗi tin một thư xin việc, dựa trên CV của bạn, sẵn sàng để chỉnh sửa.',
    'landing.get.results': 'Thấy từng bước, giữ mọi kết quả',
    'landing.get.results.text':
      'Theo dõi từng lần chạy ngay khi diễn ra và tìm lại mọi thứ trong Kết quả.',
    'landing.try.ai': 'Câu trả lời do AI viết. AI có thể sai.',
    'landing.try.private':
      'Nội dung bạn dán chỉ dùng cho câu trả lời này và không được lưu trên máy chủ của chúng tôi.',
    'landing.try.busy': 'Hệ thống đang bận, vui lòng thử lại sau một phút.',
    'landing.try': 'Dùng thử miễn phí',
    'landing.sign_in': 'Đăng nhập',
    'landing.sign_up': 'Đăng ký miễn phí',
    'landing.how.title': 'Cách hoạt động',
    'landing.how.1.title': 'Nói điều bạn cần',
    'landing.how.1.text':
      'Hỏi Trợ lý, hoặc tạo một agent hay quy trình. Đang tìm việc? Tải CV lên một lần.',
    'landing.how.2.title': 'Agent và quy trình làm việc cho bạn',
    'landing.how.2.text':
      'Trợ lý và các agent của bạn tìm kiếm, so sánh và soạn thảo. Trong khung chat, mọi việc ghi hoặc gửi đều chờ bạn đồng ý; quy trình thực hiện các bước bạn đã đặt.',
    'landing.how.3.title': 'Bạn thấy từng bước và giữ kết quả',
    'landing.how.3.text':
      'Theo dõi từng lần chạy trong Theo dõi trực tiếp và giữ những gì quan trọng trong Kết quả.',
    'landing.get.ask': 'Hỏi để tìm hiểu',
    'landing.get.ask.text':
      'Đặt câu hỏi, Trợ lý tìm trên web. Hoặc nhận báo cáo nghiên cứu có trích dẫn nguồn.',
    'landing.get.automate': 'Tự động hóa việc lặp lại',
    'landing.get.automate.text': 'Tạo agent và quy trình, rồi chạy khi bạn muốn hoặc theo lịch.',
    'landing.get.decide': 'Bạn quyết định',
    'landing.get.decide.text':
      'Duyệt báo cáo trước khi đi tiếp: duyệt, sửa hoặc từ chối, rồi chấm điểm cho lần sau. Khi trò chuyện, không gì được ghi khi bạn chưa xác nhận.',
    'landing.pack.title': 'Một gói: tìm việc',
    'landing.get.title': 'Bạn nhận được gì',
    'landing.try.title': 'Dùng thử miễn phí',
    'landing.try.lead':
      'Dán một tin tuyển dụng, hoặc giữ mẫu sẵn có: agent Dò dấu hiệu cảnh báo sẽ đọc và cho bạn biết cần lưu ý gì.',
    'landing.try.label': 'Tin tuyển dụng',
    'landing.try.sample':
      'Tuyển "Ninja bán hàng"! Gia nhập gia đình đang phát triển nhanh của chúng tôi. Tuần thử việc không lương, sau đó chỉ hưởng hoa hồng (lên đến 10.000 € mỗi tháng!). Không cần kinh nghiệm, nhưng phải làm 7 ngày một tuần và bắt đầu ngay ngày mai. Gửi bản sao giấy tờ tùy thân và thông tin tài khoản ngân hàng để ứng tuyển.',
    'landing.try.run': 'Chạy',
    'landing.try.recorded': 'Ví dụ đã ghi lại',
    'landing.try.full': 'Lượt dùng thử miễn phí hôm nay đã hết. Đây là một ví dụ đã ghi lại.',
    'landing.try.failed': 'Hiện chưa dùng thử được. Đây là một ví dụ đã ghi lại.',
    'landing.try.used':
      'Bạn đã dùng lượt thử miễn phí trên trình duyệt này. Đây là một ví dụ đã ghi lại.',
    'landing.try.risk': 'Mức rủi ro',
    'landing.try.risk.low': 'Thấp',
    'landing.try.risk.medium': 'Trung bình',
    'landing.try.risk.high': 'Cao',
    'landing.try.signs': 'Dấu hiệu cảnh báo',
    'landing.try.none': 'Không thấy dấu hiệu cảnh báo nào.',
    'landing.try.save': 'Lưu kết quả này: đăng ký',
    'landing.try.rec.1':
      'Tuần thử việc không lương, sau đó chỉ có hoa hồng: không có lương cố định.',
    'landing.try.rec.2': 'Đòi giấy tờ tùy thân và tài khoản ngân hàng trước cả phỏng vấn.',
    'landing.try.rec.3': 'Lời lẽ gây áp lực: bắt đầu ngay ngày mai, làm 7 ngày một tuần.',
    'landing.saved.title': 'Lưu kết quả đầu tiên của bạn',
    'landing.saved.text':
      'Kết quả kiểm tra bạn chạy trước khi đăng ký có thể được lưu thành ghi chú.',
    'landing.saved.save': 'Lưu thành ghi chú',
    'landing.saved.dismiss': 'Không, cảm ơn',
    'landing.saved.note': 'Dùng thử: dấu hiệu cảnh báo của tin tuyển dụng',
    'landing.saved.done': 'Đã lưu vào ghi chú.',
    'landing.try.limit':
      'Dùng thử miễn phí: 1 lần chạy, không cần tài khoản. Đăng ký miễn phí để giữ kết quả và chạy lại.',
    'landing.privacy':
      'Dữ liệu luôn thuộc về bạn: không bao giờ dùng để huấn luyện AI, xuất hoặc xóa bất cứ lúc nào.',
  },
})
