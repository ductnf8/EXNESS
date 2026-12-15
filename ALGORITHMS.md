# TÀI LIỆU THUẬT TOÁN — EXNESS ALGO TERMINAL (Đồng bộ 100% theo mã nguồn hiện tại)

> **Cập nhật lần cuối:** 11/12/2026  
> **Nguyên tắc đồng bộ & Kiểm chứng bắt buộc:**  
> 1. Mọi thay đổi liên quan đến thuật toán, bộ lọc, SL/TP, quản trị rủi ro hoặc Gemini AI đều phải **cập nhật ngay vào file này** để khớp 100% với mã nguồn thật ([bot_engine.py](backend/app/services/bot_engine.py), [ai_analyst.py](backend/app/services/ai_analyst.py), [news_intel.py](backend/app/services/news_intel.py), [mt5_broker.py](backend/app/services/mt5_broker.py)).  
> 2. **Backtest-First Rule:** Bất kỳ chỉnh sửa thuật toán nào (kể cả nhỏ) đều **bắt buộc phải chạy Backtest/Replay so sánh Bản Cũ vs Bản Mới** trên `market.db` (tối thiểu `300–500` lệnh kỹ thuật / `6–12 tháng` và toàn bộ `sentiment_snapshots`) rồi gửi bảng kết quả để người dùng kiểm tra.

---

## 1. Luồng ra quyết định của 1 Bot (4 bước)

```text
[1. Chốt chặn an toàn] ──▶ [2. Dữ liệu Real-Time]    ──▶ [3. Chiến lược Bot]         ──▶ [4. Cổng Rủi ro MT5 & Khớp lệnh]
 • Đúng khung giờ VN        • Nến 15m/1h từ Exness MT5    • HYBRID_NEWS (AI + TA)        • Neo SL/TP theo giá live MT5 (ask/bid)
 • 0 lệnh đang mở           • Tính chỉ báo trên nến ĐÓNG  • HOẶC MOMENTUM_BREAKOUT       • Chặn lệch giá (SL thật ≥ 80% chuẩn)
 • Lỗ ngày < -10% quỹ Bot   • 13 nguồn RSS kéo mỗi 4p     • AI–TA Alignment / Veto       • Rủi ro ≤ 5% Equity • Tổng mở ≤ 10%
 • Không vướng News Guard   • Gemini Event-Driven + Age   • Elder Impulse MACD           • SL Cooldown 60p/mã • Shadow Mode
```

---

## 2. Nguồn dữ liệu Real-Time & Gemini AI

### 2.1. Dữ liệu nến & giá (Real-Time 100% từ Exness MT5)
* **Nến `1m / 5m / 15m / 1h`:** Khi MT5 đang kết nối, [market_data.py](backend/app/services/market_data.py) lấy nến trực tiếp bằng `mt5.copy_rates_from_pos()` cho **cả 10 mã** (`USOILm`, `XAUUSDm`, `XAGUSDm`, `BTCUSDm`, `ETHUSDm`, `SOLUSDm`, `EURUSDm`, `GBPUSDm`, `USDJPYm`, `USTECm`) — cache `5 giây` (15m) và `30 giây` (1h), loại bỏ hoàn toàn độ trễ / lệch giá Yahoo Futures vs Spot.
* **Chống Repaint (Anti-Repaint):** Toàn bộ chỉ báo kỹ thuật (`EMA`, `RSI`, `MACD`, `ATR`, `ADX`, `Donchian 20`, `1H MTF`) chỉ tính trên **cây nến đã ĐÓNG CỬA (`candles[:-1]`)**, bỏ qua cây nến đang chạy dở.

### 2.2. Thu thập tin tức (4 phút) & Lọc tin chuẩn
* **13 nguồn tin lớn** kéo định kỳ mỗi **`4 phút` (`240s`)** ([main.py](backend/app/main.py)): `OilPrice`, `EIA Energy`, `FXStreet News`, `FXStreet Analysis`, `ForexLive`, `Investing Forex`, `Investing Commodities`, `CNBC Markets`, `MarketWatch`, `CoinDesk`, `Cointelegraph`, `The Block`, `Decrypt` + Lịch kinh tế `ForexFactory` (15p) + `Fear & Greed` (30p).
* **Backoff riêng khi gặp `429`:** Nếu 1 nguồn (VD `CoinDesk`) trả lỗi `429 Too Many Requests`, chỉ giãn riêng nguồn đó `20 phút`, không ảnh hưởng 12 nguồn còn lại.
* **Lọc từ khóa chuẩn (`regex` ranh giới từ):** Loại bỏ gán mặc định trên `Investing Commodities`, bỏ `"fed"/"powell"` khỏi `NAS100` (chuyển về `MACRO`), loại trừ thành ngữ gây nhầm lẫn (`"silver lining"`, `"gold medal"`, `"olive oil"`...).

### 2.3. Gemini AI — Event-Driven Cache, Độ tươi & Trọng số thích ứng
* **Model:** `gemini-3.1-flash-lite` (có fallback `gemini-flash-latest`, `gemini-3.8-flash` và `Lexicon Engine`), đọc tối đa **25 bài mới nhất / mã**.
* **Event-Driven Cache ([ai_analyst.py](backend/app/services/ai_analyst.py)):**
  * Nếu mã có **bài báo mới vừa về** → gọi Gemini chấm lại sau tối thiểu **`4 phút`**.
  * Nếu **chưa có bài mới** → giữ cache tới **`30 phút`** để tiết kiệm quota miễn phí.
* **Độ tươi của tin (`Article Age`):** Gắn thời gian đăng (`10p trước`, `3h trước`...) vào từng bài và hướng dẫn Gemini ưu tiên tin mới `< 2 giờ` hơn tin cũ `> 8 giờ`.
* **Tự cân trọng số nguồn tin (`Adaptive Source Weighting`):** Chỉ ghi nhận kết quả thắng/thua cho **những nguồn thực sự đồng thuận cùng chiều với lệnh** (không phạt oan nguồn Trung lập hoặc ngược chiều). Khi 1 nguồn đạt **`≥ 30 lệnh đóng`** (gồm cả lệnh thật + Shadow Lab), tự điều chỉnh trọng số theo Profit Factor (Bayesian Shrinkage, biên độ `0.40× – 1.50×`) và truyền thẳng vào prompt Gemini. Cảnh báo **`⚠ Kém`** khi `≥ 20 lệnh` mà `WR < 40%` hoặc `PF < 0.8`.
* **Hiển thị đồng thuận nguồn:** Chỉ chia trên số nguồn thực sự có nhận định xu hướng (loại nguồn trung lập `-14.9 → +14.9`), dạng `X/Y nguồn (có ttin) tăng/giảm`.

---

## 3. Hai chế độ Chiến lược của 5 Bot (`strategy_mode`)

### Chế độ A — `HYBRID_NEWS` (Mặc định: Bot #1, Bot #2, Bot #5)
$$\text{Điểm Tổng} = 0.70 \times \text{Điểm AI/Tin tức} + 0.30 \times \text{Điểm Kỹ thuật (TA)} + \text{Bối cảnh 1H}$$

* **Kỹ thuật khung `15m` (`-100 → +100`):**
  | Chỉ báo | Tăng (`+`) | Giảm (`-`) | Trọng số |
  | :--- | :--- | :--- | :---: |
  | **EMA 9 vs EMA 21** | EMA 9 > EMA 21 | EMA 9 < EMA 21 | `±30` |
  | **Giá vs EMA 50** | Giá trên EMA 50 | Giá dưới EMA 50 | `±20` |
  | **MACD (12, 26, 9)** | Histogram dương (tăng / giảm) | Histogram âm (giảm / tăng) | `±25 / ±12` |
  | **RSI (14)** | Vùng `52–68` (hoặc `< 25`) | Vùng `32–48` (hoặc `> 75`) | `±20 / ±15` |
* **Bối cảnh `1H` (MTF):** `EMA 20 vs EMA 50` trên nến `1h` đã đóng — thuận sóng `+10`, ngược sóng `-15`.
* **Điều kiện vào lệnh (phải thỏa đồng thời):**
  1. `|Điểm Tổng| ≥ 24`
  2. **AI–TA Alignment:** BUY khi `AI ≥ +15` VÀ `TA ≥ 0`; SELL khi `AI ≤ -15` VÀ `TA ≤ 0`.
  3. **Elder Impulse Guard:** Cấm BUY khi `MACD âm giảm`; cấm SELL khi `MACD dương tăng`.
  4. **Anti-Chasing RSI Guard:** Cấm mua đuổi khi `RSI(14) > 72`, cấm bán đuổi khi `RSI(14) < 30`.
  5. **Binance Futures Funding Rate Guard (cho `BTC/ETH/SOL`):** Lấy live miễn phí từ `fapi.binance.com` (cache 5p) — cấm BUY khi `Funding ≥ +0.05%/8h` (quá nóng Long Squeeze), cấm SELL khi `Funding ≤ -0.05%/8h` (Short Squeeze).
  6. **Direct News Guard:** Bắt buộc có `≥ 1 bài báo` nhắc trực tiếp tới chính mã đó trong 24 giờ gần nhất.
  7. **Lọc danh mục `AUTO`:** Loại bỏ **`USD/JPY`** khỏi quét tự động (`PF = 0.61` trên 2 năm Backtest).

### Chế độ B — `MOMENTUM_BREAKOUT` (Mặc định: Bot #3, Bot #4)
* Dùng để bắt sóng phá vỡ nhanh khi tin tức RSS chưa kịp ra; **AI chỉ giữ quyền phủ quyết (Veto)** khi ngược chiều mạnh.
* **Điều kiện vào lệnh (phải thỏa đồng thời trên nến `15m` đã đóng):**
  1. **Donchian(20) Breakout:** Giá đóng nến phá đỉnh (BUY) hoặc thủng đáy (SELL) của 20 nến trước đó.
  2. **Thân nến mạnh:** `|Close − Open| ≥ 0.45 × ATR(14)` và đóng cùng chiều phá vỡ.
  3. **Có xu hướng thật:** `ADX(14) ≥ 22`.
  4. **Khối lượng xác nhận:** `Volume ≥ 1.2× trung bình 20 nến` *(khi sàn có tick_volume > 0)*.
  5. **Đồng thuận TA & 1H:** `TA ≥ +50` (BUY) hoặc `TA ≤ -50` (SELL), thuận `Elder Impulse`, và khung `1H` không ngược chiều mạnh.
  6. **AI Veto:** BUY yêu cầu `AI > -25`; SELL yêu cầu `AI < +25`.

---

## 4. Công thức SL / TP & 8 Lớp Quản trị Rủi ro

* **Phương pháp:** **ATR-Based Volatility Stop & Target** *(J. Welles Wilder — `ATR(14)` khung `15m`)*.
* **Neo giá Live MT5 & Tách công thức SL/TP theo nhóm tài sản:** Lấy trực tiếp `ask` (BUY) / `bid` (SELL) từ Exness MT5 trước khi tính:
  * **Nhóm Forex (`EUR/USD`, `GBP/USD`):** Bỏ sàn cứng `0.25%` (vốn gây 65–70% `TIME_STOP`), dùng thuần `SL = max(1.5×ATR, 0.05% giá)` và `TP = 2.2×ATR` (`R:R = 1 : 1.47`).
  * **Nhóm Hàng hóa / Crypto / Chỉ số (`USOIL`, `XAU`, `XAG`, `BTC`, `ETH`, `SOL`, `NAS100`):**
    $$\text{SL\_dist} = \max\big(1.5 \times \text{ATR(14)},\; 0.25\% \times \text{Giá live MT5}\big), \quad \text{TP\_dist} = 1.67 \times \text{SL\_dist} \approx 2.5 \times \text{ATR(14)}$$

| # | Lớp bảo vệ | Quy tắc đang chạy thật | Tác dụng |
| :---: | :--- | :--- | :--- |
| **1** | **Chặn lệch giá SL** | Từ chối lệnh nếu khoảng SL thực tế trên MT5 `< 80%` SL chuẩn | Chống vĩnh viễn lỗi lệch sàn / phóng đại lot |
| **2** | **Cổng Rủi ro MT5 & Portfolio Heat** | Đo bằng `mt5.order_calc_profit()`: 1 lệnh **`≤ 5%` Equity**; tổng mở (không tính Shadow & lệnh đã dời dương) **`≤ 10%` Equity** | Chặn lệnh `min_vol` quá cỡ, tự chuyển mã #2 |
| **3** | **SL Cooldown 60 phút** | Mã vừa dính `SL_HIT` lỗ (`PnL < 0`) → cấm toàn hệ thống vào lại mã đó trong **60 phút** | Chống bắn liên thanh nhiều lệnh vào 1 cái bẫy |
| **4** | **Lọc Spread & Cuối tuần** | Bỏ qua nếu `Spread > 25% SL` • T7–CN chỉ quét `BTC`, `ETH`, `SOL` | Né phí chênh lệch cao và lỗi `Market closed` |
| **5** | **USD Correlation Guard** | Tối đa **2 lệnh mở cùng chiều USD** trên nhóm `EUR/USD`, `GBP/USD`, `USD/JPY`, `XAU/USD`, `XAG/USD` | Giảm rủi ro 1 tin Mỹ quét nhiều Bot |
| **6** | **News Guard ±15p & Pre-News Exit** | Chặn mở lệnh `±15p` quanh tin Đỏ • Tự đóng lệnh đang mở trước tin Đỏ lớn `15p` (`NFP`, `CPI`, `FOMC`, `GDP`, `Powell`...) — **đã mở rộng sang cả Crypto (`BTC/ETH/SOL`) trước tin `FOMC / CPI / Lãi suất Fed / Powell`** | Không ôm lệnh lao vào bão trượt giá |
| **7** | **Trailing 2 nấc (quét mỗi 5 giây)** | • **≥ 55% TP** → dời SL khóa **`+15% TP`**<br>• **≥ 75% TP** → dời SL khóa **`+45% TP`**<br>• **Time-Stop:** Tự đóng sau **8 giờ** • **Cầu dao lỗ ngày:** `-10%`/Bot | Bám sát giá khóa lãi nhanh, cắt lệnh đi ngang |
| **8** | **Chế độ `Shadow Mode` & `Shadow Lab`** | • **Bot Shadow (Bot #1, #4):** chạy nháp theo giá live Exness, không gửi lệnh MT5.<br>• **Shadow Lab (`bot_id = 0`):** chạy ngầm 24/7, dùng ké điểm Gemini có sẵn (**0 tốn thêm quota**), mở song song tối đa **5 thị trường khác nhau** để gom mẫu đo độ chuẩn nguồn tin nhanh gấp 5 lần.<br>• Tách riêng hoàn toàn vào tab **`Shadow`** trên Dashboard (không lẫn vào lịch sử & vốn thật). | Kiểm chứng Bot yếu & đo độ chính xác từng nguồn tin theo từng thị trường an toàn |

---

## 5. Lịch trực 24h & Trạng thái hiện tại của 5 Bot (Giờ VN)

| Bot | Khung giờ (VN) | Magic | Chiến lược | Chế độ hiện tại |
| :--- | :---: | :---: | :--- | :---: |
| **Bot #1 — Phiên Á** | `07:00 – 11:00` | `1001` | `HYBRID_NEWS` | Đánh thật (Demo) |
| **Bot #2 — Á → Âu** | `11:00 – 14:00` | `1002` | `HYBRID_NEWS` | Đánh thật (Demo) |
| **Bot #3 — Phiên Âu** | `14:00 – 18:00` | `1003` | `MOMENTUM_BREAKOUT` | Đánh thật (Demo) |
| **Bot #4 — Âu → Mỹ** | `19:00 – 23:00` | `1004` | `MOMENTUM_BREAKOUT` | Đánh thật (Demo) |
| **Bot #5 — Cuối Mỹ** | `23:00 – 03:00` | `1005` | `HYBRID_NEWS` | Đánh thật (Demo) |
