#include <Arduino.h>
#include <ESPmDNS.h>
#include <HTTPClient.h>
#include <PZEM004Tv30.h>
#include <WiFi.h>
#include <esp_system.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "secrets.h"

// ESP32 UART2: GPIO16 receives PZEM TX; GPIO17 sends to PZEM RX.
constexpr int PZEM_RX_PIN = 16;
constexpr int PZEM_TX_PIN = 17;
constexpr uint32_t SERIAL_MONITOR_BAUD = 115200;
constexpr uint32_t SAMPLE_INTERVAL_MS = 2000;
constexpr uint32_t WIFI_RETRY_INTERVAL_MS = 5000;
constexpr uint32_t MDNS_RETRY_INTERVAL_MS = 30000;
constexpr float MIN_MAINS_VOLTAGE = 80.0f;
constexpr float MAX_MAINS_VOLTAGE = 260.0f;
constexpr char DEVICE_ID[] = "wattwise-esp32";

HardwareSerial PzemSerial(2);
PZEM004Tv30 pzem(PzemSerial, PZEM_RX_PIN, PZEM_TX_PIN);

uint32_t lastSampleMs = 0;
uint32_t lastWifiAttemptMs = 0;
uint32_t lastMdnsAttemptMs = 0;
uint32_t lastMdnsQueryMs = 0;
uint32_t bootId = 0;
uint32_t sampleCounter = 0;
bool pzemConnected = false;
bool wasWifiConnected = false;
bool mdnsStarted = false;
String activeApiBaseUrl;

bool validRange(float value, float minimum, float maximum) {
  return isfinite(value) && value >= minimum && value <= maximum;
}

String endpointUrl(const char *path) {
  String base = activeApiBaseUrl.length() ? activeApiBaseUrl : WATTWISE_API_BASE_URL;
  while (base.endsWith("/")) base.remove(base.length() - 1);
  return base + path;
}

void discoverBackend(uint32_t now) {
  if (!mdnsStarted || (activeApiBaseUrl.length() && now - lastMdnsQueryMs < MDNS_RETRY_INTERVAL_MS)) return;
  lastMdnsQueryMs = now;

  const int serviceCount = MDNS.queryService("http", "tcp");
  for (int index = 0; index < serviceCount; ++index) {
    if (MDNS.instanceName(index) != "WattWise API") continue;
    if (!MDNS.hasTxt(index, "app") || MDNS.txt(index, "app") != "wattwise-api") continue;

    const IPAddress address = MDNS.address(index);
    const uint16_t port = MDNS.port(index);
    if (address == IPAddress() || port == 0) continue;

    activeApiBaseUrl = "http://" + address.toString() + ":" + String(port);
    Serial.printf("Discovered WattWise backend at %s\n", activeApiBaseUrl.c_str());
    return;
  }

  if (!activeApiBaseUrl.length()) activeApiBaseUrl = WATTWISE_API_BASE_URL;
  Serial.printf("WattWise backend not discovered; trying configured URL %s\n", activeApiBaseUrl.c_str());
}

bool postJson(const char *path, const char *payload) {
  if (WiFi.status() != WL_CONNECTED) {
    Serial.println("HTTP skipped: Wi-Fi is disconnected.");
    return false;
  }

  HTTPClient http;
  const String url = endpointUrl(path);
  if (!http.begin(url)) {
    Serial.printf("HTTP setup failed for %s\n", url.c_str());
    return false;
  }

  http.setConnectTimeout(2500);
  http.setTimeout(3000);
  http.addHeader("Content-Type", "application/json");
  const int code = http.POST(
    reinterpret_cast<uint8_t *>(const_cast<char *>(payload)),
    strlen(payload)
  );

  Serial.printf("POST %s | HTTP %d", url.c_str(), code);
  if (code > 0) {
    const String response = http.getString();
    Serial.printf(" | %s", response.c_str());
  } else {
    Serial.printf(" | %s", http.errorToString(code).c_str());
  }
  Serial.println();
  http.end();
  return code >= 200 && code < 300;
}

void postDeviceStatus(bool sensorResponding, const char *error) {
  const bool wifiConnected = WiFi.status() == WL_CONNECTED;
  const char *sourceMode = !wifiConnected ? "disconnected"
    : sensorResponding ? "hardware" : "waiting_for_pzem";
  char payload[320];
  char errorValue[240] = "null";
  if (error && wifiConnected) {
    snprintf(errorValue, sizeof(errorValue), "\"%s\"", error);
  }

  snprintf(payload, sizeof(payload),
    "{\"deviceId\":\"%s\",\"deviceConnected\":%s,"
    "\"pzemConnected\":%s,\"sourceMode\":\"%s\",\"error\":%s}",
    DEVICE_ID,
    wifiConnected ? "true" : "false",
    wifiConnected && sensorResponding ? "true" : "false",
    sourceMode,
    errorValue
  );
  postJson("/api/device/status", payload);
}

void beginWiFi() {
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WATTWISE_WIFI_SSID, WATTWISE_WIFI_PASSWORD);
  lastWifiAttemptMs = millis();
  Serial.printf("Connecting to Wi-Fi '%s'\n", WATTWISE_WIFI_SSID);
}

void maintainWiFi(uint32_t now) {
  const bool connected = WiFi.status() == WL_CONNECTED;
  if (connected && !wasWifiConnected) {
    wasWifiConnected = true;
    activeApiBaseUrl = "";
    lastMdnsAttemptMs = now - MDNS_RETRY_INTERVAL_MS;
    lastMdnsQueryMs = now - MDNS_RETRY_INTERVAL_MS;
    Serial.printf("Wi-Fi connected; ESP32 IP %s\n", WiFi.localIP().toString().c_str());
  } else if (!connected && wasWifiConnected) {
    wasWifiConnected = false;
    if (mdnsStarted) MDNS.end();
    mdnsStarted = false;
    activeApiBaseUrl = "";
    Serial.println("Wi-Fi disconnected.");
  }

  if (!connected) {
    if (now - lastWifiAttemptMs >= WIFI_RETRY_INTERVAL_MS) {
      lastWifiAttemptMs = now;
      Serial.println("Wi-Fi unavailable; retrying connection.");
      WiFi.disconnect();
      WiFi.begin(WATTWISE_WIFI_SSID, WATTWISE_WIFI_PASSWORD);
    }
    return;
  }

  if (!mdnsStarted && now - lastMdnsAttemptMs >= WIFI_RETRY_INTERVAL_MS) {
    lastMdnsAttemptMs = now;
    mdnsStarted = MDNS.begin("wattwise-esp32");
    if (mdnsStarted) Serial.println("mDNS service discovery ready.");
    else Serial.println("mDNS could not start; configured backend URL will be used.");
  }
  discoverBackend(now);
}

bool readPzem(float &voltage, float &current, float &power, float &energy,
              float &powerFactor, float &frequency, const char *&error) {
  // The PZEM library reads and caches the full register block on the first
  // getter; the remaining getters return fields from that same sample.
  voltage = pzem.voltage();
  current = pzem.current();
  power = pzem.power();
  energy = pzem.energy();
  powerFactor = pzem.pf();
  frequency = pzem.frequency();

  if (!isfinite(voltage)) error = "No PZEM UART response (voltage)";
  else if (!isfinite(current)) error = "No PZEM UART response (current)";
  else if (!isfinite(power)) error = "No PZEM UART response (power)";
  else if (!isfinite(energy)) error = "No PZEM UART response (energy)";
  else if (!isfinite(powerFactor)) error = "No PZEM UART response (power factor)";
  else if (!isfinite(frequency)) error = "No PZEM UART response (frequency)";
  else if (!validRange(voltage, MIN_MAINS_VOLTAGE, MAX_MAINS_VOLTAGE)) {
    error = "PZEM voltage outside valid range";
  } else if (!validRange(current, 0.0f, 100.0f)) {
    error = "PZEM current outside 0-100 A range";
  } else if (!validRange(power, 0.0f, 23000.0f)) {
    error = "PZEM power outside valid range";
  } else if (!validRange(energy, 0.0f, 9999.99f)) {
    error = "PZEM energy outside valid range";
  } else if (!validRange(powerFactor, 0.0f, 1.0f)) {
    error = "PZEM power factor outside 0-1 range";
  } else if (!validRange(frequency, 45.0f, 65.0f)) {
    error = "PZEM frequency outside 45-65 Hz range";
  } else {
    error = nullptr;
  }

  return error == nullptr;
}

void emitSerialReading(float voltage, float current, float power, float energy,
                       float powerFactor, float frequency, const char *sampleId) {
  // Hardware-only JSON line for the optional USB bridge.
  Serial.printf(
    "{\"type\":\"sensor_data\",\"deviceId\":\"%s\",\"bootId\":\"%08lx\","
    "\"timestampMs\":%lu,\"sampleId\":\"%s\",\"connected\":true,"
    "\"pzemConnected\":true,\"source\":\"hardware\",\"voltage\":%.1f,"
    "\"current\":%.3f,\"power\":%.1f,\"energy\":%.3f,"
    "\"powerFactor\":%.2f,\"frequency\":%.1f}\n",
    DEVICE_ID, static_cast<unsigned long>(bootId),
    static_cast<unsigned long>(millis()), sampleId,
    voltage, current, power, energy, powerFactor, frequency
  );
}

void sendReading(float voltage, float current, float power, float energy,
                 float powerFactor, float frequency, const char *sampleId) {
  char payload[420];
  snprintf(payload, sizeof(payload),
    "{\"deviceId\":\"%s\",\"sampleId\":\"%s\",\"source\":\"hardware\","
    "\"voltage\":%.1f,\"current\":%.3f,\"power\":%.1f,\"energy\":%.3f,"
    "\"powerFactor\":%.2f,\"frequency\":%.1f}",
    DEVICE_ID, sampleId, voltage, current, power, energy,
    powerFactor, frequency
  );

  Serial.printf(
    "PZEM | V %.1f V | I %.3f A | P %.1f W | E %.3f kWh | PF %.2f | %.1f Hz\n",
    voltage, current, power, energy, powerFactor, frequency
  );
  emitSerialReading(voltage, current, power, energy, powerFactor, frequency, sampleId);
  postJson("/api/readings", payload);
}

void setup() {
  Serial.begin(SERIAL_MONITOR_BAUD);
  delay(250);
  bootId = esp_random();
  Serial.printf("WattWise hardware monitor boot %08lx\n",
    static_cast<unsigned long>(bootId));
  Serial.println(
    "PZEM-004T V3.0 on UART2 (GPIO16 RX, GPIO17 TX); no simulated readings are used."
  );
  beginWiFi();
}

void loop() {
  const uint32_t now = millis();
  maintainWiFi(now);

  if (now - lastSampleMs < SAMPLE_INTERVAL_MS) {
    delay(10);
    return;
  }
  lastSampleMs = now;

  float voltage, current, power, energy, powerFactor, frequency;
  const char *sensorError = nullptr;
  pzemConnected = readPzem(
    voltage, current, power, energy, powerFactor, frequency, sensorError
  );

  if (!pzemConnected) {
    Serial.printf("PZEM ERROR: %s. No reading sent.\n",
      sensorError ? sensorError : "invalid sensor data");
    postDeviceStatus(false, sensorError);
    return;
  }

  char sampleId[48];
  snprintf(sampleId, sizeof(sampleId), "%08lx-%lu",
    static_cast<unsigned long>(bootId),
    static_cast<unsigned long>(++sampleCounter)
  );

  postDeviceStatus(true, nullptr);
  sendReading(voltage, current, power, energy, powerFactor, frequency, sampleId);
}
