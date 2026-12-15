import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bot,
  ChevronLeft,
  ChevronRight,
  Clock,
  HelpCircle,
  Newspaper,
  ShieldAlert,
  Sparkles,
  Target,
  X,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';

interface DetailModalContent {
  badge: string;
  title: string;
  summary: string;
  example?: string;
  steps?: string[];
  note?: string;
}

const PIPELINE_STEPS: (DetailModalContent & {
  num: string;
  icon: React.ReactNode;
  shortPoints: string[];
})[] = [
  {
    num: '01',
    badge: 'Bước 1 / 4',
    title: 'Kiểm tra điều kiện',
    icon: <Clock className="w-4 h-4 text-terminal-accent" />,
    shortPoints: ['Đúng khung giờ VN', '0 lệnh đang mở', 'Không vướng News Guard'],
    summary:
      'Trước khi phân tích thị trường, Bot kiểm tra 4 chốt chặn an toàn để đảm bảo không bao giờ vào lệnh sai giờ, nhồi lệnh hay dính tin bão.',
    steps: [
      'Kiểm tra giờ hiện tại (UTC+7) có nằm trong khung ca trực của Bot hay không.',
      'Kiểm tra Bot hiện có đang giữ lệnh mở nào trên Exness không (mỗi Bot tối đa 1 lệnh).',
      'Kiểm tra tổng lỗ đã đóng trong ngày có vượt giới hạn Daily Max Loss (-10%) không.',
      'Kiểm tra lịch kinh tế ForexFactory: nếu sắp có tin Đỏ (High Impact) trong ±15 phút → tạm dừng.',
    ],
    example:
      'Ví dụ: Lúc 19:20 VN, Mỹ sắp công bố CPI lúc 19:30 (tin Đỏ). Bot #4 đang trong ca (19–23h) nhưng News Guard sẽ tự động khóa mở lệnh từ 19:15 đến 19:45 để tránh giãn spread.',
  },
  {
    num: '02',
    badge: 'Bước 2 / 4',
    title: 'Dữ liệu Real-Time',
    icon: <Newspaper className="w-4 h-4 text-sky-400" />,
    shortPoints: ['13 nguồn tin (kéo mỗi 4p)', 'Nến đóng cửa từ Exness MT5', 'Gemini Event-Driven + Funding'],
    summary:
      'Quét 9 thị trường mở (đã loại USD/JPY khỏi AUTO) bằng nến 15m/1h Real-Time trực tiếp từ Exness MT5 (chỉ tính trên nến đã đóng & tròn khung) kết hợp 13 nguồn tin lớn.',
    steps: [
      'Kéo tin mỗi 4 phút từ 13 nguồn lớn (lọc tin rác bằng regex, tự giãn 20p nếu nguồn nào gặp 429).',
      'Gemini (gemini-3.1-flash-lite) chạy Event-Driven: có bài báo mới chấm lại sau 4 phút, không có tin mới giữ cache 30 phút; có gắn độ tuổi bài báo & trọng số thích ứng nguồn tin.',
      'Lấy nến 15m/1h trực tiếp từ Exness MT5 (mt5.copy_rates_from_pos) — chỉ tính chỉ báo trên nến đã ĐÓNG CỬA để chống Repaint; riêng Crypto lấy thêm Binance Futures Funding Rate miễn phí.',
    ],
    note: 'Nếu Gemini tạm quá tải (503/429), hệ thống tự hạ về Lexicon Engine nên Bot không bao giờ bị treo.',
  },
  {
    num: '03',
    badge: 'Bước 3 / 4',
    title: '2 Chế độ Chiến lược',
    icon: <Sparkles className="w-4 h-4 text-terminal-accent" />,
    shortPoints: ['HYBRID_NEWS (B1, B2, B5)', 'MOMENTUM_BREAKOUT (B3, B4)', 'Chống đuổi RSI & Funding'],
    summary:
      'Mỗi Bot chạy 1 trong 2 chiến lược độc lập: HYBRID_NEWS (70% AI + 30% TA + 1H MTF) hoặc MOMENTUM_BREAKOUT (Donchian 20 + ADX ≥ 22 + Volume, AI chỉ giữ quyền phủ quyết).',
    steps: [
      'HYBRID_NEWS: Điểm Tổng = 0.70 × AI + 0.30 × TA + Bối cảnh 1H (+10/-15). Bắt buộc |Tổng| ≥ 24, |AI| ≥ 15, cùng chiều AI–TA, thuận Elder Impulse, ≥ 1 bài tin trực tiếp 24h.',
      'Chống Đuổi giá (Anti-Chasing RSI): Cấm BUY khi RSI > 72, cấm SELL khi RSI < 30. Riêng Crypto cấm BUY khi Funding ≥ +0.05%/8h, cấm SELL khi ≤ -0.05%/8h.',
      'MOMENTUM_BREAKOUT (Bot #3, #4): Nến 15m đã đóng phá Donchian(20), thân ≥ 0.45×ATR, ADX ≥ 22, Volume ≥ 1.2×, TA ≥ ±50, 1H không ngược chiều, và AI không phản đối mạnh (±25).',
      'Shadow Lab chạy ngầm song song 5 thị trường (0 tốn thêm Gemini) để đo độ chuẩn nguồn tin nhanh gấp 5 lần.',
    ],
    example:
      'Ví dụ: XAG/USD có AI = -65 (25 bài FXStreet báo Fed diều hâu) và TA = -95 (EMA9 < EMA21, MACD âm giảm, RSI 41.7) → Điểm Tổng = -74.0 → SELL XAG/USD chạm trọn TP +$114.20.',
  },
  {
    num: '04',
    badge: 'Bước 4 / 4',
    title: 'Khớp Exness MT5',
    icon: <Bot className="w-4 h-4 text-terminal-up" />,
    shortPoints: ['SL/TP neo giá Live MT5', 'Bỏ sàn 0.25% cho Forex', 'SL Cooldown 60p • Trailing 5s'],
    summary:
      'Neo SL/TP trực tiếp theo giá live ask/bid trên Exness MT5 (chặn lệch SL < 80%), đo rủi ro thật qua order_calc_profit() và theo dõi Trailing 2 nấc mỗi 5 giây.',
    steps: [
      'Forex (EUR/USD, GBP/USD): SL = max(1.5×ATR, 0.05% giá), TP = 2.2×ATR (R:R = 1:1.47) — bỏ sàn 0.25% để tránh chết TIME_STOP.',
      'Hàng hóa / Crypto / Chỉ số: SL = max(1.5×ATR, 0.25% giá), TP = 2.5×ATR (R:R = 1:1.67).',
      'SL Cooldown 60 phút: Mã vừa dính SL lỗ sẽ tạm nghỉ 60p trên toàn hệ thống, không bắn liên thanh.',
      'Trailing 2 nấc quét mỗi 5 giây (≥55% TP khóa +15% TP; ≥75% TP khóa +45% TP) + lưu 5 link bài báo gốc vào Hồ sơ lệnh.',
    ],
  },
];

const TA_INDICATORS: (DetailModalContent & {
  name: string;
  up: string;
  down: string;
  weight: string;
})[] = [
  {
    badge: 'Chỉ báo xu hướng ngắn hạn',
    name: 'EMA 9 vs EMA 21',
    title: 'EMA 9 vs EMA 21 (±30 điểm)',
    up: 'EMA 9 > EMA 21',
    down: 'EMA 9 < EMA 21',
    weight: '±30',
    summary:
      'Đường trung bình lũy thừa (EMA) phản ánh tốc độ di chuyển giá gần nhất. Khi đường nhanh (EMA 9) nằm trên đường chậm (EMA 21) nghĩa là lực mua ngắn hạn đang chiếm ưu thế.',
    steps: [
      'EMA 9 > EMA 21 → Cộng +30 điểm (xu hướng ngắn hạn tăng).',
      'EMA 9 < EMA 21 → Trừ -30 điểm (xu hướng ngắn hạn giảm).',
    ],
    example: 'Nếu giá Dầu vừa có chuỗi nến xanh kéo EMA 9 cắt lên trên EMA 21 trên khung 15m, chỉ báo lập tức cộng +30 điểm xác nhận đà tăng.',
  },
  {
    badge: 'Chỉ báo xu hướng trung hạn',
    name: 'Giá vs EMA 50',
    title: 'Giá đóng cửa vs EMA 50 (±20 điểm)',
    up: 'Giá trên EMA 50',
    down: 'Giá dưới EMA 50',
    weight: '±20',
    summary:
      'EMA 50 đóng vai trò như "đường ranh giới xu hướng trung hạn". Đứng trên EMA 50 là thị trường khỏe, đứng dưới là áp lực bán vẫn đè nặng.',
    steps: [
      'Giá hiện tại > EMA 50 → Cộng +20 điểm.',
      'Giá hiện tại < EMA 50 → Trừ -20 điểm.',
    ],
    example: 'Giúp tránh việc bắt đáy quá sớm khi giá chỉ hồi nhẹ 1–2 cây nến nhưng vẫn nằm sâu dưới đường EMA 50.',
  },
  {
    badge: 'Chỉ báo động lượng',
    name: 'MACD (12, 26, 9)',
    title: 'MACD Histogram (±25 điểm)',
    up: 'Histogram dương',
    down: 'Histogram âm',
    weight: '±25',
    summary:
      'MACD đo lực đẩy (momentum) của sóng giá. Histogram mở rộng cho thấy xu hướng đang tăng tốc chứ không bị hụt hơi.',
    steps: [
      'Histogram > 0 và đang tăng so với nến trước → Cộng +25 điểm.',
      'Histogram > 0 nhưng đang thu hẹp → Cộng +12 điểm.',
      'Histogram < 0 và đang giảm sâu hơn → Trừ -25 điểm.',
      'Histogram < 0 nhưng đang hồi lên → Trừ -12 điểm.',
    ],
  },
  {
    badge: 'Chỉ báo quá mua / quá bán',
    name: 'RSI (14)',
    title: 'Chỉ số sức mạnh tương đối RSI 14 (±20 / ±15 điểm)',
    up: 'Vùng 52–68 / < 25',
    down: 'Vùng 32–48 / > 75',
    weight: '±20',
    summary:
      'RSI đo độ "nóng" của giá từ 0 đến 100. Bot thưởng điểm cho vùng đà khỏe và trừ điểm cảnh báo khi giá bị kéo quá căng dễ đảo chiều.',
    steps: [
      'RSI từ 52 đến 68 (đà tăng đẹp, chưa quá nóng) → Cộng +20 điểm.',
      'RSI từ 32 đến 48 (đà giảm rõ, chưa quá bán) → Trừ -20 điểm.',
      'RSI > 75 (quá mua — dễ bị xả hàng) → Trừ -15 điểm để tránh đu đỉnh.',
      'RSI < 25 (quá bán — dễ bật hồi) → Cộng +15 điểm để tránh bán ngay đáy.',
    ],
  },
];

const RISK_GUARDS: (DetailModalContent & { shortTitle: string; shortSub: string; color: string })[] = [
  {
    badge: 'Quản trị vốn + Cổng rủi ro thật',
    shortTitle: 'Trần 5% / lệnh',
    shortSub: 'Cổng MT5 • Tổng mở ≤ 10%',
    color: 'text-terminal-accent',
    title: 'Cổng kiểm tra rủi ro thật MT5 (≤ 5%/lệnh) & Tổng rủi ro mở (≤ 10%)',
    summary:
      'Trước khi gửi lệnh, Bot gọi hàm mt5.order_calc_profit() của chính Exness để đo chính xác số USD thật sẽ mất nếu chạm SL — chặn hoàn toàn các lệnh min_vol quá lớn (như BTC -$12 hoặc Vàng -$18 trên quỹ $100) và tự động chuyển sang mã mạnh thứ #2.',
    steps: [
      'Trần 1 lệnh (≤ 5% tổng tài khoản): Nếu rủi ro thật tại min_vol > 5% tổng Equity → bỏ qua mã đó, chuyển sang mã mạnh kế tiếp (tuyệt đối không bóp chặt SL nhỏ hơn 1.5×ATR).',
      'Tổng rủi ro đang mở — Portfolio Heat (≤ 10% tổng tài khoản): Cộng toàn bộ rủi ro các lệnh đang chạy của cả 5 Bot; lệnh nào đã dời SL khóa lãi (55% TP) được tính rủi ro = $0.',
      'Bộ lọc Spread lớn (≤ 25% khoảng SL): Nếu spread trực tiếp trên Exness đang giãn > 25% khoảng SL → bỏ qua để tránh lỗ oan vì phí chênh lệch.',
    ],
  },
  {
    badge: 'Giới hạn thời gian giữ lệnh',
    shortTitle: 'Time-Stop 8h',
    shortSub: 'Cắt lệnh đi ngang lâu',
    color: 'text-white',
    title: 'Time-Stop — Tự đóng lệnh sau 8 giờ',
    summary:
      'Tin tức ngắn hạn có tính "hết hạn" (Alpha Decay). Nếu sau 8 tiếng mà lệnh vẫn đi ngang không chạm SL cũng chẳng chạm TP, luận điểm vào lệnh ban đầu đã hết hiệu lực.',
    steps: [
      'Bot kiểm tra thời gian mở lệnh & Trailing 2 nấc mỗi 5 giây.',
      'Nếu thời gian giữ ≥ max_hold_hours (mặc định 8 giờ) → tự gửi lệnh đóng trực tiếp trên Exness.',
      'Bạn có thể đổi số giờ này (hoặc đặt = 0 để tắt) trong nút Cài đặt của từng Bot.',
    ],
  },
  {
    badge: 'Bộ lọc tin bão + Chống tương quan',
    shortTitle: 'News Guard ±15p',
    shortSub: 'Tự thoát trước tin Đỏ',
    color: 'text-terminal-down',
    title: 'News Guard 2 chiều & Chống trùng hướng USD',
    summary:
      'Bảo vệ cả lệnh SẮP MỞ lẫn lệnh ĐANG MỞ trước các tin Đỏ siêu mạnh (NFP, CPI, FOMC, lãi suất), đồng thời giới hạn tối đa 2 lệnh mở cùng chiều USD.',
    steps: [
      'Chặn mở lệnh mới: Trong khoảng ±15 phút quanh giờ ra tin Đỏ ForexFactory, cả 5 Bot tạm dừng mở lệnh mới.',
      'Pre-News Protection (Tự thoát trước tin Đỏ 15 phút): Với lệnh Forex/Vàng/Chỉ số/Dầu (và cả Crypto BTC/ETH/SOL trước tin FOMC/CPI/Lãi suất Fed/Powell), trước giờ tin Đỏ lớn 15 phút Bot tự đóng lệnh (PRE_NEWS_EXIT) để không bao giờ ôm lệnh lao vào bão trượt giá.',
      'USD Correlation Guard: Giới hạn tối đa 2 lệnh mở cùng chiều USD (EUR/USD, GBP/USD, USD/JPY, XAU/USD) để tránh 1 tin Mỹ quét cùng lúc 3–4 Bot.',
    ],
  },
  {
    badge: 'Cầu dao lỗ trong ngày',
    shortTitle: 'Lỗ ngày -10%',
    shortSub: 'Tự khóa nghỉ đến hôm sau',
    color: 'text-terminal-up',
    title: 'Daily Max Loss — Giới hạn lỗ tối đa -10%/ngày',
    summary:
      'Ngăn chặn tình trạng thị trường đi ngang quét SL liên tục trong một ngày xấu làm bốc hơi tài khoản.',
    steps: [
      'Cộng tổng lãi/lỗ tất cả các lệnh đã đóng của riêng Bot đó tính từ 00:00 giờ VN.',
      'Nếu tổng lỗ chạm hoặc vượt -10% vốn gốc Bot → Bot tự khóa nghỉ, ghi log SKIP_DAILY_LIMIT.',
      'Sang 00:00 ngày hôm sau (giờ VN), bộ đếm tự reset về 0 để Bot hoạt động lại bình thường.',
    ],
  },
];

const TIMELINE_BLOCKS = [
  { label: 'Bot #5', sub: '00–03h', start: 0, end: 3, bg: 'bg-purple-500/85 text-white', tip: 'Bot #5 • Cuối phiên Mỹ (23:00–03:00 VN)' },
  { label: 'Bot #1', sub: '07–11h', start: 7, end: 11, bg: 'bg-sky-500/85 text-white', tip: 'Bot #1 • Phiên Á (07:00–11:00 VN)' },
  { label: 'Bot #2', sub: '11–14h', start: 11, end: 14, bg: 'bg-indigo-500/85 text-white', tip: 'Bot #2 • Chuyển Á → Âu (11:00–14:00 VN)' },
  { label: 'Bot #3', sub: '14–18h', start: 14, end: 18, bg: 'bg-amber-500/90 text-black', tip: 'Bot #3 • Phiên Âu (14:00–18:00 VN)' },
  { label: 'Bot #4', sub: '19–23h', start: 19, end: 23, bg: 'bg-emerald-500/85 text-black', tip: 'Bot #4 • Giao Âu – Mỹ (19:00–23:00 VN)' },
  { label: 'B5', sub: '', start: 23, end: 24, bg: 'bg-purple-500/85 text-white', tip: 'Bot #5 • Bắt đầu ca cuối phiên Mỹ (23:00–03:00 VN)' },
];

const TIMELINE_TICKS = [0, 3, 7, 11, 14, 18, 19, 23, 24];

const REAL_CASES: (DetailModalContent & { tag: string })[] = [
  {
    tag: 'Tin đảo chiều',
    badge: 'Tình huống thực tế #1',
    title: 'Hôm nay tin báo Dầu tăng mạnh → Bot đặt BUY. Ngày mai tin đổi chiều báo sắp giảm thì sao?',
    summary:
      'Hiện tại lệnh đã mở sẽ KHÔNG tự đổi mức TP cũ, nhưng được bảo vệ bởi 2 lớp: Time-Stop (8 giờ) và Dời SL khóa lãi (khi đạt 55% TP).',
    example:
      'Ví dụ: 14:00 hôm nay Bot #3 mở BUY USOIL @ $85.00, TP $87.50. Nếu giá lên $86.40 (≥ 55% TP) rồi hôm sau có tin xấu làm dầu rơi mạnh → Bot đã dời SL lên $85.25 từ trước nên bạn vẫn chốt lãi dương. Nếu giá đi ngang không lên nổi → tới 22:00 (đủ 8 giờ Time-Stop) Bot đã tự đóng lệnh trước khi sang tin ngày mai.',
    note: 'Hướng nâng cấp: Nếu bạn muốn Bot phản ứng tức thì trong cùng ngày khi tin đảo chiều mạnh (VD AI Score chuyển từ +40 sang -25), có thể bật thêm cơ chế News Reversal Exit để đóng lệnh sớm ngay lập tức.',
  },
  {
    tag: 'Quay đầu sau khi lời',
    badge: 'Tình huống thực tế #2',
    title: 'Lệnh đang lời rất đẹp nhưng chưa tới TP thì bất ngờ quay đầu giảm mạnh?',
    summary:
      'Nhờ quy tắc Dời SL khóa lãi (Auto-Breakeven nâng cao), ngay khi giá đi được ≥ 55% quãng đường tới TP, Bot tự động gọi lệnh sửa SL trực tiếp lên máy chủ Exness.',
    steps: [
      'Giả sử BUY @ 100, SL @ 97, TP @ 105 (quãng đường TP = 5 điểm).',
      'Khi giá tăng chạm 102.75 (đạt 55% của 5 điểm) → Bot lập tức dời SL lên 100.50 (Entry + 10% TP).',
      'Nếu giá chạy tiếp lên 105 → ăn trọn TP (+5 điểm). Nếu giá bất ngờ sập mạnh quay đầu → chạm SL 100.50 vẫn chốt lãi dương (+0.5 điểm), tuyệt đối không bị lỗ ngược.',
    ],
  },
  {
    tag: 'Tin bão vĩ mô',
    badge: 'Tình huống thực tế #3',
    title: 'Sắp tới giờ công bố tin đỏ (CPI Mỹ, lãi suất FED, tồn kho dầu EIA)?',
    summary:
      'News Guard tự động kích hoạt vòng bảo vệ ±15 phút quanh thời điểm công bố tin Đỏ trên ForexFactory.',
    steps: [
      'Không mở thêm lệnh mới trong khung 30 phút quanh tin để tránh bị quét 2 đầu và giãn spread.',
      'Các lệnh đã mở từ trước vẫn giữ nguyên SL/TP trên Exness.',
      'Sau khi tin ra 15 phút, các bài báo phân tích mới bắt đầu lên sóng → Gemini AI đọc tin mới và Bot sẽ vào lệnh thuận theo hướng thị trường sau tin.',
    ],
  },
  {
    tag: 'Hết khung giờ ca',
    badge: 'Tình huống thực tế #4',
    title: 'Bot #4 trực 19:00–23:00, nhưng 23:00 rồi lệnh vẫn chưa chạm SL hay TP?',
    summary:
      'Mặc định hệ thống áp dụng quy tắc "Không cắt non": hết giờ ca trực, Bot chỉ ngừng mở lệnh mới chứ không đóng vội lệnh đang chạy.',
    steps: [
      'Lệnh đang mở vẫn tiếp tục chạy tự nhiên trên Exness và được theo dõi để dời SL khóa lãi hoặc chạm Time-Stop 8h.',
      'Tới 23:00, Bot #5 vào ca bình thường và có thể săn 1 lệnh mới trên thị trường khác (hoặc cùng mã nếu mã đó chưa đủ 2 Bot).',
      'Nếu bạn muốn Bot đóng sạch lệnh ngay khi hết ca, chỉ cần tích chọn "Đóng lệnh ngay khi hết khung giờ" trong nút Cài đặt của Bot đó.',
    ],
  },
  {
    tag: 'Đồng thuận cực mạnh',
    badge: 'Tình huống thực tế #5',
    title: 'Cả 5 nguồn tin đều dự đoán Vàng (XAU/USD) tăng mạnh thì mấy Bot sẽ vào?',
    summary:
      'Hệ thống giới hạn tối đa 2 Bot cùng mở lệnh trên 1 thị trường (MAX_BOTS_PER_SYMBOL = 2) để vừa tận dụng cơ hội mạnh, vừa không "bỏ hết trứng vào 1 giỏ".',
    example:
      'Ví dụ: Bot #3 mở BUY XAU/USD lúc 15h, Bot #4 mở thêm 1 lệnh BUY XAU/USD lúc 19h (đủ 2 Bot). Tới 23h, Bot #5 vào ca sẽ tự động bỏ qua XAU/USD và chọn thị trường mạnh thứ #2 (VD USOIL hoặc NAS100).',
  },
  {
    tag: 'Tắt laptop / Mất mạng',
    badge: 'Tình huống thực tế #6',
    title: 'Nếu tôi tắt laptop hoặc mất mạng giữa chừng khi Bot đang có lệnh thì sao?',
    summary:
      'Tài khoản của bạn vẫn được bảo vệ ở tầng sàn Exness, nhưng bộ não Bot sẽ tạm ngủ cho tới khi máy có mạng trở lại.',
    steps: [
      'Các lệnh ĐÃ MỞ: An toàn 100%. Mốc SL và TP đã nằm trên máy chủ Exness nên sàn vẫn tự chốt lời/cắt lỗ dù laptop đã tắt.',
      'Việc mở lệnh mới, dời SL khóa lãi (55% TP) và Time-Stop 8h: Tạm dừng khi laptop tắt hoặc vào chế độ Sleep.',
      'Để chạy 24/7 không phụ thuộc laptop: Cài MT5 + copy project lên 1 Windows VPS (Google Cloud / AWS / VPS Windows).',
    ],
  },
  {
    tag: 'Hòa vốn sớm',
    badge: 'Hỏi đáp #7',
    title: 'Vì sao trước đây có 2 lệnh NAS100 tự dừng ở mức hòa vốn ($0.00)?',
    summary:
      'Ở phiên bản cũ, điều kiện dời SL hòa vốn so sánh tiền lời với mức rủi ro mục tiêu ($0.60). Với lệnh 0.05 lot NAS100, giá chỉ cần nhích < 5% quãng đường TP là đã lời > $0.60, khiến Bot dời SL về đúng giá vào lệnh quá sớm rồi bị quét nhẹ ở $0.00.',
    steps: [
      'Đã sửa thuật toán sang tính theo % quãng đường giá tới TP thay vì số tiền USD cố định.',
      'Hiện tại: Chỉ khi giá đi được ≥ 55% quãng đường TP thì Bot mới kích hoạt dời SL.',
      'Mốc SL mới đặt tại Entry + 10% TP (khóa lãi dương) thay vì đúng giá Entry ($0.00).',
    ],
    example:
      'Ví dụ: BUY NAS100 @ 21,000, TP @ 21,100 (100 điểm). Giá phải lên tới 21,055 (55%) thì SL mới dời lên 21,010 (+10 điểm lãi chắc chắn).',
  },
  {
    tag: 'Nguồn gốc công thức',
    badge: 'Hỏi đáp #8',
    title: 'Thuật toán này là tự nghĩ ra hay dựa trên công thức của các chuyên gia?',
    summary:
      'Các "viên gạch" nền tảng đều dựa trên công thức kinh điển của giới tài chính định lượng (Quant), còn tỷ trọng 70/30 và lịch trực 5 Bot được tinh chỉnh riêng cho bài toán đánh theo đồng thuận tin tức.',
    steps: [
      'Chuẩn chuyên gia: EMA, MACD (Gerald Appel), RSI & ATR (J. Welles Wilder), Quản trị vốn Fixed Fractional (3%/lệnh), Auto-Breakeven, Time-Stop (Alpha Decay) và News Guard.',
      'Tùy chỉnh riêng cho hệ thống: Tỷ trọng 70% Gemini AI + 30% Kỹ thuật, ngưỡng lọc |AI| ≥ 15 & |Tổng| ≥ 24, và cơ chế chia ca 5 Bot không trùng giờ (Anti-Overlap).',
    ],
    note: 'Tất cả tham số tùy chỉnh (70/30, ngưỡng ±24, 1.5×ATR / 2.5×ATR) đều nên được kiểm chứng trên tối thiểu 30–50 lệnh thực tế rồi mới tinh chỉnh tiếp.',
  },
  {
    tag: 'Rút lãi & Tăng lot',
    badge: 'Hỏi đáp #9',
    title: 'Vốn từ ~$100 lên >$130 hoặc $200: Khi nào nên rút lãi? Để nguyên trên sàn có tự tăng lot không?',
    summary:
      'Code CÓ công thức tính khối lượng theo 3% số dư hiện tại (lãi kép), nhưng ở mức vốn nhỏ $100–$200 trên Exness Standard thì đa số mã vẫn bị giữ ở mức lot tối thiểu (min_vol) của sàn.',
    steps: [
      'Cơ chế tính lot trong code: risk_usd = Số dư Bot × 3%, sau đó raw_vol = risk_usd / (Khoảng SL × Contract Size), rồi lấy max(vol_min, raw_vol).',
      'Với vốn $100 → $200 ($20 → $40 mỗi Bot), risk_usd tăng từ $0.60 lên $1.20. Tuy nhiên trên Exness Standard, min_vol của Vàng/BTC/Forex là 0.01 lot và NAS100 là 0.05 lot — rủi ro 1 lệnh min_vol thường đã từ $2–$10 (> $1.20).',
      'Kết luận tăng lot: Từ $100 lên $200, số lot ở hầu hết các mã VẪN GIỮ NGUYÊN ở min_vol. Chỉ khi tổng vốn đạt tầm $500–$1,000+ (hoặc dùng tài khoản Exness Cent) thì lot mới bắt đầu tự động nhân lên.',
      'Nguyên tắc rút lãi thực chiến (khi chạy tiền thật): (1) Quy tắc "Rút gốc khi x2" — khi tài khoản lên $200 thì rút $100 gốc về ngân hàng, để $100 lãi chạy tiếp không còn áp lực tâm lý; hoặc (2) Rút 50% lãi định kỳ mỗi cuối tháng, giữ 50% lãi làm lớp đệm chịu lỗ (drawdown buffer).',
    ],
    example:
      'Ví dụ: Nạp thật $100 → lời lên $130 (+$30). Chưa cần rút vội vì +$30 đang là lớp đệm giúp chịu được chuỗi thua nếu thị trường đảo chiều. Khi lên $200, rút $100 gốc về ngân hàng là mốc an toàn nhất.',
    note: 'Lưu ý: Tài khoản hiện tại đang nối là Exness Demo (tiền ảo để kiểm chứng Win Rate), không rút được tiền thật về ngân hàng.',
  },
  {
    tag: 'Thị trường ảm đạm',
    badge: 'Hỏi đáp #10',
    title: 'Nếu thị trường ảm đạm, các nguồn tin không khớp nhau, có trường hợp Bot không làm gì hết cả ca trực không?',
    summary:
      'CÓ — và đó là thiết kế có chủ đích để bảo vệ vốn. Bot thà đứng ngoài quan sát cả ca (0 lệnh) còn hơn ép vào lệnh khi tin tức mâu thuẫn hoặc thị trường đi ngang.',
    steps: [
      'Cứ mỗi 60 giây trong ca trực, Bot quét 10 thị trường nhưng chỉ mở lệnh khi thỏa đồng thời: |Điểm AI| ≥ 15 và |Điểm Tổng| ≥ 24.',
      'Nếu báo A dự đoán tăng, báo B dự đoán giảm → điểm AI triệt tiêu về gần 0 (không đạt ngưỡng ±15).',
      'Khi không có mã nào đủ điều kiện trong suốt ca (3–4 tiếng), Bot chỉ ghi trạng thái Đứng ngoài (HOLD) và không vào bất kỳ lệnh nào.',
    ],
    note: 'Trong giao dịch định lượng, "không mất tiền vào những ngày thị trường xấu" chính là yếu tố giữ Win Rate và lợi nhuận bền vững.',
  },
  {
    tag: 'Khung 03h–07h VN',
    badge: 'Hỏi đáp #11',
    title: 'Tại sao khung 03:00–07:00 sáng giờ VN không có Bot nào làm việc?',
    summary:
      'Khung 03:00–07:00 sáng VN là "Vùng chết thanh khoản" (Rollover / Dead Zone) giữa lúc đóng phiên Mỹ và đầu phiên Á — thời điểm rủi ro nhất để mở lệnh mới.',
    steps: [
      'Giãn Spread cực mạnh: Từ 04:00–05:00 sáng VN, sàn Exness chốt sổ ngày (rollover), phí chênh lệch mua/bán (spread) của Vàng, Dầu, Forex thường giãn gấp 3–10 lần, dễ quét SL oan ngay khi vừa vào lệnh.',
      'Thanh khoản thấp: Các quỹ lớn ở Mỹ vừa nghỉ, thị trường Á mới mở lác đác → giá dễ giật ảo không theo tin tức.',
      'Ít tin tức mới: Các tờ báo tài chính lớn ít ra bài phân tích trong khung giờ này.',
    ],
    note: 'Các lệnh đã mở trước 03:00 vẫn chạy bình thường. Nếu muốn, bạn vẫn có thể tự chỉnh lại khung giờ trong nút Cài đặt của từng Bot.',
  },
  {
    tag: 'Chuỗi thua nhiều lệnh',
    badge: 'Hỏi đáp #12',
    title: 'Nếu trong 1 ngày đánh 10 lệnh mà thua tới 9 lệnh thì Bot có tự thay đổi cách đặt lệnh không?',
    summary:
      'Hiện tại Bot KHÔNG tự đổi công thức đặt lệnh trong ngày, nhưng hệ thống có cơ chế "cầu dao tự ngắt" để chặn không cho thua kéo dài liên tiếp.',
    steps: [
      'Không tự đổi chiến thuật đột ngột: Một ngày xấu thường do thị trường giật 2 chiều; đổi công thức vội theo 1 ngày rất dễ bị "quá khớp" (overfitting).',
      'Cầu dao Daily Max Loss (-10%): Mỗi Bot hễ tổng lỗ trong ngày chạm -10% hạn mức của nó là tự động khóa nghỉ tới 00:00 hôm sau (SKIP_DAILY_LIMIT), tuyệt đối không "gỡ lỗ".',
      'Giới hạn tần suất: Mỗi Bot chỉ giữ tối đa 1 lệnh/lần và chia 5 ca không trùng giờ nên rất khó xảy ra việc 1 Bot xả 10 lệnh thua trong 1 ngày.',
    ],
    note: 'Hướng nâng cấp (chờ duyệt): Có thể bổ sung "Cầu dao toàn tài khoản" (thua liên tiếp 3–4 lệnh trên cả 5 Bot → tự nghỉ hết ngày) và "Adaptive Source Weighting" (tự hạ trọng số nguồn tin hay đoán sai sau ≥ 30–50 lệnh).',
  },
  {
    tag: 'Trọng số nguồn tin',
    badge: 'Hỏi đáp #13 • Đã áp dụng',
    title: 'Nguồn A đúng 80% đoán tăng, nguồn B đúng 25% đoán giảm → 2 tin có tự triệt tiêu nhau về 0 không?',
    summary:
      'ĐÃ NÂNG CẤP (Adaptive Source Weighting): Khi mỗi nguồn tin tích lũy đủ ≥ 30 lệnh đã đóng, hệ thống tự động nhân trọng số theo Profit Factor (Bayesian Shrinkage, trong khoảng 0.40× đến 1.50×) để nguồn uy tín áp đảo nguồn nhiễu.',
    steps: [
      'Khi chưa đủ 30 lệnh/nguồn: Trọng số mặc định là 1.00× để tránh bị nhiễu thống kê do cỡ mẫu quá nhỏ.',
      'Từ lệnh thứ 30 trở đi: Nguồn có Profit Factor cao được tăng trọng số tối đa 1.50×; nguồn kém bị hạ dần xuống tối thiểu 0.40× và truyền trực tiếp vào prompt Gemini AI.',
      'Bạn có thể theo dõi cột PF và Trọng số của từng nguồn ngay tại tab "Nguồn tin" trên Dashboard.',
    ],
  },
  {
    tag: 'Cầu dao lỗ -10%',
    badge: 'Hỏi đáp #14',
    title: 'Bot đã dừng vì lỗ -10% nhưng lúc sau tin báo USOIL chắc chắn tăng mạnh → Có bỏ lỡ không?',
    summary:
      'Riêng Bot đã chạm lỗ -10% sẽ kiên định nghỉ hết ngày để giữ kỷ luật, NHƯNG toàn hệ thống không bỏ lỡ vì các Bot khác chưa chạm lỗ vẫn quét và vào lệnh USOIL bình thường.',
    steps: [
      'Cầu dao Daily Max Loss (-10%) được tính độc lập cho từng Bot.',
      'Nếu Bot #2 thua chạm -10% trong ca 11–14h → Bot #2 khóa nghỉ tới 00:00 hôm sau để tránh tâm lý "gỡ lỗ".',
      'Tới 14:00, Bot #3 vào ca với quỹ sạch → vẫn quét thấy USOIL tăng mạnh và vào lệnh bình thường.',
    ],
  },
  {
    tag: 'Phối hợp giữa các Bot',
    badge: 'Hỏi đáp #15',
    title: 'Nếu tin tức đảo chiều, Bot #2 có thể giúp Bot #1 đóng lệnh không?',
    summary:
      'Hiện tại KHÔNG — 5 Bot hoạt động độc lập theo Magic Number riêng (1001–1005), lệnh của Bot nào chỉ gắn với Bot đó.',
    steps: [
      'Mỗi lệnh mở trên Exness đều gắn mã định danh (Magic Number) riêng của Bot mở nó để tách bạch chính xác lãi/lỗ và Win Rate từng Bot.',
      'Tuy nhiên, việc quản lý lệnh đang mở thực chất do vòng lặp trung tâm (chạy mỗi 15 giây) phụ trách chung cho cả 5 Bot — nên ngay cả khi Bot #1 đã hết ca, hệ thống vẫn tự dời SL khóa lãi (55% TP) và Time-Stop 8h cho lệnh của Bot #1.',
      'Nếu sau này bạn duyệt bật News Reversal Exit, vòng lặp trung tâm sẽ tự động đóng lệnh của Bot #1 khi tin đảo chiều mạnh mà không cần nhờ tới Bot #2.',
    ],
  },
  {
    tag: 'Chuyển sang tiền thật',
    badge: 'Hỏi đáp #16',
    title: 'Sau 1 tháng chạy thử Demo, nếu kết nối tài khoản Exness thật (Real) thì Bot có chạy trực tiếp được không?',
    summary:
      'CÓ — Bot hoạt động trực tiếp 100% y hệt trên tài khoản Exness Real (cùng ứng dụng MT5, cùng mã giao dịch, cùng cơ chế SL/TP và dời SL).',
    steps: [
      'Hiện tại hệ thống đang bật sẵn "Khóa an toàn Demo" (ACCOUNT_TRADE_MODE_DEMO) trong code để bạn tuyệt đối không bị gửi nhầm lệnh thật trong thời gian kiểm chứng 1 tháng.',
      'Sau 1 tháng, nếu Win Rate và lợi nhuận đạt kỳ vọng, bạn chỉ cần đăng nhập tài khoản Exness Real trên MT5 và yêu cầu mở khóa chế độ Real.',
      'Khuyến nghị khi mới sang Real: Bắt đầu với số vốn nhỏ hoặc tài khoản Exness Cent để kiểm tra thêm trượt giá (slippage) và phí thực tế trước khi nâng vốn.',
    ],
  },
  {
    tag: 'Chuẩn chuyên nghiệp',
    badge: 'Hỏi đáp #17',
    title: 'Đề xuất nâng cấp theo chuẩn định lượng / quỹ chuyên nghiệp cho các cơ chế hiện tại?',
    summary:
      'Dựa trên thông lệ của các quỹ Prop Firm (FTMO) và tài liệu định lượng chuẩn (Marcos López de Prado, Robert Carver, Ernest Chan), có 3 điểm quan trọng nên nâng cấp thay vì làm theo cảm tính.',
    steps: [
      'Thêm Cầu dao tổng tài khoản -5%/ngày (chuẩn FTMO/Prop Firm): Hiện -10% mới tính riêng từng Bot; nếu cả 5 Bot cùng thua 1 ngày xấu có thể mất -10% tổng vốn. Nên dừng toàn bộ 5 Bot nếu tổng Equity ngày giảm chạm -5%.',
      'Không đổi trọng số nguồn tin theo cảm tính sau 1 tuần: Theo thống kê định lượng, chỉ điều chỉnh trọng số (EWMA/Bayesian) khi mỗi nguồn có tối thiểu 30–50 lệnh và đánh giá bằng Profit Factor / Information Coefficient thay vì chỉ nhìn Win Rate.',
      'Chuyển từ Demo sang Real có bước đệm: 1 tháng Demo chỉ phản ánh 1 trạng thái thị trường (Market Regime). Trước khi nạp vốn lớn, nên chạy 1–2 tháng trên Exness Cent hoặc 10–20% vốn để đo trượt giá (slippage) thật.',
    ],
  },
  {
    tag: 'AI có tự bịa không?',
    badge: 'Hỏi đáp #18',
    title: 'Có trường hợp nào AI tự bịa lúc đặt lệnh mà không căn cứ vào tin tức không?',
    summary:
      'AI KHÔNG có quyền tự quyết giờ đặt lệnh và KHÔNG được gọi nếu mã đó không có tin tức mới. Tuy nhiên vẫn tồn tại rủi ro LLM hiểu sai ngữ cảnh hoặc tin cũ đã phản ánh vào giá (priced in).',
    steps: [
      'Chặn hoàn toàn khi không có tin: Trong code (ai_analyst.py), nếu danh sách bài báo rỗng → không gọi Gemini, trả thẳng điểm 0 (NEUTRAL) → Bot đứng ngoài.',
      'Giảm sáng tạo tối đa: Gemini chạy ở temperature = 0.2 và bị ép chỉ đọc tối đa 18 bài báo thật từ 6 nguồn RSS + lịch ForexFactory truyền vào.',
      'Rủi ro thực tế vẫn có: LLM có thể chấm điểm hơi quá tay cho tiêu đề giật tít, hoặc đọc tin đã ra 12–24h trước (thị trường đã chạy xong). Vì vậy Bot bắt buộc phải kết hợp 30% Kỹ thuật (TA) và lưu kèm 5 link bài báo gốc để bạn kiểm toán.',
    ],
  },
  {
    tag: 'Cảnh báo nguồn tin kém',
    badge: 'Hỏi đáp #19 • Đã áp dụng',
    title: 'Nếu 1 nguồn tin có tỷ lệ đúng thấp sau 1 tuần, hệ thống có cảnh báo nên thêm/đổi nguồn khác không?',
    summary:
      'ĐÃ ÁP DỤNG: Hệ thống không cảnh báo vội sau 1 tuần (cỡ mẫu quá nhỏ), mà tự động gắn nhãn cảnh báo "⚠ Kém" trên Dashboard khi nguồn tin đủ ≥ 20 lệnh đã đóng mà hiệu quả vẫn thấp.',
    steps: [
      'Dưới 20 lệnh: Hiển thị trạng thái thu thập mẫu (hover vào dòng nguồn tin trên Dashboard để xem tiến độ).',
      'Đủ ≥ 20 lệnh AND (Win Rate < 40% hoặc Profit Factor < 0.8): Tự động gắn nhãn đỏ "⚠ Kém" kèm gợi ý cân nhắc tắt/đổi nguồn.',
      'Đủ ≥ 30 lệnh: Tự động kích hoạt cân trọng số AI (0.40× – 1.50×) theo Profit Factor; nguồn đạt PF ≥ 1.3 & WR ≥ 50% được gắn nhãn "★ Tốt".',
    ],
  },
  {
    tag: 'Cầu dao lỗ ngày',
    badge: 'Hỏi đáp #20',
    title: 'Cầu dao lỗ hiện đang đặt bao nhiêu %? Nếu có $100 lỗ về $95 thì có nghỉ hẳn vĩnh viễn không?',
    summary:
      'Hiện tại trong code đang đặt -10%/ngày cho RIÊNG TỪNG BOT (chưa bật cầu dao tổng tài khoản -5%). Và cầu dao chỉ tạm nghỉ hết ngày hôm đó, sang 00:00 ngày hôm sau tự bật lại bình thường.',
    steps: [
      'Cơ chế ĐANG CHẠY (-10% riêng từng Bot): Với quỹ $100 chia 5 Bot ($20/Bot), giới hạn lỗ ngày của 1 Bot là -$2.00. Nếu Bot #3 thua 1 lệnh -$2.40 trong hôm nay → riêng Bot #3 khóa nghỉ tới 00:00 đêm, các Bot khác chưa lỗ vẫn chạy bình thường.',
      'Nếu bạn duyệt thêm Cầu dao tổng tài khoản (-5% chuẩn FTMO): Tổng tài khoản đầu ngày $100 → giới hạn -$5.00. Nếu sáng Bot #1 lỗ -$2.00 và chiều Bot #3 lỗ thêm -$3.20 (tổng -$5.20) → cả 5 Bot cùng nghỉ hết hôm nay.',
      'Tự reset 00:00 hôm sau: KHÔNG bao giờ nghỉ vĩnh viễn. Đúng 00:00 (UTC+7), bộ đếm lỗ ngày tự về $0 và hệ thống tiếp tục giao dịch bình thường.',
    ],
    example:
      'Ví dụ thực tế: Hôm nay vốn đầu ngày $100, đến 16:00 bị lỗ tổng -$5.20 (về $94.80). Nếu bật cầu dao tổng -5%, hệ thống nghỉ từ 16:00 đến 23:59 để tránh thua dồn. Sang 00:00 ngày mai, Bot tự chạy lại với mốc lỗ ngày mới tính trên $94.80 (≈ -$4.74).',
  },
  {
    tag: 'Quỹ Bot về $0',
    badge: 'Hỏi đáp #21',
    title: 'Nếu số dư riêng của 1 Bot bị thua giảm dần về $0 (hoặc < $1.00) thì sao?',
    summary:
      'Riêng Bot đó sẽ tự động NGỪNG mở lệnh mới (trạng thái SKIP_LOW_BALANCE) và không ảnh hưởng tới 4 Bot còn lại.',
    steps: [
      'Trong bot_engine.py có chốt chặn: nếu số dư hạch toán của Bot < $1.00 → Bot tự ngừng giao dịch, không được phép lấy lẹm sang phần vốn của các Bot khác.',
      '4 Bot còn lại vẫn hoạt động bình thường trên phần vốn của chúng.',
      'Khi muốn Bot đó chạy lại, bạn bấm nút Reset quỹ ở trang 5 Bot để cấp lại hạn mức hạch toán mới.',
    ],
  },
  {
    tag: 'Nút Quét ngay',
    badge: 'Hỏi đáp #22',
    title: 'Nút "Quét tín hiệu" / "Quét ngay" trên trang 5 Bot để làm gì?',
    summary:
      'Dùng để kích hoạt Bot quét thị trường NGAY LẬP TỨC theo yêu cầu của bạn mà không phải chờ hết chu kỳ 60 giây hay chờ tới đúng khung giờ ca trực.',
    steps: [
      'Bình thường Bot tự quét mỗi 60 giây khi đang trong khung giờ ca trực.',
      'Khi bạn bấm Quét ngay: Bot lập tức chấm điểm 70% AI + 30% TA cho Top 10 mã ngay thời điểm đó (bỏ qua giới hạn giờ trực).',
      'Nếu có mã đạt ngưỡng đồng thuận (|AI| ≥ 15 & |Tổng| ≥ 24) và không vướng News Guard → Bot mở lệnh ngay; nếu chưa đủ ngưỡng → báo HOLD.',
    ],
  },
  {
    tag: 'Khung 18h–19h VN',
    badge: 'Hỏi đáp #23',
    title: 'Vì sao khung 18:00–19:00 giờ VN không có Bot nào làm việc?',
    summary:
      'Đây là khoảng đệm 1 tiếng giữa cuối phiên Âu (Bot #3: 14–18h) và đầu phiên Mỹ (Bot #4: 19–23h) — đúng thời điểm chuyển giao thanh khoản trước giờ Mỹ công bố dữ liệu kinh tế lớn.',
    steps: [
      'Từ 18:30–19:30 VN là khung giờ Mỹ thường công bố tin Đỏ mạnh nhất tuần (CPI, Non-Farm, PPI, Trợ cấp thất nghiệp).',
      'Để trống 18:00–19:00 giúp tránh mở lệnh mới ngay trước giờ chuyển giao Âu–Mỹ đầy nhiễu.',
      'Nếu muốn kín lịch, bạn vẫn có thể chỉnh Bot #3 thành 14–19h hoặc Bot #4 thành 18–23h trong nút Cài đặt từng Bot.',
    ],
  },
  {
    tag: 'Trang Tin tức & AI',
    badge: 'Hỏi đáp #24',
    title: 'Biểu đồ nguồn tin toàn màu đỏ có phải tỷ lệ thua cao? Bao lâu lấy tin 1 lần và 35 bài có phải giới hạn tối đa?',
    summary:
      'Màu đỏ trên trang Tin tức & AI là dự báo GIÁ GIẢM (Bearish — hướng SELL), KHÔNG phải tỷ lệ thua. Hệ thống tự kéo tin mỗi 15 phút và hiển thị 35 bài mới nhất.',
    steps: [
      'Ý nghĩa màu sắc trên /intel: Xanh (điểm dương) = nguồn báo đang nhận định giá TĂNG (BUY); Đỏ (điểm âm) = nguồn báo đang nhận định giá GIẢM (SELL). Nếu toàn đỏ nghĩa là đồng thuận giảm → Bot cân nhắc đánh SELL (giá giảm thật thì vẫn THẮNG).',
      'Tần suất lấy tin: Vòng lặp nền tự động quét 6 nguồn RSS + ForexFactory mỗi 15 phút/lần (hoặc ngay lập tức khi bạn bấm nút Làm mới).',
      'Con số 35 bài: Đó là giới hạn hiển thị 35 bài MỚI NHẤT trên màn hình cho gọn. Khi có tin mới hơn, hệ thống vẫn tự nhận thêm vào cơ sở dữ liệu SQLite, đưa bài mới lên đầu và đẩy bài cũ nhất ra sau vị trí 35.',
    ],
  },
  {
    tag: 'Quét SL rồi mới tăng',
    badge: 'Hỏi đáp #25',
    title: 'Tin báo Dầu tăng → Bot BUY → Dầu tụt chạm SL rồi sau đó mới tăng vút thật. Tin đó có được tính là chuẩn không?',
    summary:
      'Trong bảng thống kê hệ thống: KHÔNG — lệnh đó vẫn bị tính là THUA (SL) cho nguồn tin, vì đúng hướng nhưng sai thời điểm vẫn làm mất tiền thật.',
    steps: [
      'Nguyên tắc giao dịch định lượng: Hệ thống luôn chấm nguồn tin theo PnL thực tế đã chốt, không "châm chước" cho các lệnh bị quét SL trước khi chạy đúng hướng.',
      'Cách chẩn đoán đúng: Nếu tình trạng "vừa chạm SL xong giá mới chạy tới TP" xảy ra lẻ tẻ vài lần → đó là nhiễu bình thường của thị trường.',
      'Nếu xảy ra lặp đi lặp lại (>30% số lệnh thua) → vấn đề thường không nằm ở nguồn tin, mà do SL đặt quá chặt (1.5×ATR) so với độ giật của mã đó, lúc này mới cân nhắc nới SL lên 1.8–2.0×ATR.',
    ],
  },
  {
    tag: 'Hiệu năng sau 1 tháng',
    badge: 'Hỏi đáp #26',
    title: 'Dự án mới chạy 1 ngày thì nhanh, giả sử chạy 1 tháng nữa dữ liệu nhiều lên có bị nặng/chậm không?',
    summary:
      'KHÔNG bị nặng hay chậm sau 1 tháng. Tổng dung lượng database SQLite sau 30 ngày chỉ khoảng 20–35 MB và mọi truy vấn đều đã có giới hạn (LIMIT).',
    steps: [
      'Dung lượng ước tính sau 30 ngày: ~4.000–6.000 bài báo (3–6 MB), ~28.000 bản ghi tâm lý AI (10–15 MB), ~200–300 lệnh (dưới 1 MB) → tổng chỉ ~20–35 MB (SQLite chạy mượt tới hàng GB).',
      'Tốc độ trang Web: Các API đều giới hạn trả về (35 tin mới nhất, 60 log mới nhất, 100–250 điểm vốn) nên tốc độ mở Web sau 1 tháng gần như y hệt ngày đầu.',
      'Lưu ý dài hạn (6–12 tháng): Nếu chạy liên tục nhiều tháng, chỉ cần thêm 1 tác vụ tự dọn log/snapshot cũ hơn 90 ngày và tăng giới hạn hiển thị lịch sử lệnh khi vượt 100 lệnh.',
    ],
  },
  {
    tag: 'Đóng lệnh tay trên Exness',
    badge: 'Hỏi đáp #27',
    title: 'Nếu tôi lỡ tay ấn đóng lệnh trên Exness, Bot có tự mở lại lệnh cũ không hay quét lại từ đầu?',
    summary:
      'Bot KHÔNG mở lại lệnh cũ một cách mù quáng — nó đồng bộ kết quả lệnh vừa đóng rồi quét lại thị trường dựa trên dữ liệu Tin tức & Kỹ thuật MỚI NHẤT.',
    steps: [
      'Trong vòng 15 giây sau khi bạn đóng tay trên Exness, hệ thống phát hiện lệnh đã đóng và ghi nhận PnL thật lên Dashboard.',
      'Nếu Bot vẫn đang trong ca trực và chưa chạm cầu dao lỗ ngày (-10%), sau tối đa 60 giây Bot sẽ quét lại toàn bộ 10 thị trường theo tin tức & nến mới nhất.',
      'Nếu tín hiệu vẫn mạnh thì Bot mới mở lệnh mới (có thể cùng mã hoặc mã khác mạnh hơn); nếu tín hiệu đã yếu thì Bot đứng ngoài.',
    ],
  },
  {
    tag: 'Kháng cự / Phá vỡ',
    badge: 'Hỏi đáp #28',
    title: 'Với các điểm giá sắp phá vỡ vùng kháng cự / hỗ trợ lâu năm (Breakout), Bot có tính toán kỹ hơn không?',
    summary:
      'HIỆN TẠI CHƯA CÓ bộ lọc riêng cho Kháng cự / Hỗ trợ (Support/Resistance) hay Breakout — phần Kỹ thuật (30%) hiện chỉ dùng EMA 9/21, EMA 50, MACD và RSI 14.',
    steps: [
      'Hiện tại: Bot chỉ phản ánh gián tiếp qua RSI (>75 bị trừ -15 điểm quá mua, <25 cộng +15 điểm quá bán) để tránh đu đỉnh/bán đáy quá căng.',
      'Thực tế thị trường: Vùng đỉnh/đáy lâu năm rất hay xảy ra "Phá vỡ giả" (False Breakout / Quét thanh khoản) trước khi chạy thật.',
      'Hướng nâng cấp (nếu cần): Có thể bổ sung Donchian Channel (đỉnh/đáy 50–100 nến) + xác nhận khối lượng (Volume) để lọc bớt các cú phá vỡ giả.',
    ],
  },
  {
    tag: 'Vì sao Bot #4 tụt về $6.96?',
    badge: 'Hỏi đáp #29',
    title: 'Cầu dao lỗ tối đa -10% (-$2), vậy tại sao Bot #4 lại tụt từ $19.94 xuống $6.96 (-65%)?',
    summary:
      'Do 2 nguyên nhân kết hợp: (1) Trước lệnh thua lớn, tổng lỗ ngày của Bot #4 mới là -$0.76 (chưa chạm -$2.00) nên được phép mở thêm lệnh; (2) Lệnh BTC/USD min_vol 0.01 lot trên Exness Standard có rủi ro thực tế -$12.22 trong 1 lệnh duy nhất.',
    steps: [
      'Cầu dao -10% chỉ chặn việc MỞ LỆNH MỚI sau khi tổng lỗ đã đóng vượt -$2.00, không cắt ngang lệnh đang chạy trước khi chạm SL.',
      'Chuỗi lệnh thực tế của Bot #4: Lãi +$4.61 (NAS100) → Lỗ -$2.70 (ETH) → Lãi +$1.22 (BTC) → Lỗ -$3.89 (ETH) ⇒ Tổng ngày lúc này mới là -$0.76 (chưa chạm -$2.00).',
      'Lệnh tiếp theo mở SELL BTC/USD với min_vol bắt buộc của sàn là 0.01 lot → khi chạm SL (1.5×ATR) đã lỗ luôn -$12.22 chỉ trong 1 lệnh, kéo số dư tụt thẳng về $6.96. Ngay sau lệnh này cầu dao mới khóa Bot #4 nghỉ.',
    ],
    note: 'ĐÃ KHẮC PHỤC TRIỆT ĐỂ: Hệ thống hiện đã bật Cổng kiểm tra rủi ro thật MT5 (chặn lệnh có min_vol rủi ro > 5% tổng Equity), Bộ lọc Spread (chặn nếu spread > 25% SL), và Trần tổng rủi ro mở Portfolio Heat (≤ 10% tổng Equity). Nếu mã #1 vượt trần, Bot tự động chuyển sang mã mạnh thứ #2 an toàn hơn.',
  },
  {
    tag: 'Tin cực mạnh vs Rủi ro',
    badge: 'Hỏi đáp #30',
    title: 'Nếu toàn bộ nguồn tin đều đánh giá 1 mã tăng cực mạnh (+90), nhưng rủi ro min_vol vượt trần 5% thì Bot có vào không?',
    summary:
      'KHÔNG — Cổng quản trị rủi ro luôn đứng TRÊN tín hiệu tin tức. Bot sẽ kiên quyết bỏ qua mã vượt trần rủi ro và tự động chuyển sang mã mạnh thứ #2 an toàn hơn.',
    steps: [
      'Nguyên tắc bất di bất dịch của các quỹ định lượng: Không có tin tức nào chắc thắng 100%.',
      'Chỉ cần 1 lần tin "chắc thắng" bị đảo chiều bất ngờ mà lệnh vượt trần (VD lỗ -$18 trên quỹ $100) là đủ xóa sạch lợi nhuận cả tuần.',
      'Vì vậy thuật toán luôn chặn cứng mọi lệnh vượt trần 5% Equity hoặc Spread > 25% SL, bất kể điểm AI cao tới đâu.',
    ],
  },
  {
    tag: 'Giới hạn Gemini AI',
    badge: 'Hỏi đáp #31',
    title: 'Chạy 5 Bot liên tục 24/7 như vậy có làm Gemini AI bị quá token hay hết hạn mức miễn phí không?',
    summary:
      'KHÔNG bị quá token cho mỗi lần gọi, và hệ thống có sẵn Cache 15 phút + Fallback tự động nên Bot không bao giờ bị treo kể cả khi chạm hạn mức ngày.',
    steps: [
      'Token mỗi lần gọi rất nhỏ: Mỗi prompt chỉ gửi tối đa 18 tiêu đề tin gần nhất (~1.000–1.500 token), thấp hơn rất nhiều so với giới hạn của Gemini.',
      'Tiết kiệm lượt gọi bằng Cache 15 phút: Dù 5 Bot quét mỗi 60 giây, mỗi mã chỉ gọi Gemini tối đa 1 lần / 15 phút (~600–750 lượt/ngày cho cả 10 mã, nằm trong tầm Free Tier của gemini-3.1-flash-lite).',
      'Cơ chế dự phòng 2 lớp: Nếu chạm lỗi 429 (hết quota) hoặc 503 (quá tải), hệ thống tự chuyển sang model dự phòng rồi hạ về Lexicon Engine nội bộ nên Bot vẫn chạy liên tục không gián đoạn.',
    ],
  },
  {
    tag: 'Diễn biến Tâm lý & Fear/Greed',
    badge: 'Hỏi đáp #32',
    title: 'Biểu đồ "Diễn biến Điểm Tâm lý theo thời gian" và "Chỉ số Fear & Greed (7 ngày)" trên trang /intel có ý nghĩa gì?',
    summary:
      'Diễn biến Điểm Tâm lý cho thấy báo chí đang "đổi giọng" tích cực hay tiêu cực dần theo từng giờ; còn Fear & Greed (0–100) đo mức độ Sợ hãi / Tham lam chung của thị trường Crypto.',
    steps: [
      'Diễn biến Điểm Tâm lý (-100 đến +100): Lưu lại điểm AI mỗi 15 phút. Nếu đường đi từ +40 tụt dần về +10 → -15 nghĩa là tin tức đang đảo chiều xấu dần.',
      'Fear & Greed (0–100): 0–24 = Cực kỳ sợ hãi (hoảng loạn bán tháo), 25–49 = Sợ hãi, 50 = Trung lập, 51–74 = Tham lam, 75–100 = Cực kỳ tham lam (quá nóng, dễ chỉnh mạnh).',
      'Lưu ý: Chỉ số Fear & Greed dùng để bạn tham khảo bối cảnh vĩ mô trên trang /intel, không cộng trực tiếp vào công thức 70/30 của Bot.',
    ],
  },
  {
    tag: 'Ngắt lệnh sớm',
    badge: 'Hỏi đáp #33',
    title: 'Có trường hợp nào lệnh bị tự động ngắt dù chưa chạm SL/TP không? (VD lệnh đi ngang 2 ngày lãi rất ít)',
    summary:
      'CÓ — hệ thống KHÔNG để lệnh treo tới 2 ngày. Mặc định sau đúng 8 giờ (Time-Stop), nếu lệnh chưa chạm SL hay TP thì Bot sẽ tự đóng ở giá hiện tại để giải phóng vốn.',
    steps: [
      'Time-Stop 8 giờ (mặc định BẬT): Hễ thời gian giữ lệnh ≥ 8 tiếng mà chưa chạm SL/TP (dù đang lãi ít hay lỗ nhẹ), Bot tự gửi lệnh đóng trực tiếp lên Exness (lý do: Hết giờ giữ). Bạn có thể đổi số giờ hoặc đặt = 0 để tắt trong Cài đặt Bot.',
      'Hết ca trực (close_on_session_end — mặc định TẮT): Chỉ đóng khi bạn chủ động tích bật tùy chọn "Đóng lệnh khi hết khung giờ" trong Cài đặt Bot.',
      'Dời SL khóa lãi (+10% TP): Nếu giá từng lên ≥ 55% TP rồi quay đầu, lệnh sẽ đóng sớm ở mức lãi dương nhỏ (+10% TP) thay vì chờ về SL gốc.',
    ],
  },
  {
    tag: 'Time-Stop 8h cố định',
    badge: 'Hỏi đáp #34',
    title: 'Mốc 8 tiếng là cố định hay theo tin tức? Lệnh chạy 7h50p đang tăng mạnh thì đúng 8h vẫn bị cắt à?',
    summary:
      '8 tiếng là mốc CỐ ĐỊNH trong cấu hình Bot (không tính từ tin). Hiện tại đúng 8h00p Bot VẪN ĐÓNG CỨNG lệnh đó — dù giá đang tăng mạnh về gần TP.',
    steps: [
      'Đúng 8h00p: Bot gửi lệnh đóng (TIME_STOP) ngay lập tức.',
      'Sau khi đóng: Nếu Bot vẫn đang trong ca trực → 60s sau sẽ quét lại và có thể mở lệnh mới (nhưng tốn thêm 1 lần phí spread). Nếu Bot đã hết ca trực → đóng xong là nghỉ luôn.',
      'Gợi ý nâng cấp (Smart Time-Stop): Chỉ cắt lệnh ở mốc 8h nếu lệnh CHƯA đạt 55% TP (đi ngang/chậm thật); còn nếu đã khóa lãi (+10% TP) và đang chạy mạnh về TP thì cho chạy tiếp để ăn trọn TP.',
    ],
  },
  {
    tag: 'Cách đánh giá sớm',
    badge: 'Hỏi đáp #35',
    title: 'Mới chạy ngày thứ 2 nhìn tiền lời/lỗ chưa đủ kết luận — vậy làm sao đánh giá hiệu quả thuật toán & tin tức ngay từ sớm?',
    summary:
      'Trong tuần đầu tiên (chưa đủ 30–50 lệnh), giới định lượng không nhìn tiền lời/lỗ mà kiểm toán 4 chỉ số chất lượng sớm (Leading Metrics).',
    steps: [
      '1. Kiểm toán Hồ sơ lệnh (làm ngay ngày 1–2): Mở 5–10 lệnh gần nhất, bấm vào 5 link bài báo gốc xem Gemini AI có đọc đúng ý bài báo không, hay có bị dùng tin quá cũ (>12h).',
      '2. Chất lượng SL/TP trên biểu đồ: Xem các lệnh thua có hay bị "vừa quét SL xong giá mới chạy tới TP" không (>30% là dấu hiệu SL 1.5×ATR hơi chặt).',
      '3. Bộ 3 chỉ số chuẩn khi đủ ≥ 30 lệnh: Profit Factor (> 1.3 là tốt), Expectancy (Kỳ vọng toán học mỗi lệnh > $0), và Max Drawdown (< 15%).',
      '4. Độ ổn định kỹ thuật: Kiểm tra Logs xem MT5, Gemini API và lịch trực có bị ngắt quãng do mất mạng hoặc laptop vào chế độ Sleep không.',
    ],
  },
  {
    tag: 'Tin đảo chiều khi đang lời',
    badge: 'Hỏi đáp #36',
    title: '08:00 BUY USOIL (TP +$12), 11:00 tin báo xăng giảm, 12:00 lệnh đang lời +$10 → Bot có tự đóng lấy +$10 không?',
    summary:
      'HIỆN TẠI LÀ KHÔNG — sau khi đã mở lệnh, Bot chỉ quản lý theo SL/TP, mốc dời SL 55% (+10% TP) và Time-Stop 8h, chưa đọc lại tin mới để chốt sớm khi tin đảo chiều.',
    steps: [
      'Với Smart Time-Stop (chỉ cắt lúc 8h nếu chưa đạt 55% TP): Rủi ro mất vốn gốc = $0 (vì đã dời SL lên +10% TP), nhưng có rủi ro rơi bớt lãi (VD từ +$10 rơi về +$1.20 nếu giá quay đầu mạnh).',
      'Với tình huống 11:00 tin đảo chiều: Hiện tại lệnh vẫn giữ nguyên TP $12 theo thông tin lúc 08:00; nếu giá quay đầu sập thì lệnh sẽ đóng ở mức khóa lãi +10% TP (+$1.20).',
      '2 giải pháp chuyên nghiệp để giữ trọn lãi (đang chờ duyệt): (1) News Reversal Exit — tự đóng ngay khi Điểm AI mới đảo chiều mạnh ngược lệnh (≤ -20 với BUY / ≥ +20 với SELL); (2) Trailing Stop 2 nấc — khi đạt ≥ 80% TP tự dời SL lên +55% TP.',
    ],
  },
  {
    tag: 'Tin báo giờ cụ thể',
    badge: 'Hỏi đáp #37',
    title: 'Các báo có dự đoán giờ tăng cụ thể không? Giả sử báo nói 22h tăng mà Bot đọc lúc 12h thì có đánh luôn lúc 12h không?',
    summary:
      'Báo tài chính hầu như không ghi giờ cụ thể (chỉ phân tích xu hướng trong phiên). Nhưng nếu giả sử có tin nói 22h mới tăng và lúc 12h nến cũng đang ủng hộ → Bot VẪN đánh luôn lúc 12h.',
    steps: [
      'Cách viết của báo tài chính (FXStreet, OilPrice...): Thường nêu xu hướng hiện tại và vùng mục tiêu trong ngày/phiên (VD "EUR/USD có thể giảm về 1.0733 trước thềm NFP"), không ghi giờ chính xác.',
      'Cơ chế hiện tại của Gemini AI: Chỉ chấm 1 điểm tâm lý hiện tại (-100 đến +100), KHÔNG có chức năng "đặt lịch hẹn giờ 22h mới vào lệnh".',
      'Lớp lọc tránh vào quá sớm: Bot bắt buộc kết hợp 30% Kỹ thuật (EMA, MACD, RSI khung 15m) — nếu lúc 12h giá thực tế chưa bắt đầu tăng thì điểm TA yếu sẽ kéo điểm tổng xuống giúp Bot đứng ngoài chờ.',
    ],
  },
  {
    tag: 'Tin bão NFP (15 giây)',
    badge: 'Hỏi đáp #38 • Đã nâng cấp',
    title: 'Khi Mỹ công bố tin bất ngờ làm USD sập, sao Bot không đọc tin để cắt lệnh trước khi chạm SL?',
    summary:
      'Về mặt vật lý, không tờ báo nào kịp đăng bài trong 15 giây đầu khi tin NFP/CPI công bố — giá đã giật chạm SL trước khi báo chí kịp viết tin. Hệ thống ĐÃ BẬT Pre-News Protection & USD Correlation Guard để xử lý triệt để.',
    steps: [
      'Thực tế 20:30 ngày NFP: 20:30:00 số liệu ra → chỉ trong 16–31 giây đầu tiên, thuật toán siêu tốc phố Wall (HFT) đã đánh sập USD quét thẳng SL và gây trượt giá (Slippage).',
      'Đã nâng cấp Pre-News Protection: Trước giờ tin Đỏ lớn 15 phút (VD 20:15 trước tin 20:30), Bot tự động đóng các lệnh Forex/Vàng/Chỉ số/Dầu đang mở (PRE_NEWS_EXIT) để né bão.',
      'Đã nâng cấp USD Correlation Guard + Lọc MarketWatch: Giới hạn tối đa 2 lệnh cùng chiều USD trên toàn hệ thống và loại bỏ hoàn toàn tin rác không phải tài chính từ MarketWatch.',
    ],
  },
  {
    tag: 'Thứ 7 & Chủ Nhật',
    badge: 'Hỏi đáp #39',
    title: 'Thứ 7 và Chủ Nhật hầu hết các thị trường đóng cửa thì 5 Bot hoạt động thế nào?',
    summary:
      'Cuối tuần chỉ có 3 mã Crypto (BTC/USD, ETH/USD, SOL/USD) chạy 24/7 trên Exness; 7 mã còn lại (Forex, Vàng, Bạc, Dầu, NAS100) đóng cửa từ ~04:00 sáng Thứ 7 đến ~05:00 sáng Thứ 2 (giờ VN).',
    steps: [
      'Các lệnh Forex/Vàng/Dầu mở từ đêm Thứ 6 chưa kịp đóng sẽ bị đóng băng giá suốt cuối tuần và tự xử lý tiếp (SL/TP/Time-Stop) ngay khi sàn mở cửa sáng Thứ 2.',
      'Trong ngày Thứ 7 & Chủ Nhật, chỉ các lệnh trên nhóm Crypto (BTC/USD, ETH/USD, SOL/USD) mới khớp được trên Exness.',
      'Lưu ý: Thanh khoản Crypto cuối tuần thường mỏng hơn ngày thường, giá dễ đi ngang.',
    ],
  },
  {
    tag: 'Bảng Hiệu suất Nguồn tin',
    badge: 'Hỏi đáp #40',
    title: 'Ý nghĩa 6 cột trong bảng xếp hạng Nguồn tin (Nguồn, Lệnh, WR, PF, Trọng số, PnL) trên Dashboard là gì?',
    summary:
      'Bảng này đo xem mỗi trang báo đang giúp Bot kiếm lãi hay gây lỗ, từ đó tự động tăng/giảm độ tin cậy (Trọng số) khi nguồn đạt đủ ≥ 30 lệnh.',
    steps: [
      'Nguồn: Tên trang báo (có nhãn ★ Tốt khi ≥30 lệnh & PF ≥1.3 & WR ≥50%; hoặc ⚠ Kém khi ≥20 lệnh mà WR <40% hoặc PF <0.8).',
      'Lệnh: Tổng số lệnh đã đóng có sử dụng tin từ nguồn đó.',
      'WR (Win Rate): Tỷ lệ % số lệnh có lãi trên tổng số lệnh.',
      'PF (Profit Factor): Tổng tiền các lệnh THẮNG ÷ Tổng tiền các lệnh THUA (>1.0 là có lãi, ≥1.3 là rất tốt — quan trọng hơn cả WR).',
      'Trọng số: Mức ưu tiên gửi cho Gemini AI (mặc định 1.00× dưới 30 lệnh; từ 30 lệnh trở đi tự chỉnh mượt trong khoảng 0.40× đến 1.50× theo PF).',
      'PnL: Tổng số tiền lời/lỗ ($) cộng dồn từ các lệnh có góp mặt nguồn tin đó.',
    ],
  },
  {
    tag: 'Kỹ năng Bot & AI rút kinh nghiệm',
    badge: 'Hỏi đáp #41',
    title: 'Bot hiện đã có những kỹ năng nào của trader chuyên nghiệp, còn thiếu gì? Gemini có tự nhận xét các lệnh đã đóng không?',
    summary:
      'Bot đã có đủ kỷ luật quản trị vốn cấp quỹ và 4 chỉ báo xu hướng cơ bản (EMA, MACD, RSI, ATR), nhưng CHƯA có đọc đa khung thời gian (MTF), cấu trúc kháng cự/hỗ trợ và CHƯA có tính năng Gemini tự nhận xét sau khi đóng lệnh.',
    steps: [
      'ĐÃ CÓ: 4 chỉ báo nến 15m (EMA 9/21/50, MACD, RSI), SL/TP động theo ATR(14), Cổng rủi ro 5% MT5, Portfolio Heat 10%, Lọc Spread, USD Correlation Guard, Pre-News Exit trước tin Đỏ 15p, Dời SL khóa lãi 55% TP, Time-Stop 8h, Tự cân trọng số nguồn tin.',
      'CHƯA CÓ: Phân tích đa khung thời gian (so khung 15m với xu hướng lớn 4h/1d), đọc vùng Kháng cự/Hỗ trợ & mẫu hình nến (Price Action), và bộ lọc phân biệt thị trường đi ngang vs có sóng (ADX).',
      'Về Gemini tự rút kinh nghiệm: Hiện Gemini chỉ chấm điểm TRƯỚC khi vào lệnh. Sau khi đóng lệnh mới chỉ có thống kê toán học (WR, PF, Trọng số), chưa có nút "AI Nhận xét & Rút kinh nghiệm lệnh đã đóng".',
    ],
  },
  {
    tag: 'Elder Impulse & Danh sách luật',
    badge: 'Hỏi đáp #42 • Đã áp dụng',
    title: 'Hệ thống Elder Impulse là gì? Hệ thống Bot hiện tại đang chạy TẤT CẢ bao nhiêu quy tắc?',
    summary:
      'Elder Impulse là hệ thống kiểm duyệt của Dr. Alexander Elder (sách Trading for a Living) dùng độ dốc MACD Histogram để cấm vào lệnh ngược gia tốc dòng tiền — đã chứng minh chặn 7/7 lệnh thua (-$36.93) trên tài khoản của bạn.',
    steps: [
      'Luật Elder Impulse (vừa bật): Cấm BUY khi MACD âm đang giảm sâu (MACD âm giảm); cấm SELL khi MACD dương đang tăng mạnh (MACD dương tăng).',
      'Lọc Tin trực tiếp (Direct News Guard — vừa bật): Bắt buộc mã đó có ≥ 1 bài báo nhắc trực tiếp tới chính mã đó trong 24h qua (tránh lấy tin MACRO chung đánh NAS100).',
      'Toàn bộ 10 luật đang chạy trong Bot: (1) 70% AI + 30% TA + 1H MTF (±10/-15), (2) AI–TA Alignment, (3) Elder Impulse MACD, (4) Direct News Guard, (5) Cổng rủi ro 5% MT5 & Portfolio Heat 10%, (6) Lọc Spread ≤25% SL, (7) USD Correlation ≤2 lệnh, (8) News Guard ±15p & Pre-News Exit 15p, (9) Trailing 2 nấc (55%→+15%, 75%→+45%), (10) Time-Stop 8h + Cầu dao lỗ -10%/Bot + Bỏ qua mã đóng cửa cuối tuần.',
    ],
  },
];

const QA_PAGE_SIZE = 6;

export const AlgorithmsPage: React.FC = () => {
  const navigate = useNavigate();
  const [detail, setDetail] = useState<DetailModalContent | null>(null);
  const [qaPage, setQaPage] = useState<number>(1);

  const totalQaPages = Math.max(1, Math.ceil(REAL_CASES.length / QA_PAGE_SIZE));
  const pagedCases = REAL_CASES.slice((qaPage - 1) * QA_PAGE_SIZE, qaPage * QA_PAGE_SIZE);

  return (
    <div className="flex-1 overflow-y-auto p-5 max-w-[1360px] w-full mx-auto space-y-5">
      {/* Header */}
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-3">
          <button
            onClick={() => navigate('/dashboard')}
            title="Quay lại Dashboard"
            className="p-2 rounded-lg bg-terminal-panel hover:bg-terminal-hover border border-terminal-border text-slate-300 hover:text-white transition"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h1 className="text-base font-bold text-white">Thuật toán &amp; Quy tắc vận hành Bot</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              Bấm vào bất kỳ bước, chỉ báo, lớp bảo vệ hay tình huống nào để xem giải thích chi tiết kèm ví dụ
            </p>
          </div>
        </div>
      </div>

      {/* 1. Compact 4-Step Pipeline (Clickable for full detail popup) */}
      <section className="space-y-2">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
          1. Luồng ra quyết định (4 bước)
        </h2>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {PIPELINE_STEPS.map((st, idx) => (
            <button
              key={st.num}
              type="button"
              onClick={() => setDetail(st)}
              title={`Click để xem giải thích chi tiết Bước ${st.num}: ${st.title}`}
              className="relative text-left bg-terminal-panel hover:bg-terminal-hover/60 border border-terminal-border hover:border-terminal-accent/50 rounded-xl p-4 space-y-2 transition group"
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-black text-terminal-accent">{st.num}</span>
                {st.icon}
              </div>
              <div className="text-sm font-bold text-white group-hover:text-terminal-accent transition flex items-center justify-between">
                <span>{st.title}</span>
                <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-terminal-accent" />
              </div>
              <ul className="space-y-0.5 text-[11px] text-slate-400">
                {st.shortPoints.map((p, i) => (
                  <li key={i}>• {p}</li>
                ))}
              </ul>
              {idx < PIPELINE_STEPS.length - 1 && (
                <ArrowRight className="hidden md:block w-4 h-4 text-slate-600 absolute -right-3.5 top-1/2 -translate-y-1/2 z-10 pointer-events-none" />
              )}
            </button>
          ))}
        </div>
      </section>

      {/* 2. Hybrid Scoring + Clickable TA Indicators */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              2. Công thức Chấm điểm Lai
            </h2>
            <span className="font-mono text-xs text-terminal-accent font-bold">
              Tổng = 70% AI + 30% TA
            </span>
          </div>

          <div className="h-7 w-full rounded-lg overflow-hidden flex font-mono text-xs font-bold">
            <div className="w-[70%] bg-terminal-accent text-black flex items-center justify-center">
              70% Tin tức &amp; Gemini AI
            </div>
            <div className="w-[30%] bg-sky-500 text-black flex items-center justify-center">
              30% Kỹ thuật
            </div>
          </div>

          <div className="bg-terminal-bg border border-terminal-border rounded-xl p-3.5 space-y-2">
            <div className="h-4 w-full rounded-full overflow-hidden flex text-[10px] font-mono font-bold">
              <div className="w-[38%] bg-terminal-down/80 text-white flex items-center justify-center">
                SELL (≤ -24)
              </div>
              <div className="w-[24%] bg-slate-700 text-slate-300 flex items-center justify-center">
                ĐỨNG NGOÀI
              </div>
              <div className="w-[38%] bg-terminal-up/80 text-black flex items-center justify-center">
                BUY (≥ +24)
              </div>
            </div>
            <div className="flex justify-between font-mono text-[10px] text-slate-500">
              <span>-100</span>
              <span className="text-terminal-down">-24</span>
              <span>0</span>
              <span className="text-terminal-up">+24</span>
              <span>+100</span>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-terminal-panel border border-terminal-border rounded-xl p-5 flex flex-col">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
              4 Chỉ báo Kỹ thuật (30%)
            </h2>
            <span className="text-[10px] text-slate-500">Bấm từng dòng để xem chi tiết</span>
          </div>
          <div className="divide-y divide-terminal-border/50">
            {TA_INDICATORS.map((ind) => (
              <button
                key={ind.name}
                type="button"
                onClick={() => setDetail(ind)}
                title={`Click để xem cách tính chi tiết ${ind.name}`}
                className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-terminal-hover/60 flex items-center justify-between gap-2 text-xs text-left transition group"
              >
                <span className="font-semibold text-white group-hover:text-terminal-accent">
                  {ind.name}
                </span>
                <div className="flex items-center gap-3 font-mono">
                  <span className="text-terminal-accent font-bold">{ind.weight}</span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-600 group-hover:text-white" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Visual SL/TP Ladder + Clickable 4 Risk Guards */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Target className="w-4 h-4 text-terminal-accent" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                3. Cắt lỗ (SL), Chốt lời (TP) &amp; Dời SL khóa lãi
              </h2>
            </div>
            <span className="font-mono text-xs text-terminal-up font-bold">R:R = 1 : 1.67</span>
          </div>

          <div className="bg-terminal-bg border border-terminal-border rounded-xl p-4 space-y-3">
            <div className="relative pt-6 pb-6">
              <div className="h-2.5 w-full rounded-full bg-slate-800 relative">
                <div className="absolute left-0 top-0 h-full w-[37.5%] rounded-l-full bg-terminal-down/60" />
                <div className="absolute left-[37.5%] top-0 h-full w-[62.5%] rounded-r-full bg-terminal-up/60" />
              </div>
              <div className="absolute left-0 top-0 text-[11px] font-mono font-bold text-terminal-down">
                SL (-1.5×ATR)
              </div>
              <div className="absolute left-[37.5%] -translate-x-1/2 top-0 text-[11px] font-mono font-bold text-white">
                Entry
              </div>
              <div className="absolute left-[72%] -translate-x-1/2 top-0 text-[11px] font-mono font-bold text-terminal-accent">
                55% TP
              </div>
              <div className="absolute right-0 top-0 text-[11px] font-mono font-bold text-terminal-up">
                TP (+2.5×ATR)
              </div>
              <div className="absolute left-[44%] -translate-x-1/2 bottom-0">
                <span className="text-[10px] font-mono text-terminal-accent bg-terminal-accent/10 border border-terminal-accent/30 px-2 py-0.5 rounded-full whitespace-nowrap">
                  SL dời lên +10% TP (khóa lãi)
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-terminal-down" />
              <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                4 Lớp bảo vệ vốn
              </h2>
            </div>
            <span className="text-[10px] text-slate-500">Bấm để xem chi tiết</span>
          </div>
          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {RISK_GUARDS.map((g) => (
              <button
                key={g.shortTitle}
                type="button"
                onClick={() => setDetail(g)}
                title={`Click để xem chi tiết: ${g.title}`}
                className="text-left bg-terminal-bg hover:bg-terminal-hover/60 border border-terminal-border hover:border-terminal-accent/50 rounded-lg p-3 transition group"
              >
                <div className={`font-mono font-bold text-sm ${g.color}`}>{g.shortTitle}</div>
                <div className="text-slate-400 text-[11px] mt-0.5 flex items-center justify-between">
                  <span>{g.shortSub}</span>
                  <ChevronRight className="w-3 h-3 text-slate-600 group-hover:text-white" />
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* 4. Visual 24h Timeline (Clean Single Bar with Centered Labels & Exact Hour Ticks) */}
      <section className="bg-terminal-panel border border-terminal-border rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
            4. Lịch trực 24h của 5 Bot (Giờ VN — Không trùng ca)
          </h2>
          <span className="text-[11px] text-slate-500">
            Tối đa 1 lệnh/Bot • 2 Bot/mã • Khoảng tối là giờ nghỉ
          </span>
        </div>

        <div className="space-y-1.5">
          <div className="relative h-12 bg-terminal-bg border border-terminal-border rounded-lg overflow-hidden">
            {TIMELINE_BLOCKS.map((blk) => (
              <div
                key={`${blk.label}-${blk.start}`}
                style={{
                  left: `${(blk.start / 24) * 100}%`,
                  width: `${((blk.end - blk.start) / 24) * 100}%`,
                }}
                title={blk.tip}
                className={`absolute inset-y-1 ${blk.bg} rounded-md flex flex-col items-center justify-center leading-tight px-1 select-none`}
              >
                <span className="text-xs font-mono font-bold truncate">{blk.label}</span>
                {blk.sub && (
                  <span className="text-[10px] font-mono opacity-85 truncate">{blk.sub}</span>
                )}
              </div>
            ))}
          </div>

          {/* Exact proportional hour ticks aligned with block edges */}
          <div className="relative h-4 font-mono text-[10px] text-slate-500">
            {TIMELINE_TICKS.map((h) => (
              <span
                key={h}
                style={{ left: `${(h / 24) * 100}%` }}
                className={`absolute top-0 ${
                  h === 0
                    ? 'translate-x-0'
                    : h === 24
                    ? '-translate-x-full'
                    : '-translate-x-1/2'
                }`}
              >
                {String(h).padStart(2, '0')}h
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 5. Paginated Real-World Scenarios & Q&A List (Opens Rich Detail Popup) */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
              5. Hỏi đáp &amp; Tình huống thực tế (Bấm câu hỏi để mở giải thích chi tiết)
            </h2>
            <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-terminal-panel border border-terminal-border text-slate-400">
              {REAL_CASES.length} câu hỏi
            </span>
          </div>
          {totalQaPages > 1 && (
            <div className="flex items-center gap-1.5 text-xs font-mono">
              <button
                type="button"
                disabled={qaPage <= 1}
                onClick={() => setQaPage((p) => Math.max(1, p - 1))}
                title="Trang trước"
                className="p-1.5 rounded-lg bg-terminal-panel hover:bg-terminal-hover disabled:opacity-35 disabled:cursor-not-allowed border border-terminal-border text-slate-300 transition"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              {Array.from({ length: totalQaPages }, (_, i) => i + 1).map((pageNum) => (
                <button
                  key={pageNum}
                  type="button"
                  onClick={() => setQaPage(pageNum)}
                  className={`min-w-[28px] h-7 px-2 rounded-lg border text-xs font-bold transition ${
                    qaPage === pageNum
                      ? 'bg-terminal-accent text-black border-terminal-accent'
                      : 'bg-terminal-panel hover:bg-terminal-hover border-terminal-border text-slate-300'
                  }`}
                >
                  {pageNum}
                </button>
              ))}
              <button
                type="button"
                disabled={qaPage >= totalQaPages}
                onClick={() => setQaPage((p) => Math.min(totalQaPages, p + 1))}
                title="Trang sau"
                className="p-1.5 rounded-lg bg-terminal-panel hover:bg-terminal-hover disabled:opacity-35 disabled:cursor-not-allowed border border-terminal-border text-slate-300 transition"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {pagedCases.map((item, idx) => (
            <button
              key={`${qaPage}-${idx}`}
              type="button"
              onClick={() => setDetail(item)}
              title="Click để mở popup giải thích chi tiết kèm ví dụ thực tế"
              className="bg-terminal-panel hover:bg-terminal-hover/60 border border-terminal-border hover:border-terminal-accent/50 rounded-xl px-4 py-3 flex items-center justify-between gap-3 text-left transition group"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <HelpCircle className="w-4 h-4 text-terminal-accent shrink-0" />
                <div className="min-w-0">
                  <span className="text-[10px] font-mono uppercase px-1.5 py-0.2 rounded bg-terminal-bg border border-terminal-border text-slate-400 mr-2">
                    {item.tag}
                  </span>
                  <span className="text-xs font-medium text-slate-200 group-hover:text-white">
                    {item.title}
                  </span>
                </div>
              </div>
              <ChevronRight className="w-4 h-4 text-slate-500 group-hover:text-terminal-accent shrink-0" />
            </button>
          ))}
        </div>
      </section>

      {/* Rich Detail Popup Modal */}
      {detail && (
        <div
          onClick={() => setDetail(null)}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-terminal-panel border border-terminal-accent/50 rounded-2xl overflow-hidden shadow-2xl"
          >
            <div className="px-5 py-4 border-b border-terminal-border flex items-start justify-between gap-3">
              <div>
                <span className="text-[10px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-terminal-accent/15 text-terminal-accent">
                  {detail.badge}
                </span>
                <h3 className="text-sm font-bold text-white mt-2 leading-snug">{detail.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setDetail(null)}
                title="Đóng cửa sổ"
                className="p-1.5 rounded-lg hover:bg-terminal-hover text-slate-400 hover:text-white shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-xs max-h-[75vh] overflow-y-auto">
              <p className="text-slate-200 leading-relaxed">{detail.summary}</p>

              {detail.steps && detail.steps.length > 0 && (
                <div className="bg-terminal-bg border border-terminal-border rounded-xl p-3.5 space-y-2">
                  <div className="text-[11px] font-semibold uppercase text-slate-400">
                    Cơ chế chi tiết
                  </div>
                  <ul className="space-y-1.5 text-slate-300 leading-relaxed">
                    {detail.steps.map((s, i) => (
                      <li key={i} className="flex items-start gap-2">
                        <span className="text-terminal-accent font-mono font-bold">{i + 1}.</span>
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.example && (
                <div className="bg-emerald-500/5 border border-emerald-500/30 rounded-xl p-3.5 space-y-1">
                  <div className="text-[11px] font-semibold uppercase text-terminal-up">
                    Ví dụ thực tế
                  </div>
                  <p className="text-slate-200 leading-relaxed">{detail.example}</p>
                </div>
              )}

              {detail.note && (
                <div className="bg-amber-500/5 border border-amber-500/30 rounded-xl p-3.5 text-amber-200/90 leading-relaxed">
                  {detail.note}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
