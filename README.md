# EXNESS Algo Terminal — Market Intelligence & 5-Bot Auto-Trading System

Hệ thống Web phân tích thị trường tài chính, tổng hợp tin tức chuyên gia bằng **Google Gemini AI** và vận hành **5 Bot Auto-Trading quỹ ảo (\$20/Bot, khác khung giờ)** nhằm kiểm chứng thuật toán, tỷ lệ thắng (Win Rate) và độ chính xác của từng nguồn tin.

---

## Tính năng chính

1. **Thị trường trực quan (Top 10 mã):**
   * Theo dõi `USOIL`, `XAU/USD`, `BTC/USD`, `ETH/USD`, `EUR/USD`, `GBP/USD`, `USD/JPY`, `NAS100`, `XAG/USD`, `SOL/USD`.
   * Biểu đồ nến **TradingView Lightweight Charts** (`1m` → `1d`), cập nhật giá live qua WebSocket (`/ws/prices`), vẽ trực tiếp đường `Entry / TP / SL` của các Bot đang giao dịch.
2. **Tra cứu Ngày/Giờ (Time-Machine Lookup):**
   * Nhập bất kỳ mốc ngày & giờ Việt Nam (`UTC+7`) để dựng lại biểu đồ nến tương tác quanh thời điểm đó và lưu Bookmark kèm ghi chú vào SQLite.
3. **Trung tâm Tin tức & AI (Google AI Studio):**
   * Thu thập đa nguồn miễn phí: **OilPrice, FXStreet, MarketWatch, CoinDesk, Cointelegraph**, **Lịch Kinh tế ForexFactory** (kèm **News Guard**), và **Fear & Greed Index**.
   * Tích hợp **Gemini (`gemini-3.1-flash-lite`)** tóm tắt tiếng Việt, chấm điểm `-100 → +100` và vẽ biểu đồ đồng thuận chuyên gia.
4. **Hệ thống 5 Bot Auto-Trade (\$20/Bot — Chống trùng giờ):**
   * 5 Bot độc lập chạy theo 5 khung giờ khác nhau (`07–11h`, `11–14h`, `14–18h`, `19–23h`, `23–03h` VN), có bộ kiểm tra **Anti-Overlap**.
   * Chấm điểm lai (**55% Kỹ thuật `EMA/MACD/RSI/ATR` + 45% AI/Tin tức**), tự động đặt `SL/TP` theo ATR (`R:R 1:1.67`), **Auto-Breakeven** khi lời 1R, **Time-Stop** (8 giờ) và **Hồ sơ Kiểm toán Lệnh** lưu đầy đủ 5 đường link bài báo gốc.

---

## Cấu trúc dự án

```text
d:\EXNESS\
├── .gitignore              # Bảo vệ .env, database SQLite, venv, node_modules
├── PROJECT_SPEC.md         # Đặc tả yêu cầu & lộ trình dự án
├── README.md               # Hướng dẫn cài đặt & vận hành
├── start.ps1               # Script bật nhanh cả Backend + Frontend trên Windows
├── backend\                # FastAPI + SQLite + Market/News/AI/Bot Services
│   ├── .env                # Chứa GEMINI_API_KEY (cục bộ, không commit Git)
│   ├── .env.example        # Mẫu cấu hình biến môi trường
│   ├── requirements.txt    # Thư viện Python
│   ├── data\market.db      # Database SQLite lưu nến, tin tức, 5 Bot & lịch sử lệnh
│   └── app\
│       ├── main.py         # REST APIs, WebSocket & Background Loops
│       ├── config.py       # Cấu hình Top 10 mã & múi giờ VN
│       ├── database.py     # Khởi tạo schema SQLite & quản lý nến/bookmarks
│       ├── intel_db.py     # Lưu trữ tin tức, lịch sử điểm AI & cài đặt
│       ├── bot_db.py       # Lưu trữ 5 Bot, Anti-Overlap, lệnh & nhật ký
│       └── services\
│           ├── market_data.py  # Nguồn giá Binance + Yahoo Finance + Time-Machine
│           ├── news_intel.py   # RSS đa nguồn + ForexFactory + Fear & Greed
│           ├── ai_analyst.py   # Tích hợp Google Gemini API + Fallback Lexicon
│           └── bot_engine.py   # Động cơ TA + AI, khớp SL/TP, Breakeven, Time-Stop
└── frontend\               # React + Vite + TypeScript + TailwindCSS
    ├── package.json
    ├── vite.config.ts
    └── src\
        ├── App.tsx
        ├── api.ts
        ├── types.ts
        └── components\
            ├── Header.tsx           # Thanh điều hướng + trạng thái Live 5 Bot
            ├── Watchlist.tsx        # Top 10 mã + huy hiệu Bot đang chạy
            ├── MarketChart.tsx      # Biểu đồ nến + vẽ đường Entry/TP/SL
            ├── TimeMachine.tsx      # Tra cứu biểu đồ theo Ngày/Giờ & Bookmark
            ├── IntelligenceHub.tsx  # Trung tâm Tin tức, Lịch KT & Biểu đồ AI
            ├── BotDashboard.tsx     # Quản lý 5 Bot & Dashboard Kiểm chứng
            └── TradeAuditModal.tsx  # Hồ sơ chi tiết lệnh + Thanh SL/TP + Link tin
```

---

## Hướng dẫn chạy nhanh (Windows)

### Cách 1: Chạy tự động 1 lệnh
```powershell
cd d:\EXNESS
.\start.ps1
```

### Cách 2: Chạy thủ công từng terminal
**Backend (port 8000):**
```powershell
cd d:\EXNESS\backend
.\venv\Scripts\uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

**Frontend (port 5173):**
```powershell
cd d:\EXNESS\frontend
npm run dev
```

Mở trình duyệt tại: **http://localhost:5173** (API Docs: **http://127.0.0.1:8000/docs**).
