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
  predictedAppliance?: string | null;
  confidence?: number | null;
  mlOnline?: boolean;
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

export interface ApplianceBreakdownItem {
  appliance: string;
  sampleCount: number;
  durationSeconds: number;
  sharePercent: number;
  energyKwh: number;
  costBdt?: number;
}

export interface SlabStatus {
  currentSlab: string;
  currentRate: number;
  nextSlab: string;
  nextRate: number;
  kwhToNextSlab: number;
  warningMessage: string;
}

export interface ReadingSummary {
  deviceId: string;
  source: 'hardware';
  daily: MeterPeriodSummary;
  monthly: MeterPeriodSummary;
  slabStatus?: SlabStatus;
  applianceBreakdown?: ApplianceBreakdownItem[];
}

export interface GridAlert {
  id: string;
  timestamp: string;
  deviceId: string;
  type: 'voltage_sag' | 'voltage_surge' | 'overload' | 'poor_power_factor' | 'standby_load' | 'forgotten_on';
  severity: 'critical' | 'warning';
  title: string;
  message: string;
  value: number;
  runtimeSeconds?: number;
  appliance?: string;
}

export interface ApiResult<T> {
  data: T | null;
  error: string | null;
  isEmpty?: boolean;
}

export interface AppliancePredictionItem {
  detected: boolean;
  probability: number;
  estimated_power_w: number;
}

export interface AppliancePrediction {
  _id?: string;
  deviceId: string;
  readingId?: string | null;
  sampleId?: string | null;
  timestamp: string;
  predictedAt?: string;
  modelVersion: string;
  selectedModel?: string;
  dataProvenance?: string;
  totalMeasuredPowerW: number;
  uncertain: boolean;
  appliances: {
    bulb: AppliancePredictionItem;
    fan: AppliancePredictionItem;
    glue_gun: AppliancePredictionItem;
  };
}

export interface ModelStatus {
  online: boolean;
  modelVersion: string | null;
  selectedModel: string | null;
  checkedAt: string | null;
  error: string | null;
}
