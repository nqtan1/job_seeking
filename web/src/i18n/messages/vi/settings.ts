import { APP_NAME } from '@/lib/brand'
import type { settings } from '../settings'

export default {
  'settings.title': 'Cài đặt',
  'settings.description': 'Tài khoản của bạn, dữ liệu của bạn.',
  'settings.denied': 'Chúng tôi không thể xác nhận đây là bạn nên chưa có gì được thực hiện.',
  'settings.account': 'Tài khoản',
  'settings.sec.account': 'Tài khoản và đăng nhập',
  'settings.sec.assistant': 'Trợ lý',
  'settings.sec.privacy': 'Quyền riêng tư và dữ liệu',
  'settings.signed_in_as': 'Đăng nhập với {email}',
  'settings.plan': 'Gói',
  'settings.free': 'Miễn phí',
  'settings.plan_hint': 'Các gói trả phí sắp ra mắt.',
  'settings.rem.title': 'Nhắc việc qua e-mail',
  'settings.memory.title': 'Ghi nhớ',
  'settings.memory.desc':
    'Trợ lý và các agent bạn cho phép sẽ dùng chúng. Không bao giờ hiển thị cho người khác.',
  'settings.memory.empty': 'Chưa có gì. Hãy nhờ trợ lý ghi nhớ một điều, hoặc thêm vào bên dưới.',
  'settings.memory.add_label': 'Thêm một mục',
  'settings.memory.add': 'Thêm',
  'settings.memory.save': 'Lưu',
  'settings.memory.cancel': 'Hủy',
  'settings.memory.edit_aria': 'Sửa “{text}”',
  'settings.memory.delete': 'Xóa',
  'settings.rem.desc':
    'Một e-mail ngắn vào buổi sáng khi một đơn ứng tuyển một tuần chưa có phản hồi, hoặc buổi phỏng vấn còn 3 ngày hay 1 ngày nữa. Không gì khác, và không bao giờ quảng cáo.',
  'settings.rem.send': 'Gửi nhắc việc cho tôi',
  'settings.rem.goal':
    'Mục tiêu thứ Hai: nhắc 3 đơn ứng tuyển chất lượng mỗi tuần (không chuỗi ngày, không áp lực)',
  'settings.ai.title': 'Hoạt động AI',
  'settings.ai.desc':
    'Khi bạn dùng AI (đọc CV, đánh giá mức phù hợp, thư, trợ lý), văn bản cần thiết chỉ được gửi cho nhà cung cấp AI cho yêu cầu đó. Bên dưới là các lần gọi gần nhất của bạn: những gì đã dùng, không bao giờ là văn bản của bạn.',
  'settings.ai.none': 'Chưa có lần gọi AI nào.',
  'settings.ai.failed': ' (thất bại)',
  'settings.ai.row': '{when} · {tokens} token',
  'settings.export.title': 'Xuất dữ liệu của bạn',
  'settings.export.desc':
    'Một tệp ZIP chứa hồ sơ, tin tuyển dụng, thư và đơn ứng tuyển của bạn. Liên kết sẽ hết hạn nên hãy tải ngay.',
  'settings.export.preparing': 'Đang chuẩn bị bản xuất…',
  'settings.export.request': 'Yêu cầu xuất dữ liệu',
  'settings.export.failed': 'Xuất dữ liệu thất bại. Vui lòng thử lại.',
  'settings.export.download': 'Tải bản xuất của bạn (ZIP)',
  'settings.sessions.title': 'Đăng xuất khỏi mọi thiết bị',
  'settings.sessions.desc':
    'Kết thúc mọi phiên của tài khoản, kể cả phiên này. Các thiết bị khác bị đăng xuất ngay lập tức.',
  'settings.sessions.button': 'Đăng xuất ở mọi nơi',
  'settings.delete.title': 'Xóa tài khoản của bạn',
  'settings.delete.desc':
    'Xóa vĩnh viễn hồ sơ, tin tuyển dụng, thư, đơn ứng tuyển, tệp và thông tin đăng nhập của bạn. Không thể hoàn tác.',
  'settings.delete.confirm': 'Gõ {word} để xác nhận',
  'settings.delete.deleting': 'Đang xóa…',
  'settings.delete.button': 'Xóa tài khoản của tôi',
  'analytics.label': 'Thống kê sử dụng',
  'analytics.ask': `Giúp chúng tôi cải thiện ${APP_NAME} bằng thống kê sử dụng ẩn danh?`,
  'analytics.more': 'Tìm hiểu thêm',
  'analytics.accept': 'Đồng ý',
  'analytics.decline': 'Không, cảm ơn',
  'analytics.desc':
    'Số liệu ẩn danh về các bước bạn dùng (ví dụ “đã tạo thư”), không bao giờ có nội dung của bạn. Gửi tới PostHog tại EU.',
  'analytics.share': 'Chia sẻ thống kê sử dụng ẩn danh',
} satisfies Record<keyof typeof settings, string>
