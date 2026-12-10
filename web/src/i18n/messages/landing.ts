import { defineMessages } from '../define'

// The public page (ADR 0044): loaded with its lazy chunk, never in the first bundle.
export const landing = defineMessages({
  en: {
    // also in helpers.ts: the free try shows step events without the Studio catalog
    'landing.hero.example': 'Example run',
    'landing.hero.checker': 'Job red-flag checker',
    'landing.hero.yourself': 'Try it yourself',
    'landing.badge': 'Personal assistant · job search first',
    'landing.title': 'Your personal assistant, starting with your job search.',
    'landing.lead':
      'Spot scam offers, know your fit before you apply, get letters drafted for you and keep track of every application. You stay in charge: nothing is sent without your OK.',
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
    'landing.how.1.title': 'Add your CV and jobs',
    'landing.how.1.text': 'Upload your CV once, then add jobs or let a search find them.',
    'landing.how.2.title': 'Agents and flows work for you',
    'landing.how.2.text':
      'The Assistant and your agents search, compare and draft. Anything that writes or sends waits for your OK.',
    'landing.how.3.title': 'You see every step and keep the results',
    'landing.how.3.text': 'Follow each run in the Live view and keep what matters in Results.',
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
    'landing.privacy_link': 'Privacy policy',
  },
  fr: {
    'landing.hero.example': 'Exemple d’exécution',
    'landing.hero.checker': 'Détecteur de signaux d’alerte',
    'landing.hero.yourself': 'Essayez vous-même',
    'landing.badge': 'Assistant personnel · la recherche d’emploi d’abord',
    'landing.title': 'Votre assistant personnel, en commençant par votre recherche d’emploi.',
    'landing.lead':
      'Repérez les offres frauduleuses, connaissez votre adéquation avant de postuler, recevez des lettres déjà rédigées et suivez chaque candidature. Vous gardez la main : rien n’est envoyé sans votre accord.',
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
    'landing.how.1.title': 'Ajoutez votre CV et des offres',
    'landing.how.1.text':
      'Déposez votre CV une fois, puis ajoutez des offres ou laissez une recherche les trouver.',
    'landing.how.2.title': 'Les agents et les flux travaillent pour vous',
    'landing.how.2.text':
      'L’Assistant et vos agents cherchent, comparent et rédigent. Tout ce qui écrit ou envoie attend votre accord.',
    'landing.how.3.title': 'Vous voyez chaque étape et gardez les résultats',
    'landing.how.3.text':
      'Suivez chaque exécution dans le Suivi en direct et gardez l’essentiel dans Résultats.',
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
    'landing.privacy_link': 'Politique de confidentialité',
  },
  vi: {
    'landing.hero.example': 'Ví dụ một lần chạy',
    'landing.hero.checker': 'Dò dấu hiệu cảnh báo',
    'landing.hero.yourself': 'Tự thử ngay',
    'landing.badge': 'Trợ lý cá nhân · bắt đầu với tìm việc',
    'landing.title': 'Trợ lý cá nhân của bạn, bắt đầu với việc tìm việc.',
    'landing.lead':
      'Nhận ra tin tuyển dụng lừa đảo, biết mức phù hợp trước khi ứng tuyển, có thư xin việc soạn sẵn và theo dõi mọi hồ sơ ứng tuyển. Bạn luôn là người quyết định: không gì được gửi khi chưa có sự đồng ý của bạn.',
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
    'landing.how.1.title': 'Thêm CV và tin tuyển dụng',
    'landing.how.1.text': 'Tải CV lên một lần, rồi thêm tin tuyển dụng hoặc để tìm kiếm tự tìm.',
    'landing.how.2.title': 'Agent và quy trình làm việc cho bạn',
    'landing.how.2.text':
      'Trợ lý và các agent của bạn tìm kiếm, so sánh và soạn thảo. Mọi việc ghi hoặc gửi đều chờ bạn đồng ý.',
    'landing.how.3.title': 'Bạn thấy từng bước và giữ kết quả',
    'landing.how.3.text':
      'Theo dõi từng lần chạy trong Theo dõi trực tiếp và giữ những gì quan trọng trong Kết quả.',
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
    'landing.privacy_link': 'Chính sách bảo mật',
  },
})
