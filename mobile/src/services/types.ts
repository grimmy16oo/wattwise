export interface Reading {
  _id?: string;
  deviceId: string;
  voltage: number;
  current: number;
  power: number;
  energy: number;
  powerFactor: number;
  frequency?: number;
  timestamp?: string;
  source?: 'hardware' | 'legacy';
  sampleId?: string;
  deviceConnected?: boolean;
  pzemConnected?: boolean;
}

export interface DeviceStatus {
  deviceId: string;
  deviceConnected: boolean;
  pzemConnected: boolean;
  sourceMode: 'hardware' | 'waiting_for_pzem' | 'disconnected';
  error: string | null;
  lastSeen: string | null;
}

export interface ApiResponse<T> {
  success: boolean;
  message?: string;
  count?: number;
  data: T;
}

export interface HealthResponse {
  success: boolean;
  service: string;
  status: string;
  database: string;
}

export interface MeterPeriodSummary {
  available: boolean;
  energyKwh: number | null;
  sampleCount: number;
  meterReset: boolean;
}

export interface ReadingSummary {
  deviceId: string;
  source: 'hardware';
  daily: MeterPeriodSummary;
  monthly: MeterPeriodSummary;
}

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
  isEmpty?: boolean;
}
