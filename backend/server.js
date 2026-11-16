const express = require("express");
const cors = require("cors");
const { Bonjour } = require("bonjour-service");
require("dotenv").config();

const {
  initDatabase,
  getDb,
  getReadingsCollection,
} = require("./src/config/db");
const authRoutes = require("./src/routes/authRoutes");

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

// Mount Authentication Routes
app.use("/api/auth", authRoutes);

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

    const readingsCollection = getReadingsCollection();
    let result;
    let duplicate = false;
    if (sampleId) {
      result = await readingsCollection.updateOne(
        { deviceId, sampleId },
        { $setOnInsert: reading },
        { upsert: true }
      );
      duplicate = result.upsertedCount === 0;
    } else {
      result = await readingsCollection.insertOne(reading);
    }

    if (!duplicate) console.log(`New ${normalizedSource} reading saved:`, reading);

    res.status(duplicate ? 200 : 201).json({
      success: true,
      message: duplicate ? "Duplicate reading ignored" : "Reading saved successfully",
      duplicate,
      data: {
        ...reading,
        _id: result.upsertedId || result.insertedId,
      },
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
      data: reading,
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
    const [daily, monthly] = await Promise.all([
      summarizeMeterPeriod(readingsCollection, deviceId, dayStart, tomorrowStart),
      summarizeMeterPeriod(readingsCollection, deviceId, monthStart, nextMonthStart),
    ]);

    return res.json({ success: true, data: { deviceId, source: "hardware", daily, monthly } });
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
