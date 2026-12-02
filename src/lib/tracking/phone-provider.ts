import { API_BASE_URL } from "../api";
import type {
  ActivityState,
  HealthConnectBridge,
  LocationSnapshot,
  ManualVitalsInput,
  NativeGeolocationBridge,
  PhoneMeta,
  PhoneProviderUpdate,
  TrackingProvider,
  VitalsSnapshot,
} from "./types";

const STORAGE_KEY_LOCATION = "booked_device_location";

let registeredHealthConnectBridge: HealthConnectBridge | null = null;
let registeredNativeGeoBridge: NativeGeolocationBridge | null = null;

export function registerHealthConnectBridge(bridge: HealthConnectBridge | null): void {
  registeredHealthConnectBridge = bridge;
}

export function registerNativeGeolocationBridge(bridge: NativeGeolocationBridge | null): void {
  registeredNativeGeoBridge = bridge;
}

function discoverHealthConnectBridge(): HealthConnectBridge | null {
  if (registeredHealthConnectBridge) return registeredHealthConnectBridge;
  const g = globalThis as unknown as {
    __HEALTH_COMPANION_HEALTH_CONNECT__?: HealthConnectBridge;
    Capacitor?: { Plugins?: { HealthConnect?: HealthConnectBridge } };
  };
  return g.__HEALTH_COMPANION_HEALTH_CONNECT__ ?? g.Capacitor?.Plugins?.HealthConnect ?? null;
}

function discoverNativeGeolocationBridge(): NativeGeolocationBridge | null {
  if (registeredNativeGeoBridge) return registeredNativeGeoBridge;
  const g = globalThis as unknown as {
    __HEALTH_COMPANION_NATIVE_BRIDGE__?: { geolocation?: NativeGeolocationBridge };
  };
  return g.__HEALTH_COMPANION_NATIVE_BRIDGE__?.geolocation ?? null;
}

function clampOptional(value: number | null | undefined, min: number, max: number): number | null {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return Math.min(max, Math.max(min, value));
}

export interface PhoneProviderOptions {
  apiBaseUrl?: string;
  syncPatientLocation?: boolean;
  enableReverseGeocode?: boolean;
  simulationIntervalMs?: number;
  healthConnectPollMs?: number;
  geolocation?: Geolocation | NativeGeolocationBridge | null;
  healthConnectBridge?: HealthConnectBridge | null;
  fetchImpl?: typeof fetch;
  storage?: Pick<Storage, "getItem" | "setItem"> | null;
}

export class PhoneTrackingProvider implements TrackingProvider<PhoneProviderUpdate> {
  readonly kind = "phone" as const;

  private readonly apiBaseUrl: string;
  private readonly syncPatientLocation: boolean;
  private readonly enableReverseGeocode: boolean;
  private readonly simulationIntervalMs: number;
  private readonly healthConnectPollMs: number;
  private readonly geolocationOverride?: Geolocation | NativeGeolocationBridge | null;
  private readonly healthConnectOverride?: HealthConnectBridge | null;
  private readonly fetchImpl: typeof fetch;
  private readonly storage: Pick<Storage, "getItem" | "setItem"> | null;

  private listeners = new Set<(update: PhoneProviderUpdate) => void>();
  private running = false;
  private watchId: string | number | null = null;
  private simTimer: ReturnType<typeof setInterval> | null = null;
  private hcTimer: ReturnType<typeof setInterval> | null = null;
  private hcUnsubscribe: (() => void) | null = null;
  private motionListener: ((ev: DeviceMotionEvent) => void) | null = null;

  private lastStepTimestamp = 0;
  private lastMotionStepTimestamp = 0;
  private lastReverseGeocodeKey = "";
  private simTick = 0;

  private meta: PhoneMeta = {
    gpsAvailable: false,
    gpsPermissionDenied: false,
    isLocating: false,
    motionAvailable: false,
    healthConnectAvailable: false,
    healthConnectConnected: false,
    simulatedVitalsActive: false,
    lastError: null,
  };

  private location: LocationSnapshot = {
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    speedMps: null,
    headingDeg: null,
    satellites: 0,
    hasFix: false,
    address: "Acquiring phone GPS...",
    updatedAt: null,
  };

  private vitals: VitalsSnapshot = {
    heartRateBpm: null,
    spo2Pct: null,
    temperatureC: null,
    respiratoryRate: null,
    steps: null,
    activity: "unknown",
    motionMagnitude: null,
    source: "sensor",
    updatedAt: null,
  };

  constructor(options: PhoneProviderOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? API_BASE_URL;
    this.syncPatientLocation = options.syncPatientLocation ?? true;
    this.enableReverseGeocode = options.enableReverseGeocode ?? true;
    this.simulationIntervalMs = options.simulationIntervalMs ?? 2000;
    this.healthConnectPollMs = options.healthConnectPollMs ?? 10000;
    this.geolocationOverride = options.geolocation;
    this.healthConnectOverride = options.healthConnectBridge;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.storage =
      options.storage !== undefined
        ? options.storage
        : typeof window !== "undefined"
          ? window.localStorage
          : null;

    this.restoreCachedLocation();
  }

  private getGeolocationApi(): Geolocation | NativeGeolocationBridge | null {
    if (this.geolocationOverride !== undefined) return this.geolocationOverride;
    const nativeBridge = discoverNativeGeolocationBridge();
    if (nativeBridge) return nativeBridge;
    if (typeof navigator !== "undefined" && "geolocation" in navigator) {
      return navigator.geolocation;
    }
    return null;
  }

  private getHealthConnectBridge(): HealthConnectBridge | null {
    if (this.healthConnectOverride !== undefined) return this.healthConnectOverride;
    return discoverHealthConnectBridge();
  }

  isAvailable(): boolean {
    return (
      this.getGeolocationApi() !== null ||
      this.meta.healthConnectAvailable ||
      this.meta.motionAvailable ||
      true // Manual & simulated phone tracking always remain available standalone
    );
  }

  getLocation(): LocationSnapshot {
    return { ...this.location };
  }

  getVitals(): VitalsSnapshot {
    return { ...this.vitals };
  }

  getMeta(): PhoneMeta {
    return { ...this.meta };
  }

  subscribe(listener: (update: PhoneProviderUpdate) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async start(): Promise<void> {
    if (this.running) return;
    this.running = true;

    this.startGeolocationWatch();
    this.startMotionSensors();
    await this.initHealthConnect();

    this.emitUpdate();
  }

  async stop(): Promise<void> {
    this.running = false;

    const geo = this.getGeolocationApi();
    if (geo && this.watchId !== null) {
      try {
        await geo.clearWatch(this.watchId as never);
      } catch {
        // Ignore clearWatch errors
      }
      this.watchId = null;
    }

    if (this.motionListener && typeof window !== "undefined") {
      window.removeEventListener("devicemotion", this.motionListener);
      this.motionListener = null;
    }

    if (this.simTimer) {
      clearInterval(this.simTimer);
      this.simTimer = null;
    }
    this.meta.simulatedVitalsActive = false;

    if (this.hcTimer) {
      clearInterval(this.hcTimer);
      this.hcTimer = null;
    }
    if (this.hcUnsubscribe) {
      this.hcUnsubscribe();
      this.hcUnsubscribe = null;
    }
  }

  async recalibrateLocation(): Promise<LocationSnapshot> {
    const geo = this.getGeolocationApi();
    if (!geo) {
      this.meta.gpsAvailable = false;
      this.meta.isLocating = false;
      this.meta.lastError = "Device geolocation is not available.";
      this.emitUpdate(this.meta.lastError);
      return this.getLocation();
    }

    this.meta.gpsAvailable = true;
    this.meta.isLocating = true;
    this.emitUpdate();

    return new Promise((resolve) => {
      const onSuccess = (pos: GeolocationPosition) => {
        this.handleGeoPosition(pos);
        resolve(this.getLocation());
      };
      const onError = (err: GeolocationPositionError) => {
        this.handleGeoError(err);
        resolve(this.getLocation());
      };

      const opts: PositionOptions = {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 2000,
      };

      if ("getCurrentPosition" in geo) {
        const result = geo.getCurrentPosition(onSuccess, onError, opts);
        if (result && typeof (result as Promise<GeolocationPosition>).then === "function") {
          (result as Promise<GeolocationPosition>).then(onSuccess).catch((err) => {
            this.handleGeoError({
              code: 2,
              message: err instanceof Error ? err.message : "Failed to read native GPS",
              PERMISSION_DENIED: 1,
              POSITION_UNAVAILABLE: 2,
              TIMEOUT: 3,
            } as GeolocationPositionError);
            resolve(this.getLocation());
          });
        }
      }
    });
  }

  async requestMotionPermission(): Promise<boolean> {
    if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
      return false;
    }
    const devMotion = DeviceMotionEvent as unknown as {
      requestPermission?: () => Promise<"granted" | "denied">;
    };
    if (typeof devMotion.requestPermission === "function") {
      try {
        const res = await devMotion.requestPermission();
        if (res === "granted") {
          this.startMotionSensors();
          return true;
        }
        return false;
      } catch {
        return false;
      }
    }
    this.startMotionSensors();
    return this.meta.motionAvailable;
  }

  async syncHealthConnect(): Promise<{
    ok: boolean;
    available: boolean;
    message: string;
    vitals?: Partial<VitalsSnapshot>;
  }> {
    const bridge = this.getHealthConnectBridge();
    if (!bridge) {
      this.meta.healthConnectAvailable = false;
      this.meta.healthConnectConnected = false;
      this.emitUpdate();
      return {
        ok: false,
        available: false,
        message: "Health Connect bridge is available when packaged with the Android native plugin.",
      };
    }

    try {
      const available = await bridge.isAvailable();
      this.meta.healthConnectAvailable = available;
      if (!available) {
        this.meta.healthConnectConnected = false;
        this.emitUpdate();
        return {
          ok: false,
          available: false,
          message: "Health Connect is not available or not installed on this device.",
        };
      }

      if (bridge.requestPermissions) {
        const granted = await bridge.requestPermissions();
        if (!granted) {
          this.meta.healthConnectConnected = false;
          this.emitUpdate();
          return {
            ok: false,
            available: true,
            message: "Health Connect permissions were not granted.",
          };
        }
      }

      const data = await bridge.readLatestVitals();
      this.meta.healthConnectConnected = true;
      if (data) {
        this.applyHealthConnectVitals(data);
      }
      return {
        ok: true,
        available: true,
        message: "Synced latest vitals from Health Connect.",
        vitals: data ?? undefined,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Health Connect sync error";
      this.meta.lastError = msg;
      this.emitUpdate(msg);
      return { ok: false, available: true, message: msg };
    }
  }

  setManualVitals(input: ManualVitalsInput): VitalsSnapshot {
    if (this.meta.simulatedVitalsActive) {
      this.setSimulatedVitalsEnabled(false);
    }

    const nowIso = new Date().toISOString();
    const hr = clampOptional(input.heartRateBpm, 25, 250);
    const spo2 = clampOptional(input.spo2Pct, 50, 100);
    const temp = clampOptional(input.temperatureC, 30, 45);
    const rr = clampOptional(input.respiratoryRate, 4, 60);
    const steps =
      input.steps !== undefined && input.steps !== null && !Number.isNaN(input.steps)
        ? Math.max(0, Math.round(input.steps))
        : this.vitals.steps;

    this.vitals = {
      ...this.vitals,
      heartRateBpm: input.heartRateBpm !== undefined ? hr : this.vitals.heartRateBpm,
      spo2Pct: input.spo2Pct !== undefined ? spo2 : this.vitals.spo2Pct,
      temperatureC:
        input.temperatureC !== undefined && temp !== null
          ? Math.round(temp * 10) / 10
          : input.temperatureC === null
            ? null
            : this.vitals.temperatureC,
      respiratoryRate: input.respiratoryRate !== undefined ? rr : this.vitals.respiratoryRate,
      steps,
      activity: input.activity ?? this.vitals.activity,
      source: "manual",
      updatedAt: nowIso,
    };

    this.emitUpdate();
    return this.getVitals();
  }

  setSimulatedVitalsEnabled(enabled: boolean): void {
    if (enabled === this.meta.simulatedVitalsActive) return;

    if (!enabled) {
      if (this.simTimer) {
        clearInterval(this.simTimer);
        this.simTimer = null;
      }
      this.meta.simulatedVitalsActive = false;
      this.emitUpdate();
      return;
    }

    this.meta.simulatedVitalsActive = true;
    this.generateSimulatedVitalsStep();
    this.simTimer = setInterval(() => {
      if (!this.running || !this.meta.simulatedVitalsActive) return;
      this.generateSimulatedVitalsStep();
    }, this.simulationIntervalMs);
    this.emitUpdate();
  }

  async pushLocationToBackend(loc?: LocationSnapshot): Promise<void> {
    if (!this.syncPatientLocation) return;
    const target = loc ?? this.location;
    if (target.latitude === null || target.longitude === null) return;
    try {
      await this.fetchImpl(`${this.apiBaseUrl}/api/ambulance/patient-location`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_lat: target.latitude,
          patient_lng: target.longitude,
          address: target.address || "Live Phone GPS",
        }),
      });
    } catch {
      // Standalone phone mode must succeed cleanly even when backend is offline
    }
  }

  private restoreCachedLocation(): void {
    if (!this.storage) return;
    try {
      const raw = this.storage.getItem(STORAGE_KEY_LOCATION);
      if (!raw) return;
      const parsed = JSON.parse(raw) as {
        lat?: number;
        lng?: number;
        accuracy?: number;
        address?: string;
      };
      if (typeof parsed.lat === "number" && typeof parsed.lng === "number") {
        this.location = {
          ...this.location,
          latitude: parsed.lat,
          longitude: parsed.lng,
          accuracyMeters: parsed.accuracy ?? 15,
          hasFix: true,
          address: parsed.address || "Last Recorded Phone GPS",
        };
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private startGeolocationWatch(): void {
    const geo = this.getGeolocationApi();
    if (!geo) {
      this.meta.gpsAvailable = false;
      this.meta.isLocating = false;
      this.location = {
        ...this.location,
        address: "Phone GPS unavailable on this browser/device",
      };
      return;
    }

    this.meta.gpsAvailable = true;
    this.meta.isLocating = true;

    const opts: PositionOptions = {
      enableHighAccuracy: true,
      maximumAge: 2000,
      timeout: 15000,
    };

    try {
      const watchResult = geo.watchPosition(
        (pos) => this.handleGeoPosition(pos),
        (err) => this.handleGeoError(err),
        opts,
      );
      if (typeof watchResult === "string" || typeof watchResult === "number") {
        this.watchId = watchResult;
      } else if (watchResult && typeof watchResult.then === "function") {
        watchResult
          .then((id) => {
            this.watchId = id;
          })
          .catch(() => {});
      }
    } catch {
      this.meta.isLocating = false;
    }
  }

  private handleGeoPosition(pos: GeolocationPosition): void {
    const lat = pos.coords.latitude;
    const lng = pos.coords.longitude;
    const acc = Math.round(pos.coords.accuracy || 12);
    const speed = pos.coords.speed ?? null;
    const heading = pos.coords.heading ?? null;
    const nowIso = new Date().toISOString();

    this.meta.gpsAvailable = true;
    this.meta.gpsPermissionDenied = false;
    this.meta.isLocating = false;
    this.meta.lastError = null;

    const existingAddr =
      this.location.address &&
      !this.location.address.startsWith("Acquiring") &&
      !this.location.address.startsWith("GPS Permission") &&
      !this.location.address.startsWith("Phone GPS unavailable")
        ? this.location.address
        : `Live Phone GPS (±${acc}m)`;

    this.location = {
      latitude: lat,
      longitude: lng,
      accuracyMeters: acc,
      speedMps: speed,
      headingDeg: heading,
      satellites: 0,
      hasFix: true,
      address: existingAddr,
      updatedAt: nowIso,
    };

    if (speed !== null && speed >= 5.0) {
      this.vitals = {
        ...this.vitals,
        activity: "in_transit",
        updatedAt: nowIso,
      };
    } else if (this.vitals.activity === "unknown") {
      this.vitals = {
        ...this.vitals,
        activity: "stationary",
      };
    }

    if (this.storage) {
      try {
        this.storage.setItem(
          STORAGE_KEY_LOCATION,
          JSON.stringify({
            lat,
            lng,
            accuracy: acc,
            address: `Live Phone GPS (±${acc}m)`,
          }),
        );
      } catch {
        // Ignore quota errors
      }
    }

    void this.pushLocationToBackend(this.location);
    this.maybeReverseGeocode(lat, lng);
    this.emitUpdate();
  }

  private handleGeoError(err: GeolocationPositionError): void {
    this.meta.isLocating = false;
    this.meta.gpsPermissionDenied = err.code === 1;
    this.meta.lastError = err.message || "Phone geolocation error";
    if (!this.location.hasFix) {
      this.location = {
        ...this.location,
        address:
          err.code === 1
            ? "Location permission denied — grant permission or enter manually"
            : "Waiting for Phone GPS signal",
      };
    }
    this.emitUpdate(this.meta.lastError);
  }

  private maybeReverseGeocode(lat: number, lng: number): void {
    if (!this.enableReverseGeocode) return;
    const key = `${lat.toFixed(3)},${lng.toFixed(3)}`;
    if (key === this.lastReverseGeocodeKey) return;
    this.lastReverseGeocodeKey = key;

    this.fetchImpl(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { display_name?: string } | null) => {
        if (data?.display_name && this.running) {
          const shortAddress = data.display_name.split(",").slice(0, 3).join(",").trim();
          this.location = { ...this.location, address: shortAddress };
          this.emitUpdate();
        }
      })
      .catch(() => {
        // Reverse geocode is best-effort only
      });
  }

  private startMotionSensors(): void {
    if (typeof window === "undefined" || typeof DeviceMotionEvent === "undefined") {
      this.meta.motionAvailable = false;
      return;
    }

    if (this.motionListener) return;
    this.meta.motionAvailable = true;

    this.motionListener = (event: DeviceMotionEvent) => {
      if (!this.running) return;
      const acc = event.acceleration ?? event.accelerationIncludingGravity;
      if (!acc) return;

      const x = acc.x ?? 0;
      const y = acc.y ?? 0;
      const z = acc.z ?? 0;
      const rawMag = Math.sqrt(x * x + y * y + z * z);
      const dynamicMag = event.acceleration ? rawMag : Math.abs(rawMag - 9.81);
      const roundedMag = Math.round(dynamicMag * 100) / 100;
      const now = Date.now();

      let nextActivity: ActivityState = this.vitals.activity;
      let steps = this.vitals.steps ?? 0;

      if (this.location.speedMps !== null && this.location.speedMps >= 5.0) {
        nextActivity = "in_transit";
      } else if (dynamicMag > 4.2) {
        nextActivity = "running";
        if (now - this.lastStepTimestamp >= 260) {
          steps += 1;
          this.lastStepTimestamp = now;
          this.lastMotionStepTimestamp = now;
        }
      } else if (dynamicMag > 1.35) {
        nextActivity = "walking";
        if (now - this.lastStepTimestamp >= 350) {
          steps += 1;
          this.lastStepTimestamp = now;
          this.lastMotionStepTimestamp = now;
        }
      } else if (now - this.lastMotionStepTimestamp > 4000) {
        nextActivity = "stationary";
      }

      const changed =
        nextActivity !== this.vitals.activity ||
        steps !== this.vitals.steps ||
        Math.abs((this.vitals.motionMagnitude ?? 0) - roundedMag) >= 0.4;

      if (changed) {
        this.vitals = {
          ...this.vitals,
          steps,
          activity: nextActivity,
          motionMagnitude: roundedMag,
          source:
            this.vitals.source === "manual" ||
            this.vitals.source === "simulated" ||
            this.vitals.source === "health_connect"
              ? this.vitals.source
              : "sensor",
          updatedAt: new Date(now).toISOString(),
        };
        this.emitUpdate();
      }
    };

    window.addEventListener("devicemotion", this.motionListener);
  }

  private async initHealthConnect(): Promise<void> {
    const bridge = this.getHealthConnectBridge();
    if (!bridge) {
      this.meta.healthConnectAvailable = false;
      this.meta.healthConnectConnected = false;
      return;
    }

    try {
      const available = await bridge.isAvailable();
      this.meta.healthConnectAvailable = available;
      if (!available) return;

      const initial = await bridge.readLatestVitals();
      if (initial) {
        this.meta.healthConnectConnected = true;
        this.applyHealthConnectVitals(initial);
      }

      if (bridge.subscribeVitals) {
        this.hcUnsubscribe = bridge.subscribeVitals((v) => {
          if (!this.running) return;
          this.meta.healthConnectConnected = true;
          this.applyHealthConnectVitals(v);
        });
      } else if (this.healthConnectPollMs > 0) {
        this.hcTimer = setInterval(async () => {
          if (!this.running) return;
          try {
            const latest = await bridge.readLatestVitals();
            if (latest) {
              this.meta.healthConnectConnected = true;
              this.applyHealthConnectVitals(latest);
            }
          } catch {
            // Keep running gracefully
          }
        }, this.healthConnectPollMs);
      }
    } catch {
      this.meta.healthConnectAvailable = false;
    }
  }

  private applyHealthConnectVitals(data: Partial<VitalsSnapshot>): void {
    this.vitals = {
      ...this.vitals,
      ...data,
      source: "health_connect",
      updatedAt: data.updatedAt ?? new Date().toISOString(),
    };
    this.emitUpdate();
  }

  private generateSimulatedVitalsStep(): void {
    this.simTick += 1;
    const activity: ActivityState =
      this.vitals.activity === "unknown" ? "stationary" : this.vitals.activity;

    const baseHr =
      activity === "running"
        ? 132
        : activity === "walking"
          ? 96
          : activity === "in_transit"
            ? 78
            : 72;
    const wave = Math.round(Math.sin(this.simTick * 0.7) * 4);
    const heartRateBpm = baseHr + wave;
    const spo2Pct = 97 + (this.simTick % 3); // 97-99%
    const temperatureC = Number((36.6 + (this.simTick % 4) * 0.1).toFixed(1));
    const respiratoryRate = activity === "running" ? 24 : activity === "walking" ? 18 : 15;
    const stepsIncrement = activity === "running" ? 4 : activity === "walking" ? 2 : 0;

    this.vitals = {
      ...this.vitals,
      heartRateBpm,
      spo2Pct,
      temperatureC,
      respiratoryRate,
      steps: (this.vitals.steps ?? 0) + stepsIncrement,
      activity,
      source: "simulated",
      updatedAt: new Date().toISOString(),
    };
    this.emitUpdate();
  }

  private emitUpdate(error: string | null = null): void {
    const update: PhoneProviderUpdate = {
      kind: "phone",
      location: { ...this.location },
      vitals: { ...this.vitals },
      phone: { ...this.meta },
      error,
    };
    for (const listener of this.listeners) {
      listener(update);
    }
  }
}
