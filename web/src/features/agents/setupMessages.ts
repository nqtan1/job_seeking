import { useI18n } from '@/i18n'
import { defineMessages } from '@/i18n/define'

const setup = defineMessages({
  en: {
    run_tools: 'Also use these tools when it runs in a flow',
    run_tools_hint:
      'It looks things up before it answers: one more AI call per run. It opens a web page only if you, a search or a research step gave its address.',
    inputs: 'What it takes in',
    inputs_hint: 'Each input can be linked to an earlier step of a flow.',
    answer: 'What it gives back',
    answer_text: 'One text',
    answer_fields: 'Separate fields',
    answer_hint: 'Each field can go to a different step of a flow.',
    add_field: 'Add a field',
    field_name: 'Field name',
    field_type: 'Field type',
    options: 'Choices, separated by commas',
    remove: 'Remove',
    'type.text': 'Text',
    'type.number': 'Number',
    'type.boolean': 'Yes or no',
    'type.choice': 'One of a list',
    'type.list': 'List',
    'problem.blank': 'Give every input and field a name.',
    'problem.twice': 'Two inputs or two fields have the same name.',
    'problem.options': 'A choice needs 2 to 8 different options, 40 characters each at most.',
  },
  fr: {
    run_tools: 'Utiliser aussi ces outils quand il travaille dans un flux',
    run_tools_hint:
      'Il fait ses recherches avant de répondre : un appel IA de plus par exécution. Il n’ouvre une page web que si son adresse vient de vous, d’une recherche ou d’un rapport de recherche.',
    inputs: 'Ce qu’il reçoit',
    inputs_hint: 'Chaque entrée peut être reliée à une étape précédente d’un flux.',
    answer: 'Ce qu’il rend',
    answer_text: 'Un seul texte',
    answer_fields: 'Des champs séparés',
    answer_hint: 'Chaque champ peut aller vers une étape différente d’un flux.',
    add_field: 'Ajouter un champ',
    field_name: 'Nom du champ',
    field_type: 'Type du champ',
    options: 'Choix, séparés par des virgules',
    remove: 'Retirer',
    'type.text': 'Texte',
    'type.number': 'Nombre',
    'type.boolean': 'Oui ou non',
    'type.choice': 'Un choix dans une liste',
    'type.list': 'Liste',
    'problem.blank': 'Donnez un nom à chaque entrée et à chaque champ.',
    'problem.twice': 'Deux entrées ou deux champs portent le même nom.',
    'problem.options': 'Un choix demande 2 à 8 options différentes, de 40 caractères au plus.',
  },
  vi: {
    run_tools: 'Dùng cả các công cụ này khi chạy trong quy trình',
    run_tools_hint:
      'Agent tra cứu trước khi trả lời: thêm một lượt gọi AI mỗi lần chạy. Agent chỉ mở trang web khi địa chỉ đến từ bạn, từ bước tìm kiếm hoặc bước nghiên cứu.',
    inputs: 'Đầu vào',
    inputs_hint: 'Mỗi đầu vào có thể nối với một bước trước đó của quy trình.',
    answer: 'Kết quả trả về',
    answer_text: 'Một văn bản',
    answer_fields: 'Các trường riêng',
    answer_hint: 'Mỗi trường có thể đi tới một bước khác nhau của quy trình.',
    add_field: 'Thêm trường',
    field_name: 'Tên trường',
    field_type: 'Kiểu trường',
    options: 'Các lựa chọn, cách nhau bằng dấu phẩy',
    remove: 'Xóa',
    'type.text': 'Văn bản',
    'type.number': 'Số',
    'type.boolean': 'Có hoặc không',
    'type.choice': 'Một lựa chọn trong danh sách',
    'type.list': 'Danh sách',
    'problem.blank': 'Hãy đặt tên cho mọi đầu vào và mọi trường.',
    'problem.twice': 'Hai đầu vào hoặc hai trường trùng tên.',
    'problem.options':
      'Kiểu lựa chọn cần 2 đến 8 lựa chọn khác nhau, mỗi lựa chọn tối đa 40 ký tự.',
  },
})

/** The words of the Setup tab's tools, inputs and answer (en/fr/vi), loaded with its lazy chunk. */
export function useSetupText() {
  const { lang } = useI18n()
  return (key: keyof (typeof setup)['en']) => setup[lang][key]
}
