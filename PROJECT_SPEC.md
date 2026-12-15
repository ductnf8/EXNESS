# TÀI LIỆU ĐẶC TẢ DỰ ÁN — AUTO-TRADING & MARKET INTELLIGENCE WEB

> **Trạng thái:** Đang hoàn thiện đặc tả (Giai đoạn thảo luận & chốt kiến trúc)  
> **Cập nhật lần cuối:** 2026-11-30  
> **Mục đích file:** Ghi lại toàn bộ yêu cầu đã thống nhất, kiến trúc đề xuất và các điểm cần kiểm chứng trước khi lập trình.

---

## 1. Mục tiêu cốt lõi (Đã chốt)

Xây dựng một **ứng dụng Web tự động phân tích thị trường và tự động giao dịch bằng quỹ ảo (Paper Auto-Trading)** dựa trên dữ liệu giá chuẩn xác kết hợp tổng hợp tin tức/nhận định từ các nguồn chuyên gia uy tín.

* **Vai trò của người dùng:** Chủ yếu là **XEM, GIÁM SÁT và KIỂM CHỨNG** (không cần giao diện tự bấm đặt lệnh thủ công vì người dùng đã giao dịch/thử nghiệm thủ công trên Exness).
* **Cơ chế vận hành:** Có nút công tắc **Bật / Tắt Auto-Trade**. Khi bật, hệ thống tự động thu thập tin tức + phân tích biểu đồ → tự ra quyết định Mua/Bán (kèm Entry, SL, TP) → tự ghi nhận vào sổ quỹ ảo → tự chốt lời/cắt lỗ theo giá thực tế → thống kê tỷ lệ thắng/thua và lãi/lỗ.

---

## 2. Danh sách 10 tài sản ưu tiên theo dõi (Top 10 phổ biến)

Đề xuất cân bằng giữa Hàng hóa (Vàng, Dầu, Bạc), Forex chính, Crypto và Chỉ số Mỹ (tương ứng các mã giao dịch sôi động nhất trên Exness):

| # | Mã (Symbol) | Tên tài sản | Nhóm | Nguồn giá miễn phí đề xuất |
| :-: | :--- | :--- | :--- | :--- |
| 1 | `XAU/USD` | Vàng (Gold) | Hàng hóa | Twelve Data / Yahoo Finance (`GC=F`) |
| 2 | `USOIL` | Dầu thô WTI (Crude Oil) | Năng lượng | Twelve Data / Yahoo Finance (`CL=F`) |
| 3 | `BTC/USD` | Bitcoin | Crypto | Binance Public WebSocket / REST |
| 4 | `ETH/USD` | Ethereum | Crypto | Binance Public WebSocket / REST |
| 5 | `EUR/USD` | Euro / USD | Forex | Twelve Data / Yahoo Finance (`EURUSD=X`) |
| 6 | `GBP/USD` | Bảng Anh / USD | Forex | Twelve Data / Yahoo Finance (`GBPUSD=X`) |
| 7 | `USD/JPY` | USD / Yên Nhật | Forex | Twelve Data / Yahoo Finance (`JPY=X`) |
| 8 | `US30` / `NAS100` | Chỉ số Dow Jones / Nasdaq 100 | Chỉ số | Twelve Data / Yahoo Finance (`^NDX`) |
| 9 | `XAG/USD` | Bạc (Silver) | Hàng hóa | Twelve Data / Yahoo Finance (`SI=F`) |
| 10 | `SOL/USD` | Solana | Crypto | Binance Public WebSocket / REST |

*(Lưu ý: Danh sách này có thể cấu hình thêm/bớt trong phần cài đặt).*

---

## 3. Các phân hệ chức năng chính (Đã chốt)

### 3.1. Giao diện thị trường (Market Terminal)
* Hiển thị biểu đồ nến trực quan tương tự Exness Web Terminal (dùng **TradingView Lightweight Charts**).
* Bảng Watchlist Top 10 mã kèm giá real-time, % biến động 24h, trạng thái tín hiệu AI hiện tại.
* Hiển thị trực tiếp các điểm vào lệnh (Entry), Cắt lỗ (SL), Chốt lời (TP) của Bot ngay trên biểu đồ.

### 3.2. Trung tâm Tin tức, Chuyên gia & Biểu đồ tổng hợp (Intelligence Hub)
* Kết nối tự động tới các nguồn tin và phân tích uy tín (miễn phí):
  * **Lịch kinh tế:** ForexFactory Feed / Finnhub Economic Calendar (theo dõi tin mạnh: CPI, FED, Non-Farm...).
  * **Tin tức & Nhận định chuyên gia:** FXStreet, Reuters / MarketWatch RSS, Alpha Vantage News Sentiment, Finnhub News, Crypto Fear & Greed Index.
* **AI Tổng hợp (Google AI Studio — Gemini API):**
  * Đọc và tóm tắt tin tức định kỳ (15–30 phút/lần để tối ưu quota miễn phí).
  * Chấm điểm xu hướng định lượng (`-100` đến `+100`: Rất giảm → Trung lập → Rất tăng) theo định dạng chuẩn.
* **Biểu đồ trực quan cho người dùng xem nhanh:**
  * Đồng hồ đồng thuận (Sentiment Gauge: % Mua / % Bán / % Trung lập).
  * Biểu đồ đường xu hướng tâm lý thị trường theo thời gian so sánh với đường giá.
  * Danh sách tóm tắt tin nóng kèm mức độ tác động (Thấp / Trung bình / Cao).

### 3.3. Động cơ Auto-Trading & Thống kê kiểm chứng (Bot & Performance)
* **Kiến trúc chấm điểm lai (Hybrid Scoring):**
  * Kết hợp **Phân tích kỹ thuật (TA)** (EMA, RSI, MACD, ATR) + **Điểm tin tức/chuyên gia (AI Sentiment)** + **Bộ lọc rủi ro (Risk Guard)** (né tin bão mạnh, giới hạn lỗ tối đa trong ngày, giới hạn số lệnh mở đồng thời).
* **Quỹ ảo tự động (Virtual Portfolio):**
  * Tự khởi tạo số dư ảo (VD: \$10,000), có tính phí spread giả lập cho sát thực tế.
  * Tự động mở lệnh, theo dõi giá real-time để đóng lệnh khi chạm SL/TP.
* **Nhật ký kiểm toán (Audit Log) & Thống kê:**
  * Mỗi lệnh đều lưu lại lý do vào lệnh, điểm TA, điểm AI và danh sách tin tức đã dùng để ra quyết định.
  * Dashboard hiệu suất: **Win Rate (%)**, **Tổng Lãi/Lỗ (\$ và %)**, **Profit Factor**, **Max Drawdown**, **Đường cong vốn (Equity Curve)**, và xếp hạng độ chính xác theo từng nguồn tin/chiến lược.

### 3.4. Lưu trữ Biểu đồ & Tra cứu Giá lịch sử theo Ngày/Giờ (Time-Machine Lookup)
* Hệ thống tự động lưu dữ liệu nến (OHLCV) và tin tức vào Database nội bộ theo thời gian (múi giờ Việt Nam `UTC+7`).
* **Tra cứu tức thì theo Ngày & Giờ:** Người dùng nhập `Mã tài sản` + `Ngày` + `Giờ` (VD: `USOIL` lúc `23:00 Thứ Sáu 15/08/2025`):
  * Tự động dựng lại **biểu đồ nến tương tác** quanh khung giờ đó (VD: ±2 giờ) kèm đường đánh dấu chính xác tại mốc giờ đã chọn.
  * Hiển thị chi tiết giá Mở/Cao/Thấp/Đóng tại đúng thời điểm đó và các tin tức xảy ra lân cận.
  * Hỗ trợ tính năng **Lưu mốc (Bookmark)** kèm ghi chú để tra cứu lại chỉ với 1 click.

---

## 4. Công nghệ & Hạ tầng (Đã chốt định hướng)

* **Chi phí API:** Ưu tiên **100% Free Tier** cho toàn bộ nguồn giá, tin tức và AI.
* **AI Model:** **Google AI Studio (Gemini API)** — khuyên dùng `Gemini 2.5 Flash` (nhanh, miễn phí hạn mức cao, hỗ trợ xuất JSON chuẩn cho hệ thống chấm điểm).
* **Backend:** Python (**FastAPI**) + Scheduler nền + WebSocket đẩy dữ liệu real-time + `pandas`/`pandas-ta` cho chỉ báo kỹ thuật.
* **Frontend:** React / Next.js + **TradingView Lightweight Charts** + TailwindCSS + Recharts/ECharts (cho biểu đồ tổng hợp tin tức & hiệu suất).
* **Database:** **SQLite** (lưu cục bộ trên máy, nhẹ, sao lưu đơn giản, không cần cài thêm server DB).

---

## 5. Cấu hình Hệ thống 5 Bot Auto-Trade & Quản lý vốn (Đã chốt)

* **Số lượng Bot:** 5 con Bot hoạt động độc lập, mỗi con có công tắc Bật/Tắt riêng và **quỹ ảo khởi tạo \$20/Bot** (tổng vốn giả lập \$100 cho 5 Bot để so sánh hiệu suất công bằng 1-vs-1).
* **Chế độ Săn Thị trường theo Đồng thuận Tin tức (`AUTO — Top 10`):** Mặc định cả 5 Bot quét toàn bộ Top 10 thị trường theo trọng số **70% Tin tức/AI + 30% Kỹ thuật xác nhận**, tự chọn mã có đồng thuận nguồn tin mạnh nhất (tối đa 2 Bot cùng đánh 1 thị trường để kiểm soát rủi ro; vẫn hỗ trợ khóa 1 mã cố định trong Cài đặt).
* **Nguyên tắc Khác khung giờ (Anti-Overlap):** Các Bot có thể đánh cùng một thị trường (VD: cùng đánh `USOIL` hoặc `XAU/USD`) nhưng **bắt buộc khác khung giờ hoạt động** (múi giờ Việt Nam `UTC+7`). Hệ thống tự động kiểm tra chống trùng giờ khi người dùng tùy chỉnh:
  * **Bot 1 — Phiên Á:** `07:00 – 11:00`
  * **Bot 2 — Chuyển giao Á–Âu:** `11:00 – 14:00`
  * **Bot 3 — Phiên Âu:** `14:00 – 18:00`
  * **Bot 4 — Giao thoa Âu–Mỹ:** `19:00 – 23:00`
  * **Bot 5 — Cuối phiên Mỹ:** `23:00 – 03:00`
* **Quy tắc hết ca:** Khi hết khung giờ, Bot ngừng mở lệnh mới; lệnh đang mở tiếp tục chạy đến khi chạm SL hoặc TP (có tùy chọn đóng lệnh ngay khi hết giờ).
* **Quản lý vốn nhỏ (\$20):** Mặc định hỗ trợ tính khối lượng linh hoạt theo % rủi ro (2%–5%/lệnh ≈ \$0.40–\$1.00, tương đương tài khoản Cent trên Exness) để tránh cháy sớm do min-lot, kèm tùy chọn chuyển sang chế độ `Standard (min 0.01 lot)`.
* **Mã dầu thô:** Sử dụng `USOIL` (Dầu thô WTI quốc tế, chạy 24/5), không cần dữ liệu giá xăng bán lẻ Việt Nam.

---

## 6. Quy tắc Thiết kế Giao diện (UI/UX Guidelines)

* **Tối giản chữ (Low-Text, High-Signal):** Nhãn ngắn gọn 1–3 từ; ưu tiên con số lớn (`font-mono`) và chấm màu trạng thái; chi tiết dài (lý do AI, 5 link bài báo) đặt trong Modal khi người dùng click.
* **Phân cấp nút 3 bậc:**
  * *Primary (Vàng `#ffcf01`, chữ đen):* tối đa 1 nút hành động chính mỗi màn hình.
  * *Secondary (Nền tối, viền mảnh):* hành động phụ quan trọng (Cài đặt, Quét ngay, Tắt).
  * *Ghost / Icon-only:* nút tiện ích (Làm mới, Reset, Đóng) chỉ dùng icon + tooltip.
* **Tách biệt nhiệm vụ 5 trang:** `Dashboard` (Kiểm soát Lãi/Lỗ, Win Rate, Lịch sử lệnh) | `Thị trường` (Chart sạch + chọn bật/tắt đường lệnh từng Bot) | `5 Bot` (Điều khiển & cấu hình 5 Bot) | `Tin tức & AI` | `Tra cứu` (Ngày/Giờ).
* **Biểu đồ sạch mặc định:** Không tự động vẽ chồng tất cả đường lệnh lên chart; người dùng click vào icon Bot nào (`B4`, `B5`...) thì chỉ vẽ riêng lệnh của Bot đó và có thể bấm tắt bất cứ lúc nào.

---

## 7. Lộ trình triển khai

1. **Giai đoạn 1 (Hoàn thành):** Khung Web + Backend FastAPI + SQLite + Dữ liệu Top 10 mã (`USOIL`, `XAU/USD`, `BTC/USD`...) + Biểu đồ TradingView + Tra cứu biểu đồ theo ngày/giờ & Bookmark.
2. **Giai đoạn 2 (Hoàn thành):** Trung tâm Tin tức đa nguồn (OilPrice, FXStreet, MarketWatch, CoinDesk, Cointelegraph) + Lịch kinh tế ForexFactory + Fear & Greed Index + Google AI Studio (Gemini 2.5 Flash) + Biểu đồ đồng thuận chuyên gia.
3. **Giai đoạn 3 & 4 (Hoàn thành):** Động cơ 5 Bot Auto-Trade (\$20/Bot, khác khung giờ với kiểm tra Anti-Overlap) + Chấm điểm lai (Kỹ thuật EMA/RSI/MACD/ATR + Tin tức AI + News Guard) + Quỹ ảo tự động khớp SL/TP + Dashboard Kiểm chứng hiệu suất (Win Rate, Profit Factor, Equity Curve, Nhật ký kiểm toán & Độ chính xác từng nguồn tin).

---

## 8. Ghi nhớ, Nguyên tắc làm việc & Lộ trình kiểm chứng (User Standing Notes)

* **Tư duy phản biện bắt buộc:** Luôn đóng vai chuyên gia định lượng/quản trị rủi ro, phản biện thẳng bằng số liệu thực tế và tài liệu uy tín, **không hùa theo** nếu đề xuất của người dùng chưa hợp lý.
* **Quy tắc Backtest bắt buộc (Backtest-First Rule):** Mọi chỉnh sửa liên quan đến công thức chấm điểm, bộ lọc, SL/TP, Trailing hoặc chiến lược (kể cả thay đổi nhỏ) **BẮT BUỘC phải chạy Backtest & Replay so sánh Bản Cũ vs Bản Mới** trên dữ liệu `market.db` và gửi bảng kết quả kiểm chứng cho người dùng duyệt. Mức mẫu chuẩn an toàn: **`300–500` lệnh** (`6–12 tháng`, lý tưởng `1–2 năm` chia 2 nửa) cho Backtest Kỹ thuật và **toàn bộ `sentiment_snapshots` (`≥ 100` lệnh)** cho Replay AI+TA.
* **Đồng bộ tài liệu thuật toán:** Mỗi khi chỉnh sửa bất kỳ phần nào của thuật toán hoặc Gemini AI đều phải cập nhật đồng bộ ngay vào `ALGORITHMS.md`.
* **Lưu trữ Hỏi đáp:** Mọi câu hỏi về thuật toán và tình huống thực tế của người dùng đều được lưu vào trang `/algorithms` (`AlgorithmsPage.tsx`, có phân trang).
* **Bảo toàn kho dữ liệu lịch sử (`backend/data/market.db`):** Lưu vĩnh viễn toàn bộ tin tức từ 13 nguồn (`news_items`), điểm Gemini theo thời gian (`sentiment_snapshots`), nến lịch sử (`candles`) và lịch sử lệnh (`bot_trades`) — không tự động xóa — để phục vụ Replay Backtest sau này.
* **Đóng băng tham số kiểm chứng (từ `06/12/2026`):** Giữ nguyên `SL = 1.5×ATR`, `TP = 2.5×ATR`, `AI–TA Alignment`, `1H MTF`, `Trailing 2 nấc (55%→+15%, 75%→+45%)`, `Pre-News Exit`, `Cổng rủi ro 5%`, `USD Correlation Guard` chạy đủ **≥ 50 lệnh** (khoảng 1–2 tuần) trước khi chỉnh tham số tiếp (chống Overfitting).
* **Gợi nhắc nâng cấp khi đạt mốc 50 lệnh (hoặc khi có chuỗi thua):**
  1. **Kiểm chứng định lượng:** Chạy `Replay Backtest` trên `market.db`, `Regime Split` (tách hiệu suất Crypto vs Forex vs Hàng hóa), và `Monte Carlo Simulation` (đo Risk of Ruin).
  2. **Bộ lọc thuật toán (chờ duyệt sau khi xem dữ liệu 50 lệnh):** `News Freshness Decay` (giảm trọng số tin cũ >6–8h), `ADX(14)` (lọc thị trường đi ngang), `Donchian Channel` (nếu nhiều lệnh thua đâm vào đỉnh/đáy cũ), `News Reversal Exit`.
  3. **Hạ tầng chạy thật 24/7:** Chuyển lên **Windows VPS** + dùng tài khoản **Exness Standard Cent** khi nạp vốn thật ~\$100.
* **Ghi nhớ theo dõi Khung giờ × Thị trường (từ `15/12/2026`):** Khi Shadow Lab tích lũy đủ mẫu lớn (**≥ 300–500 lệnh Shadow** hoặc **sau 3–4 tuần** sao cho các khung giờ chính có ≥ 20–30 lệnh/mã), **bắt buộc chủ động nhắc lại người dùng** đánh giá biểu đồ Lãi/Lỗ theo khung giờ (`ShadowHourlyAnalytics.tsx`) + đối chiếu Backtest 2 năm để quyết định **có nên thiết lập bộ lọc đặt lệnh / né lệnh theo từng khung giờ (VN) cho từng thị trường** nhằm tăng tỉ lệ lệnh lãi và giảm tối đa lệnh lỗ hay không.


