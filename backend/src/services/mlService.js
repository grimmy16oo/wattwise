const { getAppliancePredictionsCollection } = require('../config/db');

const ML_SERVICE_URL = (process.env.ML_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, '');
const ML_INFERENCE_MIN_INTERVAL_MS = Number(process.env.ML_INFERENCE_MIN_INTERVAL_MS || 4000);
const ML_SIGNIFICANT_POWER_DELTA_W = Number(process.env.ML_SIGNIFICANT_POWER_DELTA_W || 2.0);
const ML_TIMEOUT_MS = 2500;

// Per-device throttling state to avoid redundant inference on 2-second steady-state polls
const deviceThrottleState = new Map();

let lastHealthCache = {
  online: false,
  modelVersion: null,
  selectedModel: null,
  checkedAt: null,
  error: 'Not checked yet',
};

async function checkMlServiceHealth() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);
  try {
    const res = await fetch(`${ML_SERVICE_URL}/health`, { signal: controller.signal });
    if (!res.ok) {
      lastHealthCache = {
        online: false,
        modelVersion: null,
        selectedModel: null,
        checkedAt: new Date().toISOString(),
        error: `ML service returned HTTP ${res.status}`,
      };
      return lastHealthCache;
    }
    const json = await res.json();
    lastHealthCache = {
      online: Boolean(json.model_loaded),
      modelVersion: json.model_version || null,
      selectedModel: json.selected_model || null,
      checkedAt: new Date().toISOString(),
      error: json.model_loaded ? null : 'Model not loaded',
    };
    return lastHealthCache;
  } catch (err) {
    lastHealthCache = {
      online: false,
      modelVersion: null,
      selectedModel: null,
      checkedAt: new Date().toISOString(),
      error: err.name === 'AbortError' ? 'ML service timed out' : err.message,
    };
    return lastHealthCache;
  } finally {
    clearTimeout(timer);
  }
}

function shouldRunInference(deviceId, powerW) {
  const now = Date.now();
  const state = deviceThrottleState.get(deviceId) || {
    lastRunAt: 0,
    lastPowerW: null,
    inFlight: false,
  };

  if (state.inFlight) return false;
  const elapsed = now - state.lastRunAt;
  const powerDelta = state.lastPowerW === null ? Infinity : Math.abs(powerW - state.lastPowerW);

  if (elapsed >= ML_INFERENCE_MIN_INTERVAL_MS || powerDelta >= ML_SIGNIFICANT_POWER_DELTA_W) {
    return true;
  }
  return false;
}

/**
 * Throttled, non-blocking appliance inference for newly saved hardware readings.
 */
async function triggerApplianceInference(reading) {
  if (!reading || reading.source !== 'hardware') return null;

  const deviceId = reading.deviceId;
  if (!shouldRunInference(deviceId, reading.power)) return null;

  const prev = deviceThrottleState.get(deviceId) || { lastRunAt: 0, lastPowerW: null, inFlight: false };
  deviceThrottleState.set(deviceId, { ...prev, inFlight: true });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ML_TIMEOUT_MS);

  try {
    const payload = {
      device_id: deviceId,
      timestamp: reading.timestamp instanceof Date ? reading.timestamp.toISOString() : new Date().toISOString(),
      voltage_v: reading.voltage,
      current_a: reading.current,
      power_w: reading.power,
      power_factor: reading.powerFactor,
      frequency_hz: reading.frequency ?? 50.0,
    };

    const res = await fetch(`${ML_SERVICE_URL}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      throw new Error(`ML /predict HTTP ${res.status}`);
    }

    const prediction = await res.json();
    deviceThrottleState.set(deviceId, {
      lastRunAt: Date.now(),
      lastPowerW: reading.power,
      inFlight: false,
    });

    lastHealthCache = {
      online: true,
      modelVersion: prediction.model_version || null,
      selectedModel: prediction.selected_model || null,
      checkedAt: new Date().toISOString(),
      error: null,
    };

    const predictionsCollection = getAppliancePredictionsCollection();
    if (!predictionsCollection) return prediction;

    const doc = {
      deviceId,
      readingId: reading._id || null,
      sampleId: reading.sampleId || null,
      timestamp: reading.timestamp instanceof Date ? reading.timestamp : new Date(),
      predictedAt: new Date(),
      modelVersion: prediction.model_version,
      selectedModel: prediction.selected_model,
      dataProvenance: prediction.data_provenance,
      totalMeasuredPowerW: prediction.total_measured_power_w,
      uncertain: Boolean(prediction.uncertain),
      appliances: {
        bulb: prediction.bulb,
        fan: prediction.fan,
        glue_gun: prediction.glue_gun,
      },
    };

    const insertResult = await predictionsCollection.insertOne(doc);
    return { ...doc, _id: insertResult.insertedId };
  } catch (err) {
    deviceThrottleState.set(deviceId, {
      ...prev,
      lastRunAt: Date.now(), // back off briefly when ML service is offline
      inFlight: false,
    });
    lastHealthCache = {
      ...lastHealthCache,
      online: false,
      checkedAt: new Date().toISOString(),
      error: err.name === 'AbortError' ? 'ML service timed out' : err.message,
    };
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function summarizePrediction(prediction) {
  if (!prediction || !prediction.appliances) {
    return {
      predictedAppliance: null,
      confidence: null,
      mlOnline: Boolean(lastHealthCache.online),
    };
  }

  const entries = [
    { key: 'led_bulb', data: prediction.appliances.bulb },
    { key: 'electric_fan', data: prediction.appliances.fan },
    { key: 'glue_gun', data: prediction.appliances.glue_gun },
  ].filter((e) => e.data && typeof e.data.probability === 'number');

  const detected = entries.filter((e) => e.data.detected);
  if (detected.length === 0) {
    const maxProb = entries.reduce((m, e) => Math.max(m, e.data.probability), 0);
    return {
      predictedAppliance: 'idle',
      confidence: Number((1 - maxProb).toFixed(4)),
      mlOnline: true,
    };
  }

  detected.sort((a, b) => b.data.probability - a.data.probability);
  return {
    predictedAppliance: detected[0].key,
    confidence: Number(detected[0].data.probability.toFixed(4)),
    mlOnline: true,
  };
}

function getLastHealthCache() {
  return lastHealthCache;
}

module.exports = {
  ML_SERVICE_URL,
  checkMlServiceHealth,
  triggerApplianceInference,
  shouldRunInference,
  summarizePrediction,
  getLastHealthCache,
};
