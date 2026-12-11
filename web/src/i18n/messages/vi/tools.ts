import type { tools } from '../tools'

export default {
  'tool.jobs.desc': 'Tin đã lưu và radar',
  'tool.tracker.desc': 'Mọi đơn ứng tuyển, từng bước',
  'tool.cv.desc': 'Hồ sơ, đánh giá và thư',
  'tools.pack.career': 'Sự nghiệp',
  'tools.inputs': 'Nhận',
  'tools.outputs': 'Trả về',
  'tools.optional': 'không bắt buộc',
  'tools.use_flow': 'Dùng trong quy trình',
  'tools.give_agent': 'Giao cho agent',
} satisfies Record<keyof typeof tools, string>
