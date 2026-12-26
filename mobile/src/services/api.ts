import { API_BASE_URL } from './config';
import {
  ApiResponse,
  ApiResult,
  AppliancePrediction,
  DeviceStatus,
  GridAlert,
  HealthResponse,
  ModelStatus,
  Reading,
  ReadingSummary,
} from './types';

const REQUEST_TIMEOUT_MS = 8000;

async function fetchWithTimeout(url: string, options: RequestInit = {}): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        ...(options.headers || {}),
      },
    });
    return response;
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Check backend and database connectivity status
 */
export async function getHealth(): Promise<ApiResult<HealthResponse>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/health`);
    if (!res.ok) {
      return { data: null, error: `Health check failed (HTTP ${res.status})` };
    }
    const json: HealthResponse = await res.json();
    return { data: json, error: null };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message };
  }
}

/**
 * Fetch the latest reading from MongoDB Atlas
 */
export async function getLatestReading(options: { deviceId?: string; source?: 'hardware' } = {}): Promise<ApiResult<Reading>> {
  try {
    const params = new URLSearchParams();
    if (options.deviceId) params.append('deviceId', options.deviceId);
    if (options.source) params.append('source', options.source);
    const queryString = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/readings/latest${queryString}`);

    if (res.status === 404) {
      return { data: null, error: null, isEmpty: true };
    }

    if (!res.ok) {
      return { data: null, error: `Server error (HTTP ${res.status})` };
    }

    const json: ApiResponse<Reading> = await res.json();
    return { data: json.data, error: null, isEmpty: false };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message, isEmpty: false };
  }
}

export async function getDeviceStatus(): Promise<ApiResult<DeviceStatus>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/device/status`);
    if (!res.ok) return { data: null, error: `Device status failed (HTTP ${res.status})` };
    const json: ApiResponse<DeviceStatus> = await res.json();
    return { data: json.data, error: null };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message };
  }
}

/**
 * Fetch historical readings from MongoDB Atlas
 */
export async function getReadingHistory(options: {
  deviceId?: string;
  limit?: number;
  source?: 'hardware';
} = {}): Promise<{ data: Reading[]; count: number; error: string | null; isEmpty: boolean }> {
  try {
    const params = new URLSearchParams();
    if (options.deviceId) {
      params.append('deviceId', options.deviceId);
    }
    if (options.source) params.append('source', options.source);
    if (options.limit) {
      params.append('limit', options.limit.toString());
    }

    const queryString = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/readings/history${queryString}`);

    if (!res.ok) {
      return { data: [], count: 0, error: `Server error (HTTP ${res.status})`, isEmpty: false };
    }

    const json: ApiResponse<Reading[]> = await res.json();
    const readings = json.data || [];
    return {
      data: readings,
      count: json.count ?? readings.length,
      error: null,
      isEmpty: readings.length === 0,
    };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: [], count: 0, error: message, isEmpty: false };
  }
}

export async function getReadingSummary(options: {
  deviceId: string;
  timezoneOffsetMinutes: number;
}): Promise<ApiResult<ReadingSummary>> {
  try {
    const params = new URLSearchParams({
      deviceId: options.deviceId,
      timezoneOffsetMinutes: options.timezoneOffsetMinutes.toString(),
    });
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/readings/summary?${params.toString()}`);
    if (!res.ok) return { data: null, error: `Summary request failed (HTTP ${res.status})` };
    const json: ApiResponse<ReadingSummary> = await res.json();
    return { data: json.data, error: null };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message };
  }
}

export async function getApplianceModelStatus(): Promise<ApiResult<ModelStatus>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/appliances/model-status`);
    if (!res.ok) return { data: null, error: `Model status failed (HTTP ${res.status})` };
    const json: ApiResponse<ModelStatus> = await res.json();
    return { data: json.data, error: null };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message };
  }
}

export async function getLatestAppliancePrediction(deviceId?: string): Promise<ApiResult<AppliancePrediction>> {
  try {
    const params = new URLSearchParams();
    if (deviceId) params.append('deviceId', deviceId);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/appliances/latest${qs}`);
    if (res.status === 404) {
      return { data: null, error: null, isEmpty: true };
    }
    if (!res.ok) {
      return { data: null, error: `Prediction request failed (HTTP ${res.status})`, isEmpty: false };
    }
    const json: ApiResponse<AppliancePrediction> = await res.json();
    return { data: json.data, error: null, isEmpty: false };
  } catch (err: any) {
    const message = err.name === 'AbortError' ? 'Connection timed out' : (err.message || 'Network request failed');
    return { data: null, error: message, isEmpty: false };
  }
}

export async function getAlerts(): Promise<ApiResult<{ alerts: GridAlert[]; overloadThresholdW: number }>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/alerts`);
    if (!res.ok) return { data: null, error: `Alerts failed (HTTP ${res.status})` };
    const json = await res.json();
    return {
      data: {
        alerts: Array.isArray(json.data) ? json.data : [],
        overloadThresholdW: Number(json.overloadThresholdW ?? 35),
      },
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: err.message || 'Network request failed' };
  }
}

export async function clearAlerts(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/alerts/clear`, { method: 'POST' });
    return res.ok;
  } catch {
    return false;
  }
}

export async function updateOverloadThreshold(overloadThresholdW: number): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/settings/thresholds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ overloadThresholdW }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getDemoMode(): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/demo/mode`);
    if (!res.ok) return false;
    const json = await res.json();
    return Boolean(json.data?.enabled);
  } catch {
    return false;
  }
}

export async function setDemoMode(enabled: boolean): Promise<boolean> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/demo/mode`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function exportReadingsCsv(deviceId?: string, limit = 100): Promise<ApiResult<string>> {
  try {
    const params = new URLSearchParams();
    if (deviceId) params.append('deviceId', deviceId);
    params.append('limit', String(limit));
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/readings/export${qs}`);
    if (!res.ok) return { data: null, error: `CSV export failed (HTTP ${res.status})` };
    const csv = await res.text();
    return { data: csv, error: null };
  } catch (err: any) {
    return { data: null, error: err.message || 'Network request failed' };
  }
}

export async function loginUser(email: string, password: string): Promise<ApiResult<{ name: string; email: string; accessToken: string }>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const json = await res.json();
    if (!res.ok) return { data: null, error: json.message || `Login failed (HTTP ${res.status})` };
    return {
      data: {
        name: json.data?.user?.name || email.split('@')[0],
        email: json.data?.user?.email || email,
        accessToken: json.data?.accessToken || '',
      },
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: err.message || 'Network request failed' };
  }
}

export async function registerUser(name: string, email: string, password: string): Promise<ApiResult<{ name: string; email: string }>> {
  try {
    const res = await fetchWithTimeout(`${API_BASE_URL}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, email, password }),
    });
    const json = await res.json();
    if (!res.ok) return { data: null, error: json.message || `Registration failed (HTTP ${res.status})` };
    return {
      data: {
        name: json.data?.user?.name || name,
        email: json.data?.user?.email || email,
      },
      error: null,
    };
  } catch (err: any) {
    return { data: null, error: err.message || 'Network request failed' };
  }
}

/**
 * Formats an ISO timestamp string into human-readable date and time
 */
export function formatTimestamp(timestamp?: string): { date: string; time: string } {
  if (!timestamp) {
    return { date: 'N/A', time: 'N/A' };
  }

  const d = new Date(timestamp);
  if (isNaN(d.getTime())) {
    return { date: 'Invalid date', time: 'N/A' };
  }

  const now = new Date();
  const isToday = d.toDateString() === now.toDateString();

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday = d.toDateString() === yesterday.toDateString();

  let dateStr: string;
  if (isToday) {
    dateStr = 'Today';
  } else if (isYesterday) {
    dateStr = 'Yesterday';
  } else {
    dateStr = d.toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }

  const timeStr = d.toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

  return { date: dateStr, time: timeStr };
}
