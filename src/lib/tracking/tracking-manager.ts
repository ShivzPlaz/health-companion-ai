import { calculateDistanceMeters, generateTrackingId } from "./geo";
import {
  HardwareTrackingProvider,
  type AmbulanceDispatchPayload,
  type HardwareProviderOptions,
} from "./hardware-provider";
import { PhoneTrackingProvider, type PhoneProviderOptions } from "./phone-provider";
import type {
  HardwareProviderUpdate,
  LocationSnapshot,
  ManualVitalsInput,
  PhoneProviderUpdate,
  SosEvent,
  TrackingMode,
  TrackingSessionState,
  TrackingSourceType,
  TrackingStatusEvent,
  TrackingStatusEventType,
  TrackingTransport,
  VitalsSnapshot,
} from "./types";

export interface TrackingManagerOptions {
  defaultMode?: TrackingMode;
  reconnectGraceMs?: number;
  maxTrailPoints?: number;
  maxStatusHistory?: number;
  hardwareProvider?: HardwareTrackingProvider;
  phoneProvider?: PhoneTrackingProvider;
  hardwareOptions?: HardwareProviderOptions;
  phoneOptions?: PhoneProviderOptions;
}

function createEmptyLocation(address = "Waiting for GPS fix..."): LocationSnapshot {
  return {
    latitude: null,
    longitude: null,
    accuracyMeters: null,
    speedMps: null,
    headingDeg: null,
    satellites: 0,
    hasFix: false,
    address,
    updatedAt: null,
  };
}

function createInitialVitals(): VitalsSnapshot {
  return {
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
}

export function createInitialSessionState(
  defaultMode: TrackingMode = "auto",
): TrackingSessionState {
  const nowIso = new Date().toISOString();
  const initialSource: TrackingSourceType = defaultMode === "hardware" ? "hardware" : "phone";
  const initialEvent: TrackingStatusEventType =
    defaultMode === "hardware" ? "reconnecting" : "phone_mode_active";
  const initialMsg =
    defaultMode === "hardware"
      ? "Waiting for external hardware connection..."
      : "Standalone Phone Mode active";

  return {
    sessionId: generateTrackingId("session"),
    startedAt: nowIso,
    mode: defaultMode,
    activeSource: initialSource,
    statusEvent: initialEvent,
    statusMessage: initialMsg,
    location: createEmptyLocation(),
    patientLocation: createEmptyLocation("Acquiring device GPS..."),
    ambulanceLocation: createEmptyLocation("Standby"),
    vitals: createInitialVitals(),
    hardware: {
      connected: false,
      wsConnected: false,
      sseConnected: false,
      bleConnected: false,
      bleDeviceName: null,
      port: "Auto-detect",
      baud: 115200,
      isFresh: false,
      simulated: false,
      lastError: null,
      rawLatitude: null,
      rawLongitude: null,
      rawSatellites: 0,
    },
    phone: {
      gpsAvailable: false,
      gpsPermissionDenied: false,
      isLocating: false,
      motionAvailable: false,
      healthConnectAvailable: false,
      healthConnectConnected: false,
      simulatedVitalsActive: false,
      lastError: null,
    },
    sos: {
      active: false,
      ambulanceRequested: false,
      hardwareButtonPressed: false,
      driverAccepted: false,
      dismissed: false,
      lastTriggeredAt: null,
    },
    trail: [],
    sosEvents: [],
    statusHistory: [
      {
        type: initialEvent,
        source: initialSource,
        message: initialMsg,
        timestamp: nowIso,
      },
    ],
    lastUpdatedAt: null,
  };
}

export class TrackingManager {
  readonly hardwareProvider: HardwareTrackingProvider;
  readonly phoneProvider: PhoneTrackingProvider;

  private readonly reconnectGraceMs: number;
  private readonly maxTrailPoints: number;
  private readonly maxStatusHistory: number;

  private state: TrackingSessionState;
  private started = false;
  private unsubHardware: (() => void) | null = null;
  private unsubPhone: (() => void) | null = null;
  private reconnectGraceTimer: ReturnType<typeof setTimeout> | null = null;
  private lastHardwareSosActive = false;

  private stateListeners = new Set<() => void>();
  private statusListeners = new Set<(event: TrackingStatusEvent) => void>();

  constructor(options: TrackingManagerOptions = {}) {
    const defaultMode = options.defaultMode ?? "auto";
    this.reconnectGraceMs = options.reconnectGraceMs ?? 3500;
    this.maxTrailPoints = options.maxTrailPoints ?? 500;
    this.maxStatusHistory = options.maxStatusHistory ?? 30;

    this.hardwareProvider =
      options.hardwareProvider ?? new HardwareTrackingProvider(options.hardwareOptions);
    this.phoneProvider = options.phoneProvider ?? new PhoneTrackingProvider(options.phoneOptions);

    this.state = createInitialSessionState(defaultMode);
  }

  getSnapshot = (): TrackingSessionState => {
    return this.state;
  };

  subscribe = (listener: () => void): (() => void) => {
    this.stateListeners.add(listener);
    return () => {
      this.stateListeners.delete(listener);
    };
  };

  onStatusEvent(listener: (event: TrackingStatusEvent) => void): () => void {
    this.statusListeners.add(listener);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  async start(): Promise<void> {
    if (this.started) return;
    this.started = true;

    this.unsubHardware = this.hardwareProvider.subscribe((u) => this.handleHardwareUpdate(u));
    this.unsubPhone = this.phoneProvider.subscribe((u) => this.handlePhoneUpdate(u));

    await this.phoneProvider.start();
    if (this.state.mode !== "phone") {
      await this.hardwareProvider.start();
    }
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;

    this.clearReconnectGraceTimer();

    if (this.unsubHardware) {
      this.unsubHardware();
      this.unsubHardware = null;
    }
    if (this.unsubPhone) {
      this.unsubPhone();
      this.unsubPhone = null;
    }

    this.hardwareProvider.stop();
    await this.phoneProvider.stop();
  }

  async setMode(mode: TrackingMode): Promise<void> {
    if (this.state.mode === mode) return;

    this.clearReconnectGraceTimer();

    if (mode === "phone") {
      this.hardwareProvider.stop();
      const phoneLoc = this.phoneProvider.getLocation();
      const phoneVitals = this.phoneProvider.getVitals();

      this.state = {
        ...this.state,
        mode,
        activeSource: "phone",
        location: phoneLoc.hasFix ? phoneLoc : this.state.location,
        vitals: this.mergeVitalsPreservingSession(this.state.vitals, phoneVitals),
      };
      this.recordStatusEvent(
        "phone_mode_active",
        "phone",
        "Switched to Standalone Phone Mode (session state preserved)",
        "phone_gps",
      );
      this.notifyStateListeners();
      return;
    }

    if (mode === "hardware") {
      this.state = {
        ...this.state,
        mode,
        activeSource: "hardware",
      };
      if (this.started) {
        await this.hardwareProvider.start();
      }
      if (this.hardwareProvider.isAvailable()) {
        this.recordStatusEvent(
          "hardware_connected",
          "hardware",
          "External hardware tracking active",
        );
      } else {
        this.recordStatusEvent("reconnecting", "hardware", "Connecting to external hardware...");
      }
      this.notifyStateListeners();
      return;
    }

    // "auto" mode: prefer hardware if available, otherwise fall back smoothly to phone
    this.state = { ...this.state, mode: "auto" };
    if (this.started) {
      await this.hardwareProvider.start();
    }
    if (this.hardwareProvider.isAvailable()) {
      this.state = { ...this.state, activeSource: "hardware" };
      this.recordStatusEvent(
        "hardware_connected",
        "hardware",
        "Auto mode: external hardware connected",
      );
    } else {
      const phoneLoc = this.phoneProvider.getLocation();
      this.state = {
        ...this.state,
        activeSource: "phone",
        location: phoneLoc.hasFix ? phoneLoc : this.state.location,
      };
      this.recordStatusEvent(
        "phone_mode_active",
        "phone",
        "Auto mode: hardware unavailable — using Phone Mode",
        "phone_gps",
      );
    }
    this.notifyStateListeners();
  }

  async connectBle(): Promise<{ connected: boolean; deviceName: string | null; error?: string }> {
    if (this.state.mode === "phone") {
      await this.setMode("auto");
    }
    return this.hardwareProvider.connectBle();
  }

  disconnectBle(): void {
    this.hardwareProvider.disconnectBle();
  }

  async requestAmbulance(payload?: AmbulanceDispatchPayload): Promise<{
    ok: boolean;
    hardwareNotified: boolean;
    message: string;
  }> {
    const fallbackPayload: AmbulanceDispatchPayload | undefined =
      payload ??
      (this.state.patientLocation.latitude !== null && this.state.patientLocation.longitude !== null
        ? {
            patient_lat: this.state.patientLocation.latitude,
            patient_lng: this.state.patientLocation.longitude,
            address: this.state.patientLocation.address,
          }
        : this.state.location.latitude !== null && this.state.location.longitude !== null
          ? {
              patient_lat: this.state.location.latitude,
              patient_lng: this.state.location.longitude,
              address: this.state.location.address,
            }
          : undefined);

    this.state = {
      ...this.state,
      sos: {
        ...this.state.sos,
        ambulanceRequested: true,
        dismissed: false,
      },
      lastUpdatedAt: new Date().toISOString(),
    };
    this.notifyStateListeners();

    const result = await this.hardwareProvider.requestAmbulance(fallbackPayload);
    return result;
  }

  async triggerSos(note?: string): Promise<void> {
    const now = new Date();
    const loc = this.state.location.hasFix ? this.state.location : this.state.patientLocation;

    const newEvent: SosEvent = {
      id: generateTrackingId("sos"),
      timestamp: now.toLocaleTimeString(),
      lat: loc.latitude,
      lng: loc.longitude,
      sats: loc.satellites,
      source: this.state.activeSource,
      note: note ?? `Triggered via ${this.state.activeSource} provider`,
    };

    this.state = {
      ...this.state,
      sos: {
        ...this.state.sos,
        active: true,
        dismissed: false,
        lastTriggeredAt: now.toISOString(),
      },
      sosEvents: [newEvent, ...this.state.sosEvents].slice(0, 20),
      lastUpdatedAt: now.toISOString(),
    };
    this.notifyStateListeners();

    // Also notify backend / Arduino hardware if reachable (best effort)
    await this.hardwareProvider.requestAmbulance(
      loc.latitude !== null && loc.longitude !== null
        ? {
            patient_lat: loc.latitude,
            patient_lng: loc.longitude,
            address: loc.address || "Emergency SOS Trigger",
          }
        : undefined,
    );
  }

  acknowledgeSos(): void {
    this.state = {
      ...this.state,
      sos: {
        ...this.state.sos,
        dismissed: true,
      },
    };
    this.notifyStateListeners();
  }

  async resetSos(): Promise<void> {
    this.lastHardwareSosActive = false;
    this.state = {
      ...this.state,
      sos: {
        active: false,
        ambulanceRequested: false,
        hardwareButtonPressed: false,
        driverAccepted: false,
        dismissed: true,
        lastTriggeredAt: this.state.sos.lastTriggeredAt,
      },
      lastUpdatedAt: new Date().toISOString(),
    };
    this.notifyStateListeners();
    await this.hardwareProvider.resetSos();
  }

  clearTrail(): void {
    this.state = {
      ...this.state,
      trail: [],
    };
    this.notifyStateListeners();
  }

  setManualVitals(input: ManualVitalsInput): VitalsSnapshot {
    const updated = this.phoneProvider.setManualVitals(input);
    this.state = {
      ...this.state,
      vitals: updated,
      lastUpdatedAt: new Date().toISOString(),
    };
    this.notifyStateListeners();
    return updated;
  }

  setSimulatedVitalsEnabled(enabled: boolean): void {
    this.phoneProvider.setSimulatedVitalsEnabled(enabled);
  }

  async syncHealthConnect() {
    return this.phoneProvider.syncHealthConnect();
  }

  async recalibrateLocation(): Promise<LocationSnapshot> {
    return this.phoneProvider.recalibrateLocation();
  }

  async requestMotionPermission(): Promise<boolean> {
    return this.phoneProvider.requestMotionPermission();
  }

  private handleHardwareUpdate(update: HardwareProviderUpdate): void {
    const nowIso = new Date().toISOString();
    const nextState: TrackingSessionState = {
      ...this.state,
      hardware: update.hardware,
      lastUpdatedAt: nowIso,
    };

    // Keep ambulanceLocation updated for two-way ambulance dispatch views
    if (
      update.location?.hasFix &&
      update.location.latitude != null &&
      update.location.longitude != null
    ) {
      nextState.ambulanceLocation = {
        ...nextState.ambulanceLocation,
        ...update.location,
        hasFix: true,
      };
    } else if (update.hardware.rawLatitude != null && update.hardware.rawLongitude != null) {
      nextState.ambulanceLocation = {
        ...nextState.ambulanceLocation,
        latitude: update.hardware.rawLatitude,
        longitude: update.hardware.rawLongitude,
        satellites: update.hardware.rawSatellites,
        hasFix: Boolean(update.hardware.connected && update.location?.hasFix),
        address: update.hardware.connected
          ? `Hardware (${update.hardware.port})`
          : "Standby reference",
        updatedAt: update.location?.updatedAt ?? nowIso,
      };
    }

    // Merge hardware SOS state only when hardware is actively connected so phone SOS isn't wiped on disconnect or hot-swap
    if (update.connected && update.sos) {
      const hwSosActive = Boolean(update.sos.active);
      const justActivated = hwSosActive && !this.lastHardwareSosActive;
      const justReleased = !hwSosActive && this.lastHardwareSosActive;
      this.lastHardwareSosActive = hwSosActive;

      nextState.sos = {
        ...nextState.sos,
        active: hwSosActive ? true : justReleased ? false : nextState.sos.active,
        ambulanceRequested:
          update.sos.ambulanceRequested !== undefined
            ? Boolean(update.sos.ambulanceRequested)
            : nextState.sos.ambulanceRequested,
        hardwareButtonPressed:
          update.sos.hardwareButtonPressed !== undefined
            ? Boolean(update.sos.hardwareButtonPressed)
            : nextState.sos.hardwareButtonPressed,
        driverAccepted:
          update.sos.driverAccepted !== undefined
            ? Boolean(update.sos.driverAccepted)
            : nextState.sos.driverAccepted,
        dismissed: justActivated ? false : nextState.sos.dismissed,
        lastTriggeredAt: justActivated ? nowIso : nextState.sos.lastTriggeredAt,
      };

      if (justActivated) {
        const event: SosEvent = {
          id: generateTrackingId("sos"),
          timestamp: new Date().toLocaleTimeString(),
          lat: update.location?.latitude ?? nextState.location.latitude,
          lng: update.location?.longitude ?? nextState.location.longitude,
          sats: update.location?.satellites ?? update.hardware.rawSatellites,
          source: "hardware",
          note: "Hardware SOS button (Pin D2) / BLE trigger",
        };
        const latest = nextState.sosEvents[0];
        if (!latest || latest.timestamp !== event.timestamp || latest.source !== "hardware") {
          nextState.sosEvents = [event, ...nextState.sosEvents].slice(0, 20);
        }
      }
    } else if (!update.connected) {
      this.lastHardwareSosActive = false;
    }

    // Skip provider auto-switching if pinned to standalone phone mode
    if (nextState.mode === "phone") {
      this.state = nextState;
      this.notifyStateListeners();
      return;
    }

    if (update.connected) {
      this.clearReconnectGraceTimer();

      const wasHardware = nextState.activeSource === "hardware";
      const wasConnectedEvent = nextState.statusEvent === "hardware_connected";
      nextState.activeSource = "hardware";

      // Update location from hardware GPS if serial has fix, or fall back to phone GPS for BLE-only vitals straps
      if (
        update.location?.hasFix &&
        update.location.latitude != null &&
        update.location.longitude != null
      ) {
        const mergedLoc: LocationSnapshot = {
          ...nextState.location,
          ...update.location,
          hasFix: true,
        };
        nextState.location = mergedLoc;
        nextState.trail = this.appendTrailPoint(
          nextState.trail,
          mergedLoc.latitude!,
          mergedLoc.longitude!,
        );
      } else if (update.hardware.connected && !update.location?.hasFix) {
        // Arduino serial connected but waiting for satellite fix
        nextState.location = {
          ...nextState.location,
          latitude: null,
          longitude: null,
          satellites: update.location?.satellites ?? 0,
          hasFix: false,
          address: update.location?.address || "Searching for GPS satellites...",
          updatedAt: update.location?.updatedAt ?? nowIso,
        };
      } else if (update.hardware.bleConnected && !update.hardware.connected) {
        // BLE vitals sensor only — retain phone GPS position smoothly
        const phoneLoc = this.phoneProvider.getLocation();
        if (phoneLoc.hasFix) {
          nextState.location = phoneLoc;
        }
      }

      if (update.vitals) {
        nextState.vitals = this.mergeVitalsPreservingSession(nextState.vitals, update.vitals);
      }

      this.state = nextState;
      if (!wasHardware || !wasConnectedEvent) {
        const label = update.hardware.bleConnected
          ? `BLE hardware connected (${update.hardware.bleDeviceName || "Sensor"})`
          : `Hardware connected (${update.hardware.port})`;
        this.recordStatusEvent("hardware_connected", "hardware", label, update.transport);
      }
      this.notifyStateListeners();
      return;
    }

    // Hardware is NOT connected
    if (update.reconnecting) {
      if (nextState.mode === "hardware") {
        this.state = nextState;
        this.recordStatusEvent(
          "reconnecting",
          "hardware",
          update.error || "Reconnecting to external hardware...",
          update.transport,
          update.attempt,
        );
        this.notifyStateListeners();
        return;
      }

      // Auto mode: emit reconnecting immediately, and schedule smooth fallback to PhoneTrackingProvider
      if (nextState.activeSource === "hardware") {
        this.state = nextState;
        this.recordStatusEvent(
          "reconnecting",
          "hardware",
          update.error || "Hardware disconnected — attempting reconnect before Phone fallback...",
          update.transport,
          update.attempt,
        );
        this.schedulePhoneFallback(update.transport);
        this.notifyStateListeners();
        return;
      }
    }

    // Hardware unavailable and not reconnecting
    if (nextState.mode === "hardware") {
      this.state = nextState;
      if (nextState.statusEvent !== "reconnecting") {
        this.recordStatusEvent(
          "reconnecting",
          "hardware",
          update.error || "Waiting for external hardware...",
          update.transport,
        );
      }
      this.notifyStateListeners();
      return;
    }

    // Auto mode fallback to PhoneTrackingProvider
    this.clearReconnectGraceTimer();
    const swappedFromHardware = nextState.activeSource !== "phone";
    const phoneLoc = this.phoneProvider.getLocation();
    nextState.activeSource = "phone";
    if (phoneLoc.hasFix) {
      nextState.location = phoneLoc;
    } else if (swappedFromHardware && !nextState.location.hasFix) {
      nextState.location = phoneLoc;
    }

    this.state = nextState;
    if (swappedFromHardware || nextState.statusEvent !== "phone_mode_active") {
      this.recordStatusEvent(
        "phone_mode_active",
        "phone",
        swappedFromHardware
          ? "External hardware unavailable — switched seamlessly to Phone Mode"
          : "Standalone Phone Mode active",
        "phone_gps",
      );
    }
    this.notifyStateListeners();
  }

  private handlePhoneUpdate(update: PhoneProviderUpdate): void {
    const nowIso = new Date().toISOString();
    const nextState: TrackingSessionState = {
      ...this.state,
      phone: update.phone,
      lastUpdatedAt: nowIso,
    };

    if (update.location) {
      if (update.location.hasFix || !nextState.patientLocation.hasFix) {
        nextState.patientLocation = {
          ...nextState.patientLocation,
          ...update.location,
        };
      }
    }

    const usePhoneLocationAsPrimary =
      nextState.activeSource === "phone" ||
      (nextState.activeSource === "hardware" &&
        nextState.hardware.bleConnected &&
        !nextState.hardware.connected);

    if (usePhoneLocationAsPrimary && update.location) {
      if (update.location.hasFix || !nextState.location.hasFix) {
        const mergedLoc: LocationSnapshot = {
          ...nextState.location,
          ...update.location,
        };
        nextState.location = mergedLoc;
        if (mergedLoc.hasFix && mergedLoc.latitude != null && mergedLoc.longitude != null) {
          nextState.trail = this.appendTrailPoint(
            nextState.trail,
            mergedLoc.latitude,
            mergedLoc.longitude,
          );
        }
      }
    }

    const allowPhoneVitals =
      nextState.activeSource === "phone" || update.vitals?.source === "manual";
    if (allowPhoneVitals && update.vitals) {
      nextState.vitals = this.mergeVitalsPreservingSession(nextState.vitals, update.vitals);
    }

    this.state = nextState;
    this.notifyStateListeners();
  }

  private schedulePhoneFallback(transport?: TrackingTransport): void {
    if (this.reconnectGraceTimer) return;
    this.reconnectGraceTimer = setTimeout(() => {
      this.reconnectGraceTimer = null;
      if (!this.started || this.state.mode !== "auto") return;
      if (this.hardwareProvider.isAvailable()) return;

      const phoneLoc = this.phoneProvider.getLocation();
      const phoneVitals = this.phoneProvider.getVitals();

      this.state = {
        ...this.state,
        activeSource: "phone",
        location: phoneLoc.hasFix ? phoneLoc : this.state.location,
        vitals: this.mergeVitalsPreservingSession(this.state.vitals, phoneVitals),
      };
      this.recordStatusEvent(
        "phone_mode_active",
        "phone",
        "Hardware reconnect timed out — switched to Phone Mode without losing session",
        transport ?? "phone_gps",
      );
      this.notifyStateListeners();
    }, this.reconnectGraceMs);
  }

  private clearReconnectGraceTimer(): void {
    if (this.reconnectGraceTimer) {
      clearTimeout(this.reconnectGraceTimer);
      this.reconnectGraceTimer = null;
    }
  }

  private mergeVitalsPreservingSession(
    current: VitalsSnapshot,
    incoming: Partial<VitalsSnapshot>,
  ): VitalsSnapshot {
    return {
      heartRateBpm: incoming.heartRateBpm ?? current.heartRateBpm,
      spo2Pct: incoming.spo2Pct ?? current.spo2Pct,
      temperatureC: incoming.temperatureC ?? current.temperatureC,
      respiratoryRate: incoming.respiratoryRate ?? current.respiratoryRate,
      steps: incoming.steps ?? current.steps,
      activity:
        incoming.activity && incoming.activity !== "unknown" ? incoming.activity : current.activity,
      motionMagnitude: incoming.motionMagnitude ?? current.motionMagnitude,
      source: incoming.source ?? current.source,
      updatedAt: incoming.updatedAt ?? current.updatedAt,
    };
  }

  private appendTrailPoint(
    trail: [number, number][],
    lat: number,
    lng: number,
  ): [number, number][] {
    if (trail.length > 0) {
      const [lastLat, lastLng] = trail[trail.length - 1];
      if (calculateDistanceMeters(lastLat, lastLng, lat, lng) < 4.0) {
        return trail;
      }
    }
    const next = [...trail, [lat, lng] as [number, number]];
    if (next.length > this.maxTrailPoints) {
      return next.slice(next.length - this.maxTrailPoints);
    }
    return next;
  }

  private recordStatusEvent(
    type: TrackingStatusEventType,
    source: TrackingSourceType,
    message: string,
    transport?: TrackingTransport,
    attempt?: number,
  ): void {
    const event: TrackingStatusEvent = {
      type,
      source,
      transport,
      message,
      timestamp: new Date().toISOString(),
      attempt,
    };

    const last = this.state.statusHistory[0];
    const isDuplicateSame =
      last &&
      last.type === event.type &&
      last.source === event.source &&
      last.message === event.message;

    this.state = {
      ...this.state,
      statusEvent: type,
      statusMessage: message,
      statusHistory: isDuplicateSame
        ? this.state.statusHistory
        : [event, ...this.state.statusHistory].slice(0, this.maxStatusHistory),
    };

    if (!isDuplicateSame) {
      for (const listener of this.statusListeners) {
        listener(event);
      }
    }
  }

  private notifyStateListeners(): void {
    for (const listener of this.stateListeners) {
      listener();
    }
  }
}
