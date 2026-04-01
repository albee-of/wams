# WAMS Backend

Node.js server with WebSocket, HTTP API, and SQLite database for air quality monitoring.

---

## 📦 What's Included

```
backend/
├── server.js                 ← Node.js server
├── package.json              ← Dependencies
├── ESP32_WAMS_Sensor.ino     ← ESP32 firmware
└── README.md                 ← This file
```

---

## 🚀 Quick Start

### Step 1: Install Dependencies
```bash
cd backend
npm install
```

This installs:
- `ws` - WebSocket server
- `better-sqlite3` - SQLite database

### Step 2: Start Server
```bash
node server.js
```

You should see:
```
╔════════════════════════════════════════════╗
║   WAMS — 7-Day Data Storage Enabled        ║
╠════════════════════════════════════════════╣
║  Dashboard:  http://192.168.1.100:3000    ║
║  API Stats:  http://192.168.1.100:3000/api/stats
║  Export CSV: http://192.168.1.100:3000/api/export?format=csv
╠════════════════════════════════════════════╣
║  Database:   wams_data.db                  ║
║  Retention:  7 days auto-cleanup           ║
╚════════════════════════════════════════════╝
```

### Step 3: Access Dashboard
Open browser: `http://localhost:3000`

The server automatically serves the frontend files from `../frontend/`

---

## 📡 WebSocket Protocol

### Device Registration (ESP32 → Server)
```json
{
  "type": "register",
  "deviceId": "ESP32-1"
}
```

### Browser Registration (Browser → Server)
```json
{
  "type": "browser_register"
}
```

### Sensor Data (ESP32 → Server → Browser)
```json
{
  "type": "sensor_data",
  "deviceId": "ESP32-1",
  "ppm": 171.9,
  "quality": "GOOD",
  "uptime": 12345,
  "wifi_rssi": -45
}
```

### Full State (Server → Browser on connect)
```json
{
  "type": "full_state",
  "devices": {
    "ESP32-1": { "ppm": 171.9, "quality": "GOOD", ... },
    "ESP32-2": { "ppm": 251.8, "quality": "MODERATE", ... }
  }
}
```

---

## 📊 REST API Endpoints

### Get Historical Data
```
GET /api/history?device=ESP32-1&hours=24
```

**Response:**
```json
{
  "device": "ESP32-1",
  "hours": 24,
  "count": 43200,
  "readings": [
    {
      "id": 1,
      "device_id": "ESP32-1",
      "ppm": 171.9,
      "quality": "GOOD",
      "timestamp": 1709876543000,
      "date": "2024-03-08",
      "hour": 14
    },
    ...
  ]
}
```

### Get Hourly Averages
```
GET /api/averages?device=ESP32-1&hours=168
```

**Response:**
```json
{
  "device": "ESP32-1",
  "hours": 168,
  "averages": [
    {
      "device_id": "ESP32-1",
      "date": "2024-03-08",
      "hour": 14,
      "avg_ppm": 175.3,
      "min_ppm": 150.2,
      "max_ppm": 203.5,
      "reading_count": 1800
    },
    ...
  ]
}
```

### Compare Devices
```
GET /api/compare?start=TIMESTAMP&end=TIMESTAMP
```

### Export to CSV
```
GET /api/export?format=csv
```

Downloads CSV file with all 7 days of data.

### System Statistics
```
GET /api/stats
```

**Response:**
```json
{
  "total_readings": 604800,
  "devices": [
    { "device_id": "ESP32-1", "count": 302400 },
    { "device_id": "ESP32-2", "count": 302400 }
  ],
  "database_size_mb": "28.45",
  "retention_days": 7
}
```

---

## 🗄️ Database

### Schema
```sql
CREATE TABLE readings (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  device_id TEXT NOT NULL,
  ppm REAL NOT NULL,
  quality TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  date TEXT NOT NULL,
  hour INTEGER NOT NULL,
  uptime INTEGER,
  wifi_rssi INTEGER
);
```

### Auto-Cleanup
Server automatically deletes readings older than 7 days every hour.

### Manual Queries
```bash
# View database
sqlite3 wams_data.db "SELECT * FROM readings LIMIT 10;"

# Check size
sqlite3 wams_data.db "SELECT COUNT(*) FROM readings;"
```

---

## 📡 ESP32 Setup

### Hardware Wiring
```
MQ-135 Pin    →    ESP32 Pin
──────────────────────────────
VCC           →    VIN (5V)
GND           →    GND
A0            →    GPIO 34
```

### Configure Firmware

Edit `ESP32_WAMS_Sensor.ino`:

```cpp
// WiFi credentials
const char* WIFI_SSID = "Your_WiFi_Name";
const char* WIFI_PASSWORD = "Your_WiFi_Password";

// Server IP (your computer running backend)
const char* SERVER_HOST = "192.168.1.100";  // Change this!
const int SERVER_PORT = 3000;

// Device configuration
// For ESP32-1:
const char* DEVICE_ID = "ESP32-1";
const char* DEVICE_LOCATION = "Inside Building";

// For ESP32-2:
const char* DEVICE_ID = "ESP32-2";
const char* DEVICE_LOCATION = "Outside Building";
```

### Upload to ESP32

1. Install Arduino IDE
2. Add ESP32 board support:
   - File → Preferences → Additional Board URLs
   - Add: `https://dl.espressif.com/dl/package_esp32_index.json`
3. Install libraries:
   - ArduinoJson (v6.x)
   - WebSockets by Markus Sattler
4. Select board: ESP32 Dev Module
5. Select port and upload

---

## 🔧 Configuration

### Change Port
Edit `server.js` line 11:
```javascript
const PORT = 3001;  // Change from 3000
```

### Database Location
Edit `server.js` line 12:
```javascript
const DB_FILE = '/path/to/custom/location/wams_data.db';
```

### Data Retention Period
Edit `server.js` line 64:
```javascript
const sevenDaysAgo = Date.now() - (14 * 24 * 60 * 60 * 1000);  // 14 days
```

---

## 🐛 Troubleshooting

### Port Already in Use
```bash
# Find process using port 3000
lsof -i :3000

# Kill it
kill -9 <PID>

# Or change port in server.js
```

### Database Permission Error
```bash
chmod 755 .
touch wams_data.db
chmod 666 wams_data.db
```

### ESP32 Can't Connect
- Check WiFi credentials
- Verify SERVER_HOST IP address
- Ensure firewall allows port 3000
- Check both on same network

---

## 📊 Performance

- **Update Rate:** 2 seconds per device
- **Database Size:** ~25-30 MB (7 days)
- **Memory Usage:** ~80-120 MB
- **CPU Usage:** <5%
- **Concurrent Connections:** Unlimited browsers, 10+ ESP32s

---

## 🔒 Security Notes

**Current Setup:**
- No authentication
- Unencrypted WebSocket (ws://)
- Open CORS
- No rate limiting

**For Production:**
- Add authentication
- Use wss:// (WebSocket Secure)
- Restrict CORS origins
- Add rate limiting
- Use environment variables for config

---

## 📝 Dependencies

```json
{
  "ws": "^8.16.0",           // WebSocket server
  "better-sqlite3": "^9.4.0" // SQLite database
}
```

**Node.js:** >= 18.0.0

---

## ✅ Testing Backend

```bash
# Start server
node server.js

# Test HTTP server
curl http://localhost:3000/

# Test API
curl http://localhost:3000/api/stats

# Test WebSocket (requires wscat)
npm install -g wscat
wscat -c ws://localhost:3000/ws
```

---

**Backend is ready! Now configure and run the frontend.** 🚀
