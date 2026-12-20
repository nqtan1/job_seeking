import type { pipeline } from '../pipeline'

export default {
  'pipeline.applied_toast': 'Đã đánh dấu là đã ứng tuyển',
  'pipeline.added_toast': 'Đã thêm vào mục theo dõi của bạn',
  'pipeline.view': 'Xem trong mục theo dõi',
  'pipeline.add': 'Thêm vào theo dõi',
  'pipeline.applied': 'Tôi đã ứng tuyển',
  'pipeline.apply_site': 'Ứng tuyển trên trang gốc',
} satisfies Record<keyof typeof pipeline, string>
