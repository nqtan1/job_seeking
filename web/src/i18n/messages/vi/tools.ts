import type { tools } from '../tools'

export default {
  'tool.jobs.desc': 'Tin đã lưu và radar',
  'tool.tracker.desc': 'Mọi đơn ứng tuyển, từng bước',
  'tool.cv.desc': 'Hồ sơ, đánh giá và thư',
  'tools.search': 'Tìm công cụ',
  'tools.none': 'Không tìm thấy công cụ',
  'tools.pack.career': 'Sự nghiệp',
  'tools.pack.web': 'Web',
  'tools.pack.messages': 'Tin nhắn',
  'tools.ai': 'AI',
  'tools.cap': '{count}/ngày',
  'tools.outside': 'Gửi ra ngoài',
  'tools.inputs': 'Nhận',
  'tools.outputs': 'Trả về',
  'tools.optional': 'không bắt buộc',
  'tools.use_flow': 'Dùng trong quy trình',
  'tools.give_agent': 'Giao cho agent',
} satisfies Record<keyof typeof tools, string>
