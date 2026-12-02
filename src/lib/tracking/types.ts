export type TrackingSourceType = "hardware" | "phone";

export type TrackingMode = "auto" | "hardware" | "phone";

export type TrackingStatusEventType = "hardware_connected" | "phone_mode_active" | "reconnecting";

export type TrackingTransport =
  | "websocket"
  | "sse"
  | "rest_polling"
  | "ble"
  | "phone_gps"
  | "health_connect"
  | "sensor"
  | "manual"
  | "simulated";

export type ActivityState = "stationary" | "walking" | "running" | "in_transit" | "unknown";

export type VitalsSource =
  "hardware" | "ble" | "health_connect" | "sensor" | "manual" | "simulated";

export interface LocationSnapshot {
  latitude: number | null;
  longitude: number | null;
  accuracyMeters: number | null;
  speedMps: number | null;
  headingDeg: number | null;
  satellites: number;
  hasFix: boolean;
  address: string;
  updatedAt: string | null;
}

export interface VitalsSnapshot {
  heartRateBpm: number | null;
  spo2Pct: number | null;
  temperatureC: number | null;
  respiratoryRate: number | null;
  steps: number | null;
  activity: ActivityState;
  motionMagnitude: number | null;
  source: VitalsSource;
  updatedAt: string | null;
}

export interface ManualVitalsInput {
  heartRateBpm?: number | null;
  spo2Pct?: number | null;
  temperatureC?: number | null;
  respiratoryRate?: number | null;
  steps?: number | null;
  activity?: ActivityState;
}

export interface HardwareGpsPacket {
  latitude: number | null;
  longitude: number | null;
  satellites: number;
  gps_fix: boolean;
  sos_active: boolean;
  ambulance_requested?: boolean;
  hardware_button_pressed?: boolean;
  driver_accepted?: boolean;
  patient_location?: {
    latitude: number;
    longitude: number;
    address?: string;
  };
  heart_rate?: number | null;
  spo2?: number | null;
  temperature?: number | null;
  timestamp: string | null;
  connected: boolean;
  is_fresh: boolean;
  port: string;
  baud: number;
  simulated: boolean;
}

export interface HardwareMeta {
  connected: boolean;
  wsConnected: boolean;
  sseConnected: boolean;
  bleConnected: boolean;
  bleDeviceName: string | null;
  port: string;
  baud: number;
  isFresh: boolean;
  simulated: boolean;
  lastError: string | null;
  rawLatitude: number | null;
  rawLongitude: number | null;
  rawSatellites: number;
}

export interface PhoneMeta {
  gpsAvailable: boolean;
  gpsPermissionDenied: boolean;
  isLocating: boolean;
  motionAvailable: boolean;
  healthConnectAvailable: boolean;
  healthConnectConnected: boolean;
  simulatedVitalsActive: boolean;
  lastError: string | null;
}

export interface SosState {
  active: boolean;
  ambulanceRequested: boolean;
  hardwareButtonPressed: boolean;
  driverAccepted: boolean;
  dismissed: boolean;
  lastTriggeredAt: string | null;
}

export interface SosEvent {
  id: string;
  timestamp: string;
  lat: number | null;
  lng: number | null;
  sats: number;
  source: TrackingSourceType;
  note?: string;
}

export interface TrackingStatusEvent {
  type: TrackingStatusEventType;
  source: TrackingSourceType;
  transport?: TrackingTransport;
  message: string;
  timestamp: string;
  attempt?: number;
}

export interface TrackingSessionState {
  sessionId: string;
  startedAt: string;
  mode: TrackingMode;
  activeSource: TrackingSourceType;
  statusEvent: TrackingStatusEventType;
  statusMessage: string;
  location: LocationSnapshot;
  patientLocation: LocationSnapshot;
  ambulanceLocation: LocationSnapshot;
  vitals: VitalsSnapshot;
  hardware: HardwareMeta;
  phone: PhoneMeta;
  sos: SosState;
  trail: [number, number][];
  sosEvents: SosEvent[];
  statusHistory: TrackingStatusEvent[];
  lastUpdatedAt: string | null;
}

export interface HealthConnectBridge {
  isAvailable(): Promise<boolean> | boolean;
  requestPermissions?(): Promise<boolean>;
  readLatestVitals(): Promise<Partial<VitalsSnapshot> | null>;
  subscribeVitals?(cb: (vitals: Partial<VitalsSnapshot>) => void): () => void;
}

export interface NativeGeolocationBridge {
  getCurrentPosition(options?: PositionOptions): Promise<GeolocationPosition>;
  watchPosition(
    success: PositionCallback,
    error?: PositionErrorCallback,
    options?: PositionOptions,
  ): Promise<string | number> | string | number;
  clearWatch(watchId: string | number): Promise<void> | void;
}

export interface HardwareProviderUpdate {
  kind: "hardware";
  connected: boolean;
  reconnecting: boolean;
  attempt?: number;
  transport?: TrackingTransport;
  location?: Partial<LocationSnapshot>;
  vitals?: Partial<VitalsSnapshot>;
  hardware: HardwareMeta;
  sos?: Partial<SosState>;
  patientLocation?: {
    latitude: number;
    longitude: number;
    address?: string;
  };
  error?: string | null;
}

export interface PhoneProviderUpdate {
  kind: "phone";
  location?: Partial<LocationSnapshot>;
  vitals?: Partial<VitalsSnapshot>;
  phone: PhoneMeta;
  error?: string | null;
}

export type ProviderUpdate = HardwareProviderUpdate | PhoneProviderUpdate;

export interface TrackingProvider<TUpdate extends ProviderUpdate = ProviderUpdate> {
  readonly kind: TrackingSourceType;
  start(): Promise<void> | void;
  stop(): Promise<void> | void;
  isAvailable(): boolean;
  subscribe(listener: (update: TUpdate) => void): () => void;
}
