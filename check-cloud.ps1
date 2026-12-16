$ErrorActionPreference = "Stop"
$pythonExe = Join-Path $PSScriptRoot "backend\venv\Scripts\python.exe"
$envFile = Join-Path $PSScriptRoot "backend\.env"

if (-not (Test-Path $pythonExe)) {
    Write-Host "Chua thay Python venv. Hay chay .\setup.ps1 truoc!" -ForegroundColor Red
    exit 1
}

@'
import os, sys, httpx
from datetime import datetime, timezone, timedelta
from dotenv import load_dotenv

load_dotenv(sys.argv[1])
raw_url = os.getenv("TURSO_DATABASE_URL", "").strip()
token = os.getenv("TURSO_AUTH_TOKEN", "").strip()
if not raw_url or not token:
    raise SystemExit("Chua cau hinh TURSO_DATABASE_URL / TURSO_AUTH_TOKEN trong backend/.env!")

url = raw_url.replace("libsql://", "https://") + "/v2/pipeline"
vn = timezone(timedelta(hours=7))
now_dt = datetime.now(tz=vn)
now_ts = int(now_dt.timestamp())

def fmt_ts(ts):
    if not ts:
        return "N/A"
    return datetime.fromtimestamp(int(ts), tz=vn).strftime("%H:%M:%S %d/%m")

queries = [
    "SELECT id, name, enabled, balance, last_scan_at, last_signal_summary FROM bots ORDER BY id",
    "SELECT id, bot_id, symbol, side, status, is_shadow, pnl_usd, opened_at FROM bot_trades WHERE status='OPEN' ORDER BY id DESC",
    "SELECT MAX(fetched_at), COUNT(*) FROM news_items",
    "SELECT MAX(timestamp), COUNT(*) FROM sentiment_snapshots",
]
body = {"requests": [{"type": "execute", "stmt": {"sql": q}} for q in queries] + [{"type": "close"}]}
r = httpx.post(url, headers={"Authorization": f"Bearer {token}"}, json=body, timeout=15)
r.raise_for_status()
res = r.json()["results"]

def rows(i):
    return [[c.get("value") if c["type"] != "null" else None for c in row] for row in res[i]["response"]["result"]["rows"]]

bots = rows(0)
latest_scan = max((int(b[4]) for b in bots if b[4]), default=0)
age_min = (now_ts - latest_scan) / 60.0 if latest_scan else 9999

status_label = "ONLINE (DANG CHAY TOT)" if age_min <= 5 else f"CANH BAO: NGUNG QUET {age_min:.0f} PHUT TRUOC!"
print(f"=== EXNESS CLOUD STATUS ({now_dt.strftime('%H:%M:%S %d/%m/%Y VN')}) ===")
print(f"Trang thai Lap 2: {status_label}")
print("")
for b in bots:
    print(f"  Bot {b[0]} | en={b[2]} | bal=${float(b[3]):.2f} | scan={fmt_ts(b[4])} | {str(b[5])[:55]}")

opens = rows(1)
print(f"\nLenh dang mo ({len(opens)}):")
if not opens:
    print("  (Khong co lenh nao dang mo)")
for t in opens:
    kind = "SHADOW" if str(t[5]) == "1" else "REAL"
    print(f"  #{t[0]} [{kind}] Bot{t[1]} {t[2]} {t[3]} | mo luc {fmt_ts(t[7])}")

n = rows(2)[0]
s = rows(3)[0]
print(f"\nNews: {n[1]} bai (moi nhat {fmt_ts(n[0])}) | AI Snapshots: {s[1]} (moi nhat {fmt_ts(s[0])})")
'@ | & $pythonExe - $envFile
