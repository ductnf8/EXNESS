# Hướng dẫn thiết lập nhanh trên Laptop 2 (Máy treo 24/7)

> File này dùng cho **người dùng hoặc Antigravity trên Laptop 2** đọc và thực hiện 1 lần duy nhất để đồng bộ hoàn toàn với Laptop 1.

## 1. Dừng các tiến trình Backend / Frontend cũ (nếu đang chạy)
Đóng hoặc dừng các cửa sổ `uvicorn` (port `8000`) và `vite` / `npm run dev` (port `5173`) cũ để tránh trùng cổng.

## 2. Kéo code mới nhất từ GitHub
```powershell
git pull origin main
```

## 3. Mở cổng Firewall `5173` (để Laptop 1 xem Dashboard qua Tailscale `http://100.94.175.29:5173`)
Chạy trong PowerShell với quyền Administrator (nếu chưa có rule):
```powershell
if (-not (Get-NetFirewallRule -DisplayName "EXNESS Frontend 5173" -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName "EXNESS Frontend 5173" -Direction Inbound -Protocol TCP -LocalPort 5173 -Action Allow
}
```

## 4. Khởi chạy chế độ 24/7 Watchdog
```powershell
.\watchdog.ps1
```
**Tính năng tự động của `watchdog.ps1`:**
- Khóa chống Windows tự Sleep (`SetThreadExecutionState`).
- Tự ghi nhớ Wi-Fi hiện tại; nếu rớt mạng sẽ tự ép kết nối lại Wi-Fi mỗi 30 giây và tự khởi động lại Backend khi mạng có lại.
- Tự kiểm tra GitHub (`origin/main`) mỗi **5 phút** → nếu có code mới từ Laptop 1 sẽ tự `git pull`, tự cài thư viện mới (nếu có) và tự khởi động lại Backend.
- Tự canh giữ Backend (`8000`) & Frontend (`5173`), tự bật lại nếu bị treo/văng.

## 5. Kiểm tra thủ công (1 lần)
- **MetaTrader 5:** Đang mở, đăng nhập tài khoản Demo `#414629204` (`Exness-MT5Trial6`), nút **`Algo Trading`** màu xanh lá.
- **Power Options (Windows):** `Sleep (Plugged in) = Never`, `When I close the lid (Plugged in) = Do nothing`.
- **Wi-Fi Power Management:** Bỏ tick *"Allow the computer to turn off this device to save power"* trong Device Manager.
- **Tailscale:** Đang chạy & đăng nhập (IP của Laptop 2 là `100.94.175.29`).
