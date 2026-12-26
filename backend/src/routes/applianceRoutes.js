const express = require('express');
const {
  getReadingsCollection,
  getLabelledReadingsCollection,
  getAppliancePredictionsCollection,
} = require('../config/db');
const { checkMlServiceHealth } = require('../services/mlService');

const router = express.Router();

const SCENARIO_PRESETS = {
  all_off: { bulbOn: false, fanOn: false, fanSpeed: 'off', glueGunOn: false },
  bulb_only: { bulbOn: true, fanOn: false, fanSpeed: 'off', glueGunOn: false },
  fan_low: { bulbOn: false, fanOn: true, fanSpeed: 'low', glueGunOn: false },
  fan_high: { bulbOn: false, fanOn: true, fanSpeed: 'high', glueGunOn: false },
  glue_gun_heating: { bulbOn: false, fanOn: false, fanSpeed: 'off', glueGunOn: true },
  bulb_fan: { bulbOn: true, fanOn: true, fanSpeed: 'unknown', glueGunOn: false },
  bulb_glue_gun: { bulbOn: true, fanOn: false, fanSpeed: 'off', glueGunOn: true },
  fan_glue_gun: { bulbOn: false, fanOn: true, fanSpeed: 'unknown', glueGunOn: true },
  all_on: { bulbOn: true, fanOn: true, fanSpeed: 'unknown', glueGunOn: true },
};

const ALLOWED_FAN_SPEEDS = new Set(['off', 'low', 'high', 'unknown']);
const ALLOWED_QUALITIES = new Set(['verified', 'transition', 'uncertain']);

// In-memory active collection session for continuous 2-second hardware labelling
let activeCollectionSession = {
  active: false,
  deviceId: 'wattwise-esp32',
  scenario: 'all_off',
  bulbOn: false,
  fanOn: false,
  fanSpeed: 'off',
  glueGunOn: false,
  labelQuality: 'verified',
  notes: '',
  startedAt: null,
  capturedCount: 0,
};

function normalizeLabelPayload(body = {}) {
  const scenario = typeof body.scenario === 'string' ? body.scenario.trim() : '';
  const preset = SCENARIO_PRESETS[scenario] || null;

  const bulbOn = typeof body.bulbOn === 'boolean' ? body.bulbOn : preset?.bulbOn;
  const fanOn = typeof body.fanOn === 'boolean' ? body.fanOn : preset?.fanOn;
  const glueGunOn = typeof body.glueGunOn === 'boolean' ? body.glueGunOn : preset?.glueGunOn;

  if (typeof bulbOn !== 'boolean' || typeof fanOn !== 'boolean' || typeof glueGunOn !== 'boolean') {
    return { error: 'bulbOn, fanOn, and glueGunOn booleans (or a valid scenario preset) are required.' };
  }

  let fanSpeed = typeof body.fanSpeed === 'string' ? body.fanSpeed.trim() : (preset?.fanSpeed || (fanOn ? 'unknown' : 'off'));
  if (!fanOn) fanSpeed = 'off';
  if (!ALLOWED_FAN_SPEEDS.has(fanSpeed)) {
    return { error: 'fanSpeed must be one of: off, low, high, unknown.' };
  }

  const labelQuality = typeof body.labelQuality === 'string' ? body.labelQuality.trim() : 'verified';
  if (!ALLOWED_QUALITIES.has(labelQuality)) {
    return { error: 'labelQuality must be one of: verified, transition, uncertain.' };
  }

  const deviceId = typeof body.deviceId === 'string' && body.deviceId.trim()
    ? body.deviceId.trim()
    : 'wattwise-esp32';

  const resolvedScenario = scenario || [
    bulbOn ? 'bulb' : null,
    fanOn ? `fan_${fanSpeed}` : null,
    glueGunOn ? 'glue_gun' : null,
  ].filter(Boolean).join('_') || 'all_off';

  return {
    deviceId,
    scenario: resolvedScenario,
    bulbOn,
    fanOn,
    fanSpeed,
    glueGunOn,
    labelQuality,
    notes: typeof body.notes === 'string' ? body.notes.slice(0, 200) : '',
  };
}

function buildLabelledDocument(reading, labelMeta) {
  return {
    timestamp: reading.timestamp instanceof Date ? reading.timestamp : new Date(reading.timestamp || Date.now()),
    deviceId: reading.deviceId,
    readingId: reading._id || null,
    sampleId: reading.sampleId || null,
    voltage: reading.voltage,
    current: reading.current,
    power: reading.power,
    energy: reading.energy,
    powerFactor: reading.powerFactor,
    frequency: reading.frequency ?? null,
    bulbState: labelMeta.bulbOn ? 1 : 0,
    fanState: labelMeta.fanOn ? labelMeta.fanSpeed : 'off',
    fanOn: labelMeta.fanOn ? 1 : 0,
    glueGunState: labelMeta.glueGunOn ? 1 : 0,
    scenario: labelMeta.scenario,
    dataSource: 'real_hardware',
    labelQuality: labelMeta.labelQuality,
    notes: labelMeta.notes || '',
    collectedAt: new Date(),
  };
}

/**
 * Non-blocking hook called by server.js when a new hardware reading arrives.
 */
async function recordSessionLabelIfActive(reading) {
  if (!activeCollectionSession.active) return;
  if (!reading || reading.source !== 'hardware') return;
  if (reading.deviceId !== activeCollectionSession.deviceId) return;

  const collection = getLabelledReadingsCollection();
  if (!collection) return;

  const doc = buildLabelledDocument(reading, activeCollectionSession);
  await collection.insertOne(doc);
  activeCollectionSession.capturedCount += 1;
}

// POST /api/appliances/collect-label
// Captures either provided hardware sensor values or the latest fresh hardware reading.
router.post('/collect-label', async (req, res) => {
  try {
    const labelMeta = normalizeLabelPayload(req.body);
    if (labelMeta.error) {
      return res.status(400).json({ success: false, message: labelMeta.error });
    }

    const body = req.body || {};
    const hasInlineSensor = ['voltage', 'current', 'power', 'energy', 'powerFactor'].every(
      (k) => typeof body[k] === 'number' && Number.isFinite(body[k])
    );

    let reading;
    if (hasInlineSensor) {
      if (body.dataSource && body.dataSource !== 'real_hardware') {
        return res.status(400).json({
          success: false,
          message: 'Only real_hardware readings may be recorded through this endpoint.',
        });
      }
      reading = {
        deviceId: labelMeta.deviceId,
        voltage: body.voltage,
        current: body.current,
        power: body.power,
        energy: body.energy,
        powerFactor: body.powerFactor,
        frequency: typeof body.frequency === 'number' ? body.frequency : null,
        timestamp: body.timestamp ? new Date(body.timestamp) : new Date(),
        sampleId: typeof body.sampleId === 'string' ? body.sampleId : null,
      };
    } else {
      const readingsCollection = getReadingsCollection();
      const latest = await readingsCollection.findOne(
        { deviceId: labelMeta.deviceId, source: 'hardware' },
        { sort: { timestamp: -1, _id: -1 } }
      );
      if (!latest) {
        return res.status(404).json({
          success: false,
          message: 'No real hardware readings found for this device yet.',
        });
      }
      const maxAgeMs = typeof body.maxAgeMs === 'number' ? body.maxAgeMs : 15000;
      if (Date.now() - new Date(latest.timestamp).getTime() > maxAgeMs) {
        return res.status(409).json({
          success: false,
          message: 'Latest hardware reading is stale (>15s old). Ensure ESP32 and PZEM are streaming.',
        });
      }
      reading = latest;
    }

    const collection = getLabelledReadingsCollection();
    const doc = buildLabelledDocument(reading, labelMeta);
    const result = await collection.insertOne(doc);

    return res.status(201).json({
      success: true,
      message: 'Labelled real-hardware reading saved.',
      data: { ...doc, _id: result.insertedId },
    });
  } catch (err) {
    console.error('[COLLECT-LABEL ERROR]', err);
    return res.status(500).json({ success: false, message: 'Failed to save labelled reading.' });
  }
});

// Start continuous 2-second labelling session
router.post('/collect-session/start', (req, res) => {
  const labelMeta = normalizeLabelPayload(req.body);
  if (labelMeta.error) {
    return res.status(400).json({ success: false, message: labelMeta.error });
  }

  activeCollectionSession = {
    active: true,
    ...labelMeta,
    startedAt: new Date().toISOString(),
    capturedCount: 0,
  };

  return res.json({
    success: true,
    message: `Started continuous labelling for scenario '${labelMeta.scenario}'.`,
    data: activeCollectionSession,
  });
});

// Stop continuous labelling session
router.post('/collect-session/stop', (req, res) => {
  const summary = { ...activeCollectionSession };
  activeCollectionSession.active = false;
  return res.json({
    success: true,
    message: 'Stopped continuous labelling session.',
    data: summary,
  });
});

// Get current collection session status
router.get('/collect-session/status', (req, res) => {
  return res.json({ success: true, data: activeCollectionSession });
});

// List collected labelled readings & per-scenario counts
router.get('/labels', async (req, res) => {
  try {
    const collection = getLabelledReadingsCollection();
    const limitRaw = Number(req.query.limit);
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 5000) : 100;
    const filter = { dataSource: 'real_hardware' };
    if (typeof req.query.deviceId === 'string' && req.query.deviceId.trim()) {
      filter.deviceId = req.query.deviceId.trim();
    }
    if (typeof req.query.scenario === 'string' && req.query.scenario.trim()) {
      filter.scenario = req.query.scenario.trim();
    }

    const [rows, counts] = await Promise.all([
      collection.find(filter).sort({ timestamp: -1, _id: -1 }).limit(limit).toArray(),
      collection.aggregate([
        { $match: { dataSource: 'real_hardware' } },
        { $group: { _id: '$scenario', count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]).toArray(),
    ]);

    return res.json({
      success: true,
      count: rows.length,
      scenarioCounts: Object.fromEntries(counts.map((c) => [c._id, c.count])),
      data: rows,
    });
  } catch (err) {
    console.error('[GET LABELS ERROR]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch labelled readings.' });
  }
});

// GET /api/appliances/model-status
router.get('/model-status', async (req, res) => {
  const health = await checkMlServiceHealth();
  return res.json({ success: true, data: health });
});

// GET /api/appliances/latest
router.get('/latest', async (req, res) => {
  try {
    const collection = getAppliancePredictionsCollection();
    const filter = typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
      ? { deviceId: req.query.deviceId.trim() }
      : {};
    const prediction = await collection.findOne(filter, { sort: { timestamp: -1, _id: -1 } });
    if (!prediction) {
      return res.status(404).json({
        success: false,
        message: 'No appliance predictions available yet.',
      });
    }
    return res.json({ success: true, data: prediction });
  } catch (err) {
    console.error('[APPLIANCES LATEST ERROR]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch latest appliance prediction.' });
  }
});

// GET /api/appliances/history
router.get('/history', async (req, res) => {
  try {
    const collection = getAppliancePredictionsCollection();
    const filter = typeof req.query.deviceId === 'string' && req.query.deviceId.trim()
      ? { deviceId: req.query.deviceId.trim() }
      : {};
    const limitRaw = Number(req.query.limit);
    const limit = Number.isInteger(limitRaw) && limitRaw > 0 ? Math.min(limitRaw, 500) : 50;
    const rows = await collection
      .find(filter)
      .sort({ timestamp: -1, _id: -1 })
      .limit(limit)
      .toArray();
    rows.reverse();
    return res.json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    console.error('[APPLIANCES HISTORY ERROR]', err);
    return res.status(500).json({ success: false, message: 'Failed to fetch appliance prediction history.' });
  }
});

module.exports = {
  router,
  recordSessionLabelIfActive,
  SCENARIO_PRESETS,
};
