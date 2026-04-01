
#include <WiFi.h>
#include <WebSocketsClient.h>
#include <ArduinoJson.h>
#include <math.h>  // FIX: needed for isnan(), isinf()

// ============================================================
// CONFIGURATION - EDIT THESE FOR EACH ESP32 UNIT
// ============================================================
const char* WIFI_SSID     = "test";
const char* WIFI_PASSWORD = "jbc@123456";

const char* SERVER_HOST   = "40.40.8.75";  // Your server IP
const int   SERVER_PORT   = 3000;
const char* SERVER_PATH   = "/ws";

const char* DEVICE_ID       = "ESP32-1";          // Change per unit
const char* DEVICE_LOCATION = "inside Building";  // Change per unit

// ============================================================
// HARDWARE CONFIGURATION
// ============================================================
const int MQ135_ANALOG_PIN  = 34;
const int MQ135_DIGITAL_PIN = 35;
const int LED_PIN           = 2;

// ============================================================
// MQ-135 CALIBRATION
// ============================================================
const float R0       = 76.63;   // Sensor resistance in clean air (kohm) - calibrate this
const float RL       = 10.0;    // Load resistance (kohm)
const float CURVE_A  = 110.47;
const float CURVE_B  = -2.862;

// ============================================================
// TIMING
// ============================================================
const unsigned long SEND_INTERVAL   = 2000;
const unsigned long WARMUP_TIME     = 30000;
const unsigned long RECONNECT_DELAY = 5000;

// ============================================================
// GLOBALS
// ============================================================
WebSocketsClient webSocket;
unsigned long lastSendTime  = 0;
unsigned long startTime     = 0;
bool isConnected            = false;
bool isWarmedUp             = false;
bool wsNeedsRestart         = false;  // FIX: track WS restart need
float ppmHistory[10]        = {0};
int historyIndex            = 0;      // FIX: pure index, wrap on write
int sampleCount             = 0;

// ============================================================
// SETUP
// ============================================================
void setup() {
  Serial.begin(115200);
  delay(1000);

  Serial.println("\n========================================");
  Serial.println("  WAMS - Wireless Air Monitoring System");
  Serial.println("========================================");
  Serial.printf("  Device ID: %s\n", DEVICE_ID);
  Serial.printf("  Location:  %s\n", DEVICE_LOCATION);
  Serial.println("========================================\n");

  pinMode(LED_PIN, OUTPUT);
  digitalWrite(LED_PIN, LOW);

  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);

  // FIX: seed random with analog noise
  randomSeed(analogRead(MQ135_ANALOG_PIN));

  connectWiFi();
  setupWebSocket();

  startTime = millis();
  Serial.printf("[INFO] Warming up sensor... please wait %d seconds.\n", WARMUP_TIME / 1000);
}

// ============================================================
// MAIN LOOP
// ============================================================
void loop() {
  webSocket.loop();

  // Warmup check
  if (!isWarmedUp && (millis() - startTime >= WARMUP_TIME)) {
    isWarmedUp = true;
    Serial.println("[INFO] Sensor warmup complete! Readings now active.");
    blinkLED(3, 200);
  }

  // Send sensor data
  if (millis() - lastSendTime >= SEND_INTERVAL) {
    lastSendTime = millis();

    float ppm    = readMQ135PPM();
    String quality = getAirQuality(ppm);

    if (isConnected) {
      sendSensorData(ppm, quality);
    }

    Serial.printf("[SENSOR] PPM: %.1f | Quality: %s | WarmUp: %s | WS: %s\n",
      ppm, quality.c_str(),
      isWarmedUp  ? "YES" : "NO",
      isConnected ? "CONNECTED" : "DISCONNECTED"
    );
  }

  // FIX: If WiFi dropped, reconnect and restart WebSocket
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("[WIFI] Connection lost! Reconnecting...");
    isConnected = false;
    connectWiFi();
    if (WiFi.status() == WL_CONNECTED) {
      setupWebSocket();  // FIX: re-initialize WS after WiFi recovery
    }
  }
}

// ============================================================
// WIFI CONNECTION
// ============================================================
void connectWiFi() {
  Serial.printf("[WIFI] Connecting to %s", WIFI_SSID);
  WiFi.mode(WIFI_STA);
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

  int attempts = 0;
  while (WiFi.status() != WL_CONNECTED && attempts < 30) {
    delay(500);
    Serial.print(".");
    blinkLED(1, 100);
    attempts++;
  }

  if (WiFi.status() == WL_CONNECTED) {
    Serial.println("\n[WIFI] Connected!");
    Serial.printf("[WIFI] IP: %s | RSSI: %d dBm\n",
      WiFi.localIP().toString().c_str(), WiFi.RSSI());
    digitalWrite(LED_PIN, HIGH);
  } else {
    Serial.println("\n[WIFI] FAILED. Will retry in main loop.");
    digitalWrite(LED_PIN, LOW);
  }
}

// ============================================================
// WEBSOCKET SETUP
// ============================================================
void setupWebSocket() {
  webSocket.begin(SERVER_HOST, SERVER_PORT, SERVER_PATH);
  webSocket.onEvent(webSocketEvent);
  webSocket.setReconnectInterval(RECONNECT_DELAY);
  webSocket.enableHeartbeat(15000, 3000, 2);
  Serial.printf("[WS] Connecting to ws://%s:%d%s\n", SERVER_HOST, SERVER_PORT, SERVER_PATH);
}

// ============================================================
// WEBSOCKET EVENTS
// ============================================================
void webSocketEvent(WStype_t type, uint8_t* payload, size_t length) {
  switch (type) {
    case WStype_DISCONNECTED:
      isConnected = false;
      Serial.println("[WS] Disconnected");
      break;

    case WStype_CONNECTED:
      isConnected = true;
      Serial.printf("[WS] Connected to: %s\n", payload);
      {
        StaticJsonDocument<256> doc;
        doc["type"]     = "register";
        doc["deviceId"] = DEVICE_ID;
        doc["location"] = DEVICE_LOCATION;
        doc["firmware"] = "1.1.0";
        String msg;
        serializeJson(doc, msg);
        webSocket.sendTXT(msg);
        Serial.printf("[WS] Registered as %s\n", DEVICE_ID);
      }
      blinkLED(5, 100);
      break;

    case WStype_TEXT:
      Serial.printf("[WS] Received: %s\n", payload);
      handleServerMessage((char*)payload);
      break;

    case WStype_ERROR:
      Serial.println("[WS] Error");
      break;

    case WStype_PING:
      Serial.println("[WS] Ping");
      break;

    case WStype_PONG:
      Serial.println("[WS] Pong");
      break;
  }
}

// ============================================================
// HANDLE SERVER MESSAGES
// ============================================================
void handleServerMessage(const char* message) {
  StaticJsonDocument<256> doc;
  DeserializationError error = deserializeJson(doc, message);
  if (error) {
    Serial.printf("[JSON] Parse error: %s\n", error.c_str());
    return;
  }

  const char* type = doc["type"];
  if (strcmp(type, "command") == 0) {
    const char* cmd = doc["command"];
    if (strcmp(cmd, "reboot") == 0) {
      Serial.println("[CMD] Rebooting...");
      delay(1000);
      ESP.restart();
    } else if (strcmp(cmd, "calibrate") == 0) {
      Serial.println("[CMD] Calibrate command received (not implemented).");
    }
  }
}

// ============================================================
// READ MQ-135 - FIXED VOLTAGE DIVIDER + NaN GUARD
// ============================================================
float readMQ135PPM() {
  // Average 10 raw ADC samples
  long sum = 0;
  for (int i = 0; i < 10; i++) {
    sum += analogRead(MQ135_ANALOG_PIN);
    delay(5);
  }
  float avgRaw = (float)sum / 10.0;

  // ADC → Voltage
  float voltage = (avgRaw / 4095.0) * 3.3;
  voltage = constrain(voltage, 0.001, 3.299);

  // FIX: Correct voltage divider formula for MQ-135
  // Rs = ((Vcc - Vout) / Vout) * RL
  float Rs = ((3.3 - voltage) / voltage) * RL;
  if (Rs <= 0) Rs = 0.001;

  // PPM = A * (Rs/R0)^B
  float ratio = Rs / R0;
  if (ratio <= 0) ratio = 0.001;

  float ppm = CURVE_A * pow(ratio, CURVE_B);

  // FIX: Guard against NaN/Inf from pow() edge cases
  if (isnan(ppm) || isinf(ppm)) ppm = 0.0;
  ppm = constrain(ppm, 0.0, 9999.0);

  // Simulated noise during warmup
  if (!isWarmedUp) {
    ppm = 50.0 + (random(0, 200) / 10.0);
  }

  // FIX: Rolling average — correct index wrap
  ppmHistory[historyIndex] = ppm;
  historyIndex = (historyIndex + 1) % 10;  // wrap AFTER storing
  if (sampleCount < 10) sampleCount++;

  float avgPPM = 0;
  for (int i = 0; i < sampleCount; i++) {
    avgPPM += ppmHistory[i];
  }
  avgPPM /= sampleCount;

  return round(avgPPM * 10.0) / 10.0;
}

// ============================================================
// AIR QUALITY LABEL
// ============================================================
String getAirQuality(float ppm) {
  if (ppm < 200)      return "GOOD";
  else if (ppm < 400) return "MODERATE";
  else if (ppm < 600) return "POOR";
  else if (ppm < 800) return "UNHEALTHY";
  else                return "HAZARDOUS";
}

// ============================================================
// SEND DATA — FIX: uptime_ms instead of misleading "timestamp"
// ============================================================
void sendSensorData(float ppm, String quality) {
  StaticJsonDocument<512> doc;

  doc["type"]       = "sensor_data";
  doc["deviceId"]   = DEVICE_ID;
  doc["location"]   = DEVICE_LOCATION;
  doc["ppm"]        = ppm;
  doc["quality"]    = quality;
  doc["warmedUp"]   = isWarmedUp;
  doc["uptime_s"]   = (millis() - startTime) / 1000;  // FIX: renamed, in seconds
  doc["wifi_rssi"]  = WiFi.RSSI();
  doc["raw_adc"]    = analogRead(MQ135_ANALOG_PIN);
  // FIX: removed millis() as "timestamp" — use server-side time instead

  String message;
  serializeJson(doc, message);
  webSocket.sendTXT(message);
}

// ============================================================
// BLINK LED
// ============================================================
void blinkLED(int times, int delayMs) {
  for (int i = 0; i < times; i++) {
    digitalWrite(LED_PIN, HIGH);
    delay(delayMs);
    digitalWrite(LED_PIN, LOW);
    delay(delayMs);
  }
}
