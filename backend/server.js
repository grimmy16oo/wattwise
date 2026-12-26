const express = require("express");
const path = require("path");
const cors = require("cors");
const { Bonjour } = require("bonjour-service");
require("dotenv").config();

const {
  initDatabase,
  getDb,
  getReadingsCollection,
} = require("./src/config/db");
const authRoutes = require("./src/routes/authRoutes");
const {
  router: applianceRoutes,
  recordSessionLabelIfActive,
} = require("./src/routes/applianceRoutes");
const {
  triggerApplianceInference,
  summarizePrediction,
  getLastHealthCache,
} = require("./src/services/mlService");

const app = express();
let deviceStatus = {
  deviceId: "wattwise-esp32",
  deviceConnected: false,
  pzemConnected: false,
  sourceMode: "disconnected",
  error: "No ESP32 heartbeat",
  lastSeen: null,
};
let localServiceDiscovery = null;

// In-memory anomaly alerts ring buffer (max 30) & configurable overload threshold
const MAX_ALERTS = 30;
const alertsBuffer = [];
let overloadThresholdW = Number(process.env.OVERLOAD_THRESHOLD_W || 35);
const standbyStreakByDevice = new Map();

// Demo / Simulation Mode state
let demoModeEnabled = false;
let demoInterval = null;
let demoTick = 0;
let demoEnergyKwh = 1.25;
const applianceRuntimeByDevice = new Map();

function getBercSlabStatus(monthlyKwh) {
  const kwh = Math.max(0, Number(monthlyKwh || 0));
  if (kwh <= 50) {
    return {
      currentSlab: "Slab 0 (0–50 kWh Lifeline)",
      currentRate: 4.63,
      nextSlab: "Slab 1 (0–75 kWh)",
      nextRate: 5.26,
      kwhToNextSlab: Number((50 - kwh).toFixed(1)),
      warningMessage: `${(50 - kwh).toFixed(1)} kWh away from Slab 1 (৳5.26/unit)`,
    };
  }
  if (kwh <= 75) {
    return {
      currentSlab: "Slab 1 (0–75 kWh)",
      currentRate: 5.26,
      nextSlab: "Slab 2 (76–200 kWh)",
      nextRate: 8.5,
      kwhToNextSlab: Number((75 - kwh).toFixed(1)),
      warningMessage: `${(75 - kwh).toFixed(1)} kWh away from Slab 2 (৳8.50/unit)`,
    };
  }
  if (kwh <= 200) {
    return {
      currentSlab: "Slab 2 (76–200 kWh)",
      currentRate: 8.5,
      nextSlab: "Slab 3 (201–300 kWh)",
      nextRate: 9.1,
      kwhToNextSlab: Number((200 - kwh).toFixed(1)),
      warningMessage: `${(200 - kwh).toFixed(1)} kWh away from Slab 3 (৳9.10/unit)`,
    };
  }
  if (kwh <= 300) {
    return {
      currentSlab: "Slab 3 (201–300 kWh)",
      currentRate: 9.1,
      nextSlab: "Slab 4 (301–400 kWh)",
      nextRate: 9.62,
      kwhToNextSlab: Number((300 - kwh).toFixed(1)),
      warningMessage: `${(300 - kwh).toFixed(1)} kWh away from Slab 4 (৳9.62/unit)`,
    };
  }
  return {
    currentSlab: "Slab 4+ (301+ kWh)",
    currentRate: 9.62,
    nextSlab: "Slab 5 (401–600 kWh)",
    nextRate: 15.01,
    kwhToNextSlab: Number(Math.max(0, 400 - kwh).toFixed(1)),
    warningMessage: kwh < 400 ? `${(400 - kwh).toFixed(1)} kWh away from Slab 5 (৳15.01/unit)` : "Top residential slab active",
  };
}

function evaluateForgottenOnAlert(deviceId, predictedAppliance) {
  if (!predictedAppliance || predictedAppliance === "idle") {
    applianceRuntimeByDevice.delete(deviceId);
    return;
  }

  const now = Date.now();
  const prev = applianceRuntimeByDevice.get(deviceId);
  if (!prev || prev.appliance !== predictedAppliance) {
    applianceRuntimeByDevice.set(deviceId, {
      appliance: predictedAppliance,
      startedAtMs: now,
      lastAlertedAtMs: 0,
    });
    return;
  }

  const runtimeSeconds = Math.floor((now - prev.startedAtMs) / 1000);
  const glueThresholdSec = demoModeEnabled ? 20 : 45 * 60;
  const bulbThresholdSec = demoModeEnabled ? 30 : 12 * 3600;

  let shouldAlert = false;
  let severity = "warning";
  let title = "";
  let message = "";

  if (predictedAppliance === "glue_gun" && runtimeSeconds >= glueThresholdSec) {
    shouldAlert = now - prev.lastAlertedAtMs >= 60000;
    severity = "critical";
    title = "Glue Gun Left On";
    const durLabel = runtimeSeconds >= 60 ? `${Math.floor(runtimeSeconds / 60)}m` : `${runtimeSeconds}s`;
    message = `Running continuously for ${durLabel} • Fire & energy risk`;
  } else if (predictedAppliance === "led_bulb" && runtimeSeconds >= bulbThresholdSec) {
    shouldAlert = now - prev.lastAlertedAtMs >= 60000;
    severity = "warning";
    title = "LED Bulb Left On";
    const durLabel = runtimeSeconds >= 3600 ? `${Math.floor(runtimeSeconds / 3600)}h` : `${runtimeSeconds}s`;
    message = `Running continuously for ${durLabel} • Energy waste`;
  }

  if (shouldAlert) {
    prev.lastAlertedAtMs = now;
    pushAlert({
      deviceId,
      type: "forgotten_on",
      severity,
      title,
      message,
      value: runtimeSeconds,
      runtimeSeconds,
      appliance: predictedAppliance,
    });
  }
}

function pushAlert(alert) {
  alertsBuffer.unshift({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    timestamp: new Date().toISOString(),
    ...alert,
  });
  if (alertsBuffer.length > MAX_ALERTS) {
    alertsBuffer.length = MAX_ALERTS;
  }
}

function evaluateReadingAlerts(reading) {
  const { deviceId, voltage, power, powerFactor } = reading;

  if (voltage < 200 || voltage > 250) {
    pushAlert({
      deviceId,
      type: voltage < 200 ? "voltage_sag" : "voltage_surge",
      severity: "critical",
      title: voltage < 200 ? "Voltage Sag Detected" : "Voltage Surge Detected",
      message: `Grid voltage at ${voltage.toFixed(1)} V (safe range: 200–250 V).`,
      value: voltage,
    });
  }

  if (power > overloadThresholdW) {
    pushAlert({
      deviceId,
      type: "overload",
      severity: "critical",
      title: "Overload Warning",
      message: `Power draw ${power.toFixed(1)} W exceeds ${overloadThresholdW} W limit.`,
      value: power,
    });
  }

  if (power > 5 && powerFactor < 0.7) {
    pushAlert({
      deviceId,
      type: "poor_power_factor",
      severity: "warning",
      title: "Poor Power Factor",
      message: `Power factor dropped to ${powerFactor.toFixed(2)} at ${power.toFixed(1)} W.`,
      value: powerFactor,
    });
  }

  const prevStreak = standbyStreakByDevice.get(deviceId) || 0;
  if (power >= 1 && power <= 5) {
    const nextStreak = prevStreak + 1;
    standbyStreakByDevice.set(deviceId, nextStreak);
    if (nextStreak === 3) {
      pushAlert({
        deviceId,
        type: "standby_load",
        severity: "warning",
        title: "Standby / Vampire Load",
        message: `Sustained ${power.toFixed(1)} W standby draw detected.`,
        value: power,
      });
    }
  } else {
    standbyStreakByDevice.set(deviceId, 0);
  }
}

async function ingestReading(reading) {
  const readingsCollection = getReadingsCollection();
  let result;
  let duplicate = false;
  if (reading.sampleId) {
    result = await readingsCollection.updateOne(
      { deviceId: reading.deviceId, sampleId: reading.sampleId },
      { $setOnInsert: reading },
      { upsert: true }
    );
    duplicate = result.upsertedCount === 0;
  } else {
    result = await readingsCollection.insertOne(reading);
  }

  const savedId = result.upsertedId || result.insertedId;
  let mlSummary = {
    predictedAppliance: null,
    confidence: null,
    mlOnline: Boolean(getLastHealthCache().online),
  };

  if (!duplicate) {
    evaluateReadingAlerts(reading);

    if (reading.source === "hardware") {
      const savedReading = { ...reading, _id: savedId };
      recordSessionLabelIfActive(savedReading).catch((err) =>
        console.error("[SESSION LABEL ERROR]", err.message)
      );

      try {
        const prediction = await triggerApplianceInference(savedReading);
        if (prediction) {
          mlSummary = summarizePrediction(prediction);
          evaluateForgottenOnAlert(reading.deviceId, mlSummary.predictedAppliance);
          await readingsCollection.updateOne(
            { _id: savedId },
            { $set: mlSummary }
          );
        }
      } catch (err) {
        console.error("[ML INFERENCE ERROR]", err.message);
      }
    }
  }

  return {
    duplicate,
    savedReading: {
      ...reading,
      ...mlSummary,
      _id: savedId,
    },
  };
}

function publishLocalApiService(port) {
  try {
    localServiceDiscovery = new Bonjour({}, (error) => {
      console.error("Local network service discovery unavailable:", error.message);
    });
    const service = localServiceDiscovery.publish({
      name: "WattWise API",
      host: "wattwise-backend",
      type: "http",
      port: Number(port),
      disableIPv6: true,
      txt: { app: "wattwise-api" },
    });
    service.on("error", (error) => {
      console.error("Could not advertise WattWise API on the local network:", error.message);
    });
    console.log("WattWise API advertised for automatic local-network discovery");
  } catch (error) {
    console.error("Local network service discovery unavailable:", error.message);
  }
}

app.use(cors());
app.use(express.json());

// Mount Authentication & Appliance Routes
app.use("/api/auth", authRoutes);
app.use("/api/appliances", applianceRoutes);

// Lightweight Real-World Data Collector UI
app.get("/collector", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "collector.html"));
});

// Home route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to WattWise API!",
  });
});

// Backend health check
app.get("/api/health", (req, res) => {
  const db = getDb();
  res.json({
    success: true,
    service: "WattWise Backend",
    status: "Online",
    database: db ? "Connected" : "Disconnected",
  });
});

app.post("/api/device/status", (req, res) => {
  const { deviceId, deviceConnected, pzemConnected, sourceMode, error } = req.body || {};
  const allowedModes = ["hardware", "waiting_for_pzem", "disconnected"];
  if (
    typeof deviceId !== "string" || !deviceId.trim() ||
    typeof deviceConnected !== "boolean" || typeof pzemConnected !== "boolean" ||
    !allowedModes.includes(sourceMode)
  ) {
    return res.status(400).json({ success: false, message: "Invalid device status" });
  }

  deviceStatus = {
    deviceId: deviceId.trim(),
    deviceConnected,
    pzemConnected: deviceConnected && pzemConnected,
    sourceMode: deviceConnected ? sourceMode : "disconnected",
    error: typeof error === "string" ? error.slice(0, 200) : null,
    lastSeen: new Date().toISOString(),
  };
  return res.json({ success: true, data: deviceStatus });
});

app.get("/api/device/status", (req, res) => {
  const fresh = deviceStatus.lastSeen && Date.now() - Date.parse(deviceStatus.lastSeen) <= 8000;
  const current = fresh
    ? deviceStatus
    : {
        ...deviceStatus,
        deviceConnected: false,
        pzemConnected: false,
        sourceMode: "disconnected",
        error: deviceStatus.lastSeen ? "Device heartbeat expired" : "No ESP32 heartbeat",
      };
  return res.json({ success: true, data: current });
});

// Receive readings from ESP32 (Preserved without changes)
app.post("/api/readings", async (req, res) => {
  try {
    const body = req.body && typeof req.body === "object" && !Array.isArray(req.body)
      ? req.body
      : {};
    const {
      deviceId,
      voltage,
      current,
      power,
      energy,
      powerFactor,
      frequency,
      source,
      sampleId,
      timestamp,
    } = body;

    const values = [
      voltage,
      current,
      power,
      energy,
      powerFactor,
    ];

    const normalizedSource = source === undefined ? "legacy" : source;
    const validOptionalFrequency = frequency === undefined ||
      (typeof frequency === "number" && Number.isFinite(frequency) && frequency >= 45 && frequency <= 65);
    const validOptionalTimestamp = timestamp === undefined ||
      (typeof timestamp === "string" && Number.isFinite(Date.parse(timestamp)));
    const validSampleId = sampleId === undefined ||
      (typeof sampleId === "string" && sampleId.length > 0 && sampleId.length <= 160);
    const validValues = values.every((value) =>
      typeof value === "number" && Number.isFinite(value) && value >= 0
    );

    if (
      typeof deviceId !== "string" || !deviceId.trim() ||
      !["hardware", "legacy"].includes(normalizedSource) ||
      !validOptionalFrequency || !validOptionalTimestamp || !validSampleId || !validValues ||
      voltage < 80 || voltage > 260 || current > 100 || power > 23000 ||
      energy > 9999.99 || powerFactor > 1
    ) {
      return res.status(400).json({
        success: false,
        message: "Invalid sensor data",
      });
    }

    const reading = {
      deviceId,
      voltage,
      current,
      power,
      energy,
      powerFactor,
      ...(frequency === undefined ? {} : { frequency }),
      source: normalizedSource,
      deviceConnected: true,
      pzemConnected: normalizedSource === "hardware",
      ...(sampleId ? { sampleId } : {}),
      timestamp: timestamp === undefined ? new Date() : new Date(timestamp),
    };

    const { duplicate, savedReading } = await ingestReading(reading);
    if (!duplicate) {
      console.log(`New ${normalizedSource} reading saved:`, savedReading);
    }

    res.status(duplicate ? 200 : 201).json({
      success: true,
      message: duplicate ? "Duplicate reading ignored" : "Reading saved successfully",
      duplicate,
      data: savedReading,
    });
  } catch (error) {
    console.error("Error saving reading:", error);

    res.status(500).json({
      success: false,
      message: "Failed to save reading",
    });
  }
});

// Get latest sensor reading (Preserved without changes)
app.get("/api/readings/latest", async (req, res) => {
  try {
    const readingsCollection = getReadingsCollection();
    const filter = typeof req.query.deviceId === "string" && req.query.deviceId.trim()
      ? { deviceId: req.query.deviceId.trim() }
      : {};
    if (req.query.source === "hardware") filter.source = "hardware";
    const reading = await readingsCollection.findOne(
      filter,
      { sort: { timestamp: -1 } }
    );

    if (!reading) {
      return res.status(404).json({
        success: false,
        message: "No readings available yet",
      });
    }

    res.json({
      success: true,
      data: {
        ...reading,
        predictedAppliance: reading.predictedAppliance ?? null,
        confidence: reading.confidence ?? null,
        mlOnline: reading.mlOnline ?? Boolean(getLastHealthCache().online),
      },
    });
  } catch (error) {
    console.error("Error fetching reading:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch reading",
    });
  }
});

async function summarizeMeterPeriod(readingsCollection, deviceId, start, end) {
  const match = {
    deviceId,
    source: "hardware",
    timestamp: { $gte: start, $lt: end },
  };
  const [baseline, periodRows] = await Promise.all([
    readingsCollection.findOne(
      { deviceId, source: "hardware", timestamp: { $lt: start } },
      { sort: { timestamp: -1, _id: -1 }, projection: { energy: 1 } }
    ),
    readingsCollection.aggregate([
      { $match: match },
      { $sort: { timestamp: 1, _id: 1 } },
      { $group: {
        _id: null,
        firstEnergy: { $first: "$energy" },
        lastEnergy: { $last: "$energy" },
        count: { $sum: 1 },
      } },
    ]).next(),
  ]);

  if (!baseline || !periodRows) {
    return { available: false, energyKwh: null, sampleCount: periodRows?.count || 0, meterReset: false };
  }

  const delta = periodRows.lastEnergy - baseline.energy;
  if (!Number.isFinite(delta) || delta < 0) {
    return { available: false, energyKwh: null, sampleCount: periodRows.count, meterReset: true };
  }

  return { available: true, energyKwh: delta, sampleCount: periodRows.count, meterReset: false };
}

// Daily and month-to-date usage use the PZEM's cumulative kWh counter.
// A summary is withheld until there is a pre-period baseline reading.
app.get("/api/readings/summary", async (req, res) => {
  try {
    const deviceId = typeof req.query.deviceId === "string" ? req.query.deviceId.trim() : "";
    const offsetRaw = req.query.timezoneOffsetMinutes;
    const timezoneOffsetMinutes = offsetRaw === undefined ? 0 : Number(offsetRaw);
    if (!deviceId || !Number.isInteger(timezoneOffsetMinutes) || timezoneOffsetMinutes < -720 || timezoneOffsetMinutes > 840) {
      return res.status(400).json({ success: false, message: "A deviceId and valid timezone offset are required" });
    }

    const now = new Date();
    const localNow = new Date(now.getTime() - timezoneOffsetMinutes * 60000);
    const year = localNow.getUTCFullYear();
    const month = localNow.getUTCMonth();
    const day = localNow.getUTCDate();
    const dayStart = new Date(Date.UTC(year, month, day) + timezoneOffsetMinutes * 60000);
    const monthStart = new Date(Date.UTC(year, month, 1) + timezoneOffsetMinutes * 60000);
    const tomorrowStart = new Date(Date.UTC(year, month, day + 1) + timezoneOffsetMinutes * 60000);
    const nextMonthStart = new Date(Date.UTC(year, month + 1, 1) + timezoneOffsetMinutes * 60000);
    const readingsCollection = getReadingsCollection();
    const [daily, monthly, recentReadings] = await Promise.all([
      summarizeMeterPeriod(readingsCollection, deviceId, dayStart, tomorrowStart),
      summarizeMeterPeriod(readingsCollection, deviceId, monthStart, nextMonthStart),
      readingsCollection
        .find({ deviceId, source: "hardware", timestamp: { $gte: monthStart, $lt: nextMonthStart } })
        .sort({ timestamp: -1 })
        .limit(500)
        .toArray(),
    ]);

    const breakdownMap = new Map();
    for (const r of recentReadings) {
      const label = r.predictedAppliance || "unknown";
      const entry = breakdownMap.get(label) || { appliance: label, sampleCount: 0, totalPowerW: 0, energyKwh: 0 };
      entry.sampleCount += 1;
      entry.totalPowerW += Number(r.power || 0);
      entry.energyKwh += (Number(r.power || 0) * (2 / 3600)) / 1000;
      breakdownMap.set(label, entry);
    }

    const monthlyKwh = monthly?.available && monthly.energyKwh !== null ? monthly.energyKwh : 0;
    const slabStatus = getBercSlabStatus(monthlyKwh);
    const totalSamples = recentReadings.length || 1;
    const applianceBreakdown = Array.from(breakdownMap.values()).map((item) => {
      const kwh = Number(item.energyKwh.toFixed(6));
      return {
        appliance: item.appliance,
        sampleCount: item.sampleCount,
        durationSeconds: item.sampleCount * 2,
        sharePercent: Number(((item.sampleCount / totalSamples) * 100).toFixed(1)),
        energyKwh: kwh,
        costBdt: Number((kwh * slabStatus.currentRate * 1.05).toFixed(2)),
      };
    });

    return res.json({ success: true, data: { deviceId, source: "hardware", daily, monthly, slabStatus, applianceBreakdown } });
  } catch (error) {
    console.error("Error summarizing readings:", error);
    return res.status(500).json({ success: false, message: "Failed to summarize readings" });
  }
});

// Get historical sensor readings (Preserved without changes)
app.get("/api/readings/history", async (req, res) => {
  try {
    const { deviceId, limit } = req.query;

    // Build filter query
    const filter = {};
    if (typeof deviceId === "string" && deviceId.trim() !== "") {
      filter.deviceId = deviceId.trim();
    }
    if (req.query.source === "hardware") filter.source = "hardware";

    // Validate limit parameter strictly as a positive integer (fallback to default 50, clamp to max 500)
    const DEFAULT_LIMIT = 50;
    const MAX_LIMIT = 500;
    let parsedLimit = DEFAULT_LIMIT;

    if (limit !== undefined) {
      const isPositiveInteger =
        typeof limit === "string" && /^[1-9]\d*$/.test(limit.trim());
      if (isPositiveInteger) {
        parsedLimit = Math.min(parseInt(limit, 10), MAX_LIMIT);
      } else {
        parsedLimit = DEFAULT_LIMIT;
      }
    }

    const readingsCollection = getReadingsCollection();
    // Query readings with secondary sort on _id for deterministic ordering
    const readings = await readingsCollection
      .find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .limit(parsedLimit)
      .toArray();

    // Return in chronological order (oldest first)
    readings.reverse();

    res.json({
      success: true,
      count: readings.length,
      data: readings,
    });
  } catch (error) {
    console.error("Error fetching readings history:", error);

    res.status(500).json({
      success: false,
      message: "Failed to fetch readings history",
    });
  }
});

// --- Grid Health & Anomaly Alerts ---
app.get("/api/alerts", (req, res) => {
  res.json({
    success: true,
    count: alertsBuffer.length,
    overloadThresholdW,
    data: alertsBuffer,
  });
});

app.post("/api/alerts/clear", (req, res) => {
  alertsBuffer.length = 0;
  res.json({ success: true, message: "Alerts cleared", data: [] });
});

app.post("/api/settings/thresholds", (req, res) => {
  const threshold = Number(req.body?.overloadThresholdW);
  if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 23000) {
    return res.status(400).json({
      success: false,
      message: "overloadThresholdW must be a number between 1 and 23000",
    });
  }
  overloadThresholdW = threshold;
  return res.json({
    success: true,
    data: { overloadThresholdW },
  });
});

// --- Demo / Simulation Mode ---
function generateDemoReading() {
  demoTick += 1;
  const phase = demoTick % 16;
  let voltage = 229.5 + (Math.random() - 0.5) * 3.0;
  let power = 0.0;
  let powerFactor = 0.95;

  if (phase < 3) {
    // idle / standby
    power = 1.5 + Math.random() * 1.2;
    powerFactor = 0.62;
  } else if (phase < 7) {
    // led_bulb (~5W)
    power = 4.8 + (Math.random() - 0.5) * 0.6;
    powerFactor = 0.88;
  } else if (phase < 11) {
    // electric_fan (~15W)
    power = 14.8 + (Math.random() - 0.5) * 1.2;
    powerFactor = 0.93;
  } else if (phase < 15) {
    // glue_gun (~32W)
    power = 31.5 + (Math.random() - 0.5) * 2.0;
    powerFactor = 0.98;
  } else {
    // occasional voltage/overload spike
    voltage = 254.0;
    power = Math.max(overloadThresholdW + 8, 45.0);
    powerFactor = 0.91;
  }

  const frequency = 50.0 + (Math.random() - 0.5) * 0.1;
  const current = Number((power / (voltage * powerFactor)).toFixed(3));
  demoEnergyKwh = Number((demoEnergyKwh + (power * (2 / 3600)) / 1000).toFixed(6));

  return {
    deviceId: "wattwise-esp32",
    voltage: Number(voltage.toFixed(1)),
    current,
    power: Number(power.toFixed(2)),
    energy: demoEnergyKwh,
    powerFactor: Number(powerFactor.toFixed(2)),
    frequency: Number(frequency.toFixed(2)),
    source: "hardware",
    deviceConnected: true,
    pzemConnected: true,
    sampleId: `demo-${Date.now()}-${demoTick}`,
    timestamp: new Date(),
  };
}

app.get("/api/demo/mode", (req, res) => {
  res.json({ success: true, data: { enabled: demoModeEnabled } });
});

app.post("/api/demo/mode", (req, res) => {
  const enabled = Boolean(req.body?.enabled);
  if (enabled && !demoModeEnabled) {
    demoModeEnabled = true;
    deviceStatus = {
      deviceId: "wattwise-esp32",
      deviceConnected: true,
      pzemConnected: true,
      sourceMode: "hardware",
      error: null,
      lastSeen: new Date().toISOString(),
    };
    demoInterval = setInterval(async () => {
      try {
        deviceStatus.lastSeen = new Date().toISOString();
        const reading = generateDemoReading();
        await ingestReading(reading);
      } catch (err) {
        console.error("[DEMO MODE ERROR]", err.message);
      }
    }, 2000);
  } else if (!enabled && demoModeEnabled) {
    demoModeEnabled = false;
    if (demoInterval) {
      clearInterval(demoInterval);
      demoInterval = null;
    }
  }
  res.json({ success: true, data: { enabled: demoModeEnabled } });
});

// --- One-Tap CSV Export ---
app.get("/api/readings/export", async (req, res) => {
  try {
    const readingsCollection = getReadingsCollection();
    const filter = typeof req.query.deviceId === "string" && req.query.deviceId.trim()
      ? { deviceId: req.query.deviceId.trim() }
      : {};
    const limit = Math.min(Math.max(Number(req.query.limit) || 200, 1), 1000);
    const rows = await readingsCollection
      .find(filter)
      .sort({ timestamp: -1 })
      .limit(limit)
      .toArray();

    const header = "timestamp,voltage,current,power,energy,frequency,powerFactor,predictedAppliance,confidence";
    const csvLines = rows.map((r) => [
      r.timestamp instanceof Date ? r.timestamp.toISOString() : (r.timestamp || ""),
      r.voltage ?? "",
      r.current ?? "",
      r.power ?? "",
      r.energy ?? "",
      r.frequency ?? "",
      r.powerFactor ?? "",
      r.predictedAppliance ?? "",
      r.confidence ?? "",
    ].join(","));

    const csv = [header, ...csvLines].join("\n");
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", 'attachment; filename="wattwise-readings.csv"');
    return res.status(200).send(csv);
  } catch (error) {
    console.error("Error exporting CSV:", error);
    return res.status(500).json({ success: false, message: "Failed to export CSV" });
  }
});

// Connect database before starting server
async function startServer() {
  try {
    if (!process.env.MONGODB_URI) {
      throw new Error("MONGODB_URI is missing from .env");
    }

    await initDatabase();

    const PORT = process.env.PORT || 5000;

    app.listen(PORT, "0.0.0.0", () => {
      console.log(`WattWise server running on port ${PORT}`);
      publishLocalApiService(PORT);
    });
  } catch (error) {
    console.error("Database connection failed:", error.message);
    process.exit(1);
  }
}

// Only start listening if run directly (allows importing in tests)
if (require.main === module) {
  startServer();
}

module.exports = { app, startServer };
