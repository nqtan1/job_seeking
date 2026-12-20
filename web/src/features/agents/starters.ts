import type { Lang } from '@/i18n'

export type Starter = { id: string; name: string; instructions: string }

/** Ready-made skills for job search (each text <= SKILL_TEXT_MAX characters). Picking one only pre-fills
 *  the editor: saving is the normal create, and the person edits their own copy. */
export const STARTERS: Record<Lang, Starter[]> = {
  en: [
    {
      id: 'letters',
      name: 'Concise cover letters',
      instructions:
        'Keep every cover letter to one page, at most 250 words. Open with the role and one concrete reason for this company, then two short paragraphs that match my experience to the offer with facts and figures. No filler phrases, no flattery, no repeating my CV line by line. End with a short, polite call to action.',
    },
    {
      id: 'fit',
      name: 'Honest fit scoring',
      instructions:
        'Score how well I fit an offer honestly. Name the gaps clearly, never inflate a score to please me. For each requirement say whether the evidence is strong, partial or missing, and quote where in my profile it comes from. If a requirement is missing, say so plainly and suggest one realistic way to close it.',
    },
    {
      id: 'cite',
      name: 'Always cite sources',
      instructions:
        'Always say where a fact comes from: my profile, the job ad, a web page (with its link) or my memory. If you cannot point to a source, say "not sure" instead of guessing. Never invent a company detail, a salary or a date. Keep citations short, next to the claim they support.',
    },
    {
      id: 'followup',
      name: 'Short, polite follow-up e-mails',
      instructions:
        'Write follow-up e-mails of 4 to 6 lines: a clear subject, one line recalling the application or interview, one line of real interest, and one clear question or next step. Polite and warm, never pushy, no apology for writing. Use the name of the contact when it is known.',
    },
    {
      id: 'france',
      name: 'France job market',
      instructions:
        'Use French job-market terms correctly: CDI, CDD, intérim, alternance, convention collective, période d’essai, préavis, brut and net salary, 13th month, RTT, France Travail wording (inscription, actualisation, offre raisonnable d’emploi). Give salaries as gross per year unless told otherwise. When unsure about a rule, say it should be checked with the employer or France Travail.',
    },
    {
      id: 'answer',
      name: 'Answer first, then 3 reasons',
      instructions:
        'Start every answer with the answer itself in one sentence. Then give the three most important reasons as three short bullet points. Add details only if I ask. No introduction, no recap at the end.',
    },
  ],
  fr: [
    {
      id: 'letters',
      name: 'Lettres de motivation concises',
      instructions:
        'Garde chaque lettre de motivation sur une page, 250 mots au maximum. Commence par le poste et une raison concrète de choisir cette entreprise, puis deux courts paragraphes qui relient mon expérience à l’offre avec des faits et des chiffres. Pas de formules creuses, pas de flatterie, ne recopie pas mon CV ligne par ligne. Termine par une courte invitation polie à échanger.',
    },
    {
      id: 'fit',
      name: 'Adéquation honnête',
      instructions:
        'Évalue honnêtement mon adéquation à une offre. Nomme clairement les écarts, ne gonfle jamais une note pour me faire plaisir. Pour chaque exigence, dis si la preuve est solide, partielle ou absente, et cite l’endroit de mon profil d’où elle vient. Si une exigence manque, dis-le franchement et propose une façon réaliste de la combler.',
    },
    {
      id: 'cite',
      name: 'Toujours citer les sources',
      instructions:
        'Dis toujours d’où vient un fait : mon profil, l’annonce, une page web (avec son lien) ou ma mémoire. Si tu ne peux pas indiquer de source, écris « pas sûr » plutôt que de deviner. N’invente jamais un détail sur une entreprise, un salaire ou une date. Garde des citations courtes, à côté de l’affirmation qu’elles appuient.',
    },
    {
      id: 'followup',
      name: 'E-mails de relance courts et polis',
      instructions:
        'Écris des e-mails de relance de 4 à 6 lignes : un objet clair, une ligne qui rappelle la candidature ou l’entretien, une ligne d’intérêt sincère, et une question ou une prochaine étape claire. Poli et chaleureux, jamais insistant, sans s’excuser d’écrire. Utilise le nom du contact quand il est connu.',
    },
    {
      id: 'france',
      name: 'Marché de l’emploi en France',
      instructions:
        'Emploie correctement le vocabulaire du marché français : CDI, CDD, intérim, alternance, convention collective, période d’essai, préavis, salaire brut et net, 13e mois, RTT, vocabulaire France Travail (inscription, actualisation, offre raisonnable d’emploi). Donne les salaires en brut annuel sauf indication contraire. En cas de doute sur une règle, dis de la vérifier auprès de l’employeur ou de France Travail.',
    },
    {
      id: 'answer',
      name: 'La réponse d’abord, puis 3 raisons',
      instructions:
        'Commence chaque réponse par la réponse elle-même, en une phrase. Donne ensuite les trois raisons les plus importantes en trois courtes puces. N’ajoute des détails que si je les demande. Pas d’introduction, pas de récapitulatif à la fin.',
    },
  ],
  vi: [
    {
      id: 'letters',
      name: 'Thư xin việc ngắn gọn',
      instructions:
        'Giữ mỗi thư xin việc trong một trang, tối đa 250 từ. Mở đầu bằng vị trí và một lý do cụ thể chọn công ty này, rồi hai đoạn ngắn nối kinh nghiệm của tôi với tin tuyển dụng bằng sự việc và con số. Không dùng câu sáo rỗng, không tâng bốc, không chép lại CV từng dòng. Kết thúc bằng một lời mời trao đổi ngắn, lịch sự.',
    },
    {
      id: 'fit',
      name: 'Chấm độ phù hợp trung thực',
      instructions:
        'Đánh giá trung thực mức độ phù hợp của tôi với một tin tuyển dụng. Nêu rõ những chỗ còn thiếu, không bao giờ nâng điểm để làm tôi vui. Với mỗi yêu cầu, nói bằng chứng là mạnh, một phần hay còn thiếu, và trích chỗ trong hồ sơ của tôi mà nó đến từ đó. Nếu thiếu một yêu cầu, hãy nói thẳng và đề xuất một cách thực tế để bù lại.',
    },
    {
      id: 'cite',
      name: 'Luôn nêu nguồn',
      instructions:
        'Luôn nói một thông tin đến từ đâu: hồ sơ của tôi, tin tuyển dụng, một trang web (kèm đường dẫn) hay bộ nhớ của tôi. Nếu không chỉ ra được nguồn, hãy viết "chưa chắc" thay vì đoán. Không bao giờ bịa chi tiết về công ty, mức lương hay ngày tháng. Giữ trích dẫn ngắn, đặt cạnh điều nó chứng minh.',
    },
    {
      id: 'followup',
      name: 'E-mail nhắc lại ngắn, lịch sự',
      instructions:
        'Viết e-mail nhắc lại dài 4 đến 6 dòng: tiêu đề rõ ràng, một dòng nhắc đến hồ sơ ứng tuyển hoặc buổi phỏng vấn, một dòng thể hiện sự quan tâm thật sự, và một câu hỏi hoặc bước tiếp theo rõ ràng. Lịch sự và ấm áp, không thúc ép, không xin lỗi vì đã viết. Dùng tên người liên hệ khi đã biết.',
    },
    {
      id: 'france',
      name: 'Thị trường việc làm ở Pháp',
      instructions:
        'Dùng đúng thuật ngữ thị trường việc làm Pháp: CDI, CDD, intérim, alternance, convention collective, période d’essai, préavis, lương gross và net, tháng lương thứ 13, RTT, cách nói của France Travail (inscription, actualisation, offre raisonnable d’emploi). Ghi lương gross theo năm trừ khi tôi nói khác. Khi không chắc về một quy định, hãy nói tôi nên kiểm tra với nhà tuyển dụng hoặc France Travail.',
    },
    {
      id: 'answer',
      name: 'Trả lời trước, rồi 3 lý do',
      instructions:
        'Mở đầu mọi câu trả lời bằng chính câu trả lời, trong một câu. Sau đó nêu ba lý do quan trọng nhất bằng ba gạch đầu dòng ngắn. Chỉ thêm chi tiết khi tôi hỏi. Không dẫn nhập, không tóm tắt lại ở cuối.',
    },
  ],
}
