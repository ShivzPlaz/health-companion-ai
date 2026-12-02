import { API_BASE_URL } from "../api";
import { buildWebSocketUrl } from "./geo";
import type {
  HardwareGpsPacket,
  HardwareMeta,
  HardwareProviderUpdate,
  LocationSnapshot,
  TrackingProvider,
  TrackingTransport,
  VitalsSnapshot,
} from "./types";

const BLE_HEART_RATE_SERVICE = 0x180d;
const BLE_HEART_RATE_CHAR = 0x2a37;
const BLE_PULSE_OX_SERVICE = 0x1822;
const BLE_PULSE_OX_CHAR = 0x2a5f;
const BLE_THERMOMETER_SERVICE = 0x1809;
const BLE_THERMOMETER_CHAR = 0x2a1c;
const BLE_UART_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e";
const BLE_UART_RX_CHAR = "6e400003-b5a3-f393-e0a9-e50e24dcca9e";

export interface BleCharacteristicLike {
  value?: DataView | null;
  startNotifications(): Promise<BleCharacteristicLike>;
  addEventListener(type: string, listener: (event: Event) => void): void;
}

export interface BleServiceLike {
  getCharacteristic(characteristic: string | number): Promise<BleCharacteristicLike>;
}

export interface BleGattServerLike {
  connected: boolean;
  connect(): Promise<BleGattServerLike>;
  disconnect(): void;
  getPrimaryService(service: string | number): Promise<BleServiceLike>;
}

export interface BleDeviceLike {
  id?: string;
  name?: string;
  gatt?: BleGattServerLike;
  addEventListener(type: string, listener: () => void): void;
}

export interface BluetoothNavigatorLike {
  requestDevice(options: {
    filters?: Array<{ services?: Array<string | number>; namePrefix?: string }>;
    acceptAllDevices?: boolean;
    optionalServices?: Array<string | number>;
  }): Promise<BleDeviceLike>;
}

export interface WebSocketLike {
  readyState: number;
  onopen: ((ev: Event) => void) | null;
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  onclose: ((ev: CloseEvent) => void) | null;
  send(data: string): void;
  close(): void;
}

export interface EventSourceLike {
  onmessage: ((ev: MessageEvent) => void) | null;
  onerror: ((ev: Event) => void) | null;
  close(): void;
}

export interface HardwareProviderOptions {
  apiBaseUrl?: string;
  pollIntervalMs?: number;
  wsReconnectDelayMs?: number;
  enableSseFallback?: boolean;
  maxBleReconnectAttempts?: number;
  fetchImpl?: typeof fetch;
  webSocketFactory?: (url: string) => WebSocketLike;
  eventSourceFactory?: (url: string) => EventSourceLike;
  bluetooth?: BluetoothNavigatorLike | null;
}

export interface AmbulanceDispatchPayload {
  patient_lat?: number;
  patient_lng?: number;
  address?: string;
}

export class HardwareTrackingProvider implements TrackingProvider<HardwareProviderUpdate> {
  readonly kind = "hardware" as const;

  private readonly apiBaseUrl: string;
  private readonly pollIntervalMs: number;
  private readonly wsReconnectDelayMs: number;
  private readonly enableSseFallback: boolean;
  private readonly maxBleReconnectAttempts: number;
  private readonly fetchImpl: typeof fetch;
  private readonly webSocketFactory: (url: string) => WebSocketLike;
  private readonly eventSourceFactory?: (url: string) => EventSourceLike;
  private readonly bluetooth: BluetoothNavigatorLike | null;

  private listeners = new Set<(update: HardwareProviderUpdate) => void>();
  private running = false;
  private ws: WebSocketLike | null = null;
  private sse: EventSourceLike | null = null;
  private wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private bleReconnectTimer: ReturnType<typeof setTimeout> | null = null;

  private bleDevice: BleDeviceLike | null = null;
  private bleManualDisconnect = false;
  private bleReconnectAttempts = 0;
  private wsReconnectAttempt = 0;
  private wasHardwareConnected = false;

  private meta: HardwareMeta = {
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
  };

  private latestVitals: Partial<VitalsSnapshot> = {};
  private latestLocation: Partial<LocationSnapshot> = {};
  private latestSos: HardwareProviderUpdate["sos"] = {};

  constructor(options: HardwareProviderOptions = {}) {
    this.apiBaseUrl = options.apiBaseUrl ?? API_BASE_URL;
    this.pollIntervalMs = options.pollIntervalMs ?? 2000;
    this.wsReconnectDelayMs = options.wsReconnectDelayMs ?? 3000;
    this.enableSseFallback = options.enableSseFallback ?? true;
    this.maxBleReconnectAttempts = options.maxBleReconnectAttempts ?? 2;
    this.fetchImpl = options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
    this.webSocketFactory =
      options.webSocketFactory ?? ((url) => new WebSocket(url) as unknown as WebSocketLike);
    this.eventSourceFactory =
      options.eventSourceFactory ??
      (typeof EventSource !== "undefined"
        ? (url) => new EventSource(url) as unknown as EventSourceLike
        : undefined);
    this.bluetooth =
      options.bluetooth !== undefined
        ? options.bluetooth
        : typeof navigator !== "undefined" && "bluetooth" in navigator
          ? ((navigator as unknown as { bluetooth?: BluetoothNavigatorLike }).bluetooth ?? null)
          : null;
  }

  isAvailable(): boolean {
    return this.meta.connected || this.meta.bleConnected;
  }

  isBleSupported(): boolean {
    return this.bluetooth !== null;
  }

  getMeta(): HardwareMeta {
    return { ...this.meta };
  }

  subscribe(listener: (update: HardwareProviderUpdate) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async start(): Promise<void> {
    if (this.running) return;

    this.running = true;
    this.wsReconnectAttempt = 0;

    this.connectWebSocket();
    await this.pollOnce();

    if (this.pollIntervalMs > 0) {
      this.pollTimer = setInterval(() => {
        if (!this.meta.wsConnected && !this.meta.sseConnected) {
          void this.pollOnce();
        }
      }, this.pollIntervalMs);
    }
  }

  stop(): void {
    this.running = false;
    if (this.wsReconnectTimer) {
      clearTimeout(this.wsReconnectTimer);
      this.wsReconnectTimer = null;
    }
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.bleReconnectTimer) {
      clearTimeout(this.bleReconnectTimer);
      this.bleReconnectTimer = null;
    }
    if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.onmessage = null;
      this.ws.onopen = null;
      try {
        this.ws.close();
      } catch {
        // Ignore close errors
      }
      this.ws = null;
    }
    this.closeSse();
    this.meta.wsConnected = false;
    this.meta.sseConnected = false;
  }

  async connectBle(): Promise<{ connected: boolean; deviceName: string | null; error?: string }> {
    if (!this.bluetooth) {
      return {
        connected: false,
        deviceName: null,
        error: "Web Bluetooth (BLE) is not supported in this browser/device.",
      };
    }

    try {
      this.bleManualDisconnect = false;
      this.bleReconnectAttempts = 0;

      const device = await this.bluetooth.requestDevice({
        filters: [
          { services: [BLE_HEART_RATE_SERVICE] },
          { services: [BLE_PULSE_OX_SERVICE] },
          { services: [BLE_THERMOMETER_SERVICE] },
          { services: [BLE_UART_SERVICE] },
          { namePrefix: "NexCure" },
          { namePrefix: "HC-" },
          { namePrefix: "ESP" },
        ],
        optionalServices: [
          BLE_HEART_RATE_SERVICE,
          BLE_PULSE_OX_SERVICE,
          BLE_THERMOMETER_SERVICE,
          BLE_UART_SERVICE,
          0x180f,
        ],
      });

      this.bleDevice = device;
      device.addEventListener("gattserverdisconnected", () => {
        this.handleBleDisconnected();
      });

      await this.attachBleGattServices(device);
      return { connected: true, deviceName: device.name || "BLE Sensor" };
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Failed to pair BLE device";
      this.meta.lastError = msg;
      this.emitUpdate(false, false, "ble", msg);
      return { connected: false, deviceName: null, error: msg };
    }
  }

  disconnectBle(): void {
    this.bleManualDisconnect = true;
    if (this.bleReconnectTimer) {
      clearTimeout(this.bleReconnectTimer);
      this.bleReconnectTimer = null;
    }
    try {
      this.bleDevice?.gatt?.disconnect();
    } catch {
      // Ignore disconnect errors
    }
    this.bleDevice = null;
    this.meta.bleConnected = false;
    this.meta.bleDeviceName = null;
    const stillConnected = this.meta.connected;
    if (!stillConnected) {
      this.wasHardwareConnected = false;
    }
    this.emitUpdate(stillConnected, false, "ble");
  }

  async requestAmbulance(payload?: AmbulanceDispatchPayload): Promise<{
    ok: boolean;
    hardwareNotified: boolean;
    message: string;
  }> {
    let wsSent = false;
    if (this.ws && this.ws.readyState === 1 && !payload) {
      try {
        this.ws.send("request_ambulance");
        wsSent = true;
      } catch {
        // Fallback to REST
      }
    }

    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/ambulance/request`, {
        method: "POST",
        headers: payload ? { "Content-Type": "application/json" } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      if (!res.ok) {
        return {
          ok: wsSent,
          hardwareNotified: wsSent,
          message: `Backend returned HTTP ${res.status}`,
        };
      }
      const data = (await res.json()) as { hardware_notified?: boolean; message?: string };
      return {
        ok: true,
        hardwareNotified: Boolean(data.hardware_notified || wsSent),
        message:
          data.message ??
          "Alert sent to Arduino! Press the physical push button on Pin D2 to confirm.",
      };
    } catch {
      return {
        ok: wsSent,
        hardwareNotified: wsSent,
        message: wsSent ? "Dispatched via WebSocket to hardware." : "Hardware backend unreachable.",
      };
    }
  }

  async resetSos(): Promise<{ ok: boolean }> {
    if (this.ws && this.ws.readyState === 1) {
      try {
        this.ws.send("reset");
      } catch {
        // Fallback to REST
      }
    }

    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/gps/reset`, {
        method: "POST",
      });
      return { ok: res.ok };
    } catch {
      return { ok: false };
    }
  }

  async fetchStatus(): Promise<Record<string, unknown> | null> {
    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/gps/status`);
      if (res.ok) {
        return (await res.json()) as Record<string, unknown>;
      }
    } catch {
      // Ignore offline status probe
    }
    return null;
  }

  async pollOnce(): Promise<void> {
    try {
      const res = await this.fetchImpl(`${this.apiBaseUrl}/api/gps`);
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const packet = (await res.json()) as HardwareGpsPacket;
      this.handleBackendPacket(packet, "rest_polling");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Hardware backend unreachable";
      const wasActive = this.wasHardwareConnected;
      this.meta.connected = false;
      this.meta.isFresh = false;
      this.meta.lastError = message;
      this.emitUpdate(
        this.meta.bleConnected,
        wasActive && !this.meta.bleConnected,
        "rest_polling",
        message,
      );
    }
  }

  private connectWebSocket(): void {
    if (!this.running) return;
    const wsUrl = buildWebSocketUrl(this.apiBaseUrl, "/ws/gps");

    try {
      const ws = this.webSocketFactory(wsUrl);
      this.ws = ws;

      ws.onopen = () => {
        if (!this.running) return;
        this.wsReconnectAttempt = 0;
        this.meta.wsConnected = true;
        this.meta.lastError = null;
        this.closeSse();
      };

      ws.onmessage = (event) => {
        if (!this.running) return;
        try {
          const parsed = JSON.parse(String(event.data)) as {
            type?: string;
            data?: HardwareGpsPacket;
          };
          if (parsed.type === "gps_update" && parsed.data) {
            this.handleBackendPacket(parsed.data, "websocket");
          }
        } catch {
          // Ignore malformed frame
        }
      };

      ws.onerror = () => {
        this.meta.wsConnected = false;
      };

      ws.onclose = () => {
        this.meta.wsConnected = false;
        if (!this.running) return;

        if (this.enableSseFallback && !this.sse) {
          this.connectSse();
        }

        if (!this.meta.sseConnected) {
          this.meta.connected = false;
          this.meta.isFresh = false;
        }

        const shouldEmitReconnect = this.wasHardwareConnected && !this.meta.bleConnected;
        this.wsReconnectAttempt += 1;
        if (shouldEmitReconnect) {
          this.emitUpdate(
            this.meta.bleConnected,
            true,
            "websocket",
            "Hardware WebSocket disconnected. Reconnecting...",
            this.wsReconnectAttempt,
          );
        }

        this.wsReconnectTimer = setTimeout(() => {
          this.connectWebSocket();
        }, this.wsReconnectDelayMs);
      };
    } catch {
      this.meta.wsConnected = false;
      if (this.running) {
        this.wsReconnectTimer = setTimeout(() => {
          this.connectWebSocket();
        }, this.wsReconnectDelayMs);
      }
    }
  }

  private connectSse(): void {
    if (!this.running || !this.eventSourceFactory) return;
    try {
      const es = this.eventSourceFactory(`${this.apiBaseUrl}/api/stream`);
      this.sse = es;
      this.meta.sseConnected = true;

      es.onmessage = (event) => {
        if (!this.running) return;
        try {
          const packet = JSON.parse(String(event.data)) as HardwareGpsPacket;
          this.handleBackendPacket(packet, "sse");
        } catch {
          // Ignore malformed SSE event
        }
      };

      es.onerror = () => {
        this.closeSse();
      };
    } catch {
      this.closeSse();
    }
  }

  private closeSse(): void {
    if (this.sse) {
      try {
        this.sse.close();
      } catch {
        // Ignore SSE close errors
      }
      this.sse = null;
    }
    this.meta.sseConnected = false;
  }

  private async attachBleGattServices(device: BleDeviceLike): Promise<void> {
    if (!device.gatt) {
      throw new Error("Selected BLE device has no GATT server.");
    }
    const server = device.gatt.connected ? device.gatt : await device.gatt.connect();

    let subscribedAny = false;

    // 1. Standard Heart Rate Service (0x180D / 0x2A37)
    try {
      const hrService = await server.getPrimaryService(BLE_HEART_RATE_SERVICE);
      const hrChar = await hrService.getCharacteristic(BLE_HEART_RATE_CHAR);
      hrChar.addEventListener("characteristicvaluechanged", (ev) => {
        const target = ev.target as unknown as BleCharacteristicLike | null;
        const value = target?.value;
        if (!value || value.byteLength < 2) return;
        const flags = value.getUint8(0);
        const isUint16 = (flags & 0x01) === 1;
        const bpm =
          isUint16 && value.byteLength >= 3 ? value.getUint16(1, true) : value.getUint8(1);
        this.latestVitals = {
          ...this.latestVitals,
          heartRateBpm: bpm,
          source: "ble",
          updatedAt: new Date().toISOString(),
        };
        this.emitUpdate(true, false, "ble");
      });
      await hrChar.startNotifications();
      subscribedAny = true;
    } catch {
      // Service optional
    }

    // 2. Pulse Oximeter Service (0x1822 / 0x2A5F)
    try {
      const oxService = await server.getPrimaryService(BLE_PULSE_OX_SERVICE);
      const oxChar = await oxService.getCharacteristic(BLE_PULSE_OX_CHAR);
      oxChar.addEventListener("characteristicvaluechanged", (ev) => {
        const target = ev.target as unknown as BleCharacteristicLike | null;
        const value = target?.value;
        if (!value || value.byteLength < 3) return;
        const spo2Raw = value.getUint16(1, true);
        const spo2 = spo2Raw <= 100 ? spo2Raw : Math.round((spo2Raw / 10) * 10) / 10;
        if (spo2 >= 50 && spo2 <= 100) {
          this.latestVitals = {
            ...this.latestVitals,
            spo2Pct: spo2,
            source: "ble",
            updatedAt: new Date().toISOString(),
          };
          this.emitUpdate(true, false, "ble");
        }
      });
      await oxChar.startNotifications();
      subscribedAny = true;
    } catch {
      // Service optional
    }

    // 3. Health Thermometer Service (0x1809 / 0x2A1C)
    try {
      const tempService = await server.getPrimaryService(BLE_THERMOMETER_SERVICE);
      const tempChar = await tempService.getCharacteristic(BLE_THERMOMETER_CHAR);
      tempChar.addEventListener("characteristicvaluechanged", (ev) => {
        const target = ev.target as unknown as BleCharacteristicLike | null;
        const value = target?.value;
        if (!value || value.byteLength < 5) return;
        const raw = value.getUint32(1, true);
        const mantissa = raw & 0x00ffffff;
        const signedMantissa = mantissa & 0x800000 ? mantissa - 0x1000000 : mantissa;
        const exponent = ((raw >> 24) << 24) >> 24;
        const tempC = Number((signedMantissa * Math.pow(10, exponent)).toFixed(1));
        if (tempC >= 30 && tempC <= 45) {
          this.latestVitals = {
            ...this.latestVitals,
            temperatureC: tempC,
            source: "ble",
            updatedAt: new Date().toISOString(),
          };
          this.emitUpdate(true, false, "ble");
        }
      });
      await tempChar.startNotifications();
      subscribedAny = true;
    } catch {
      // Service optional
    }

    // 4. Nordic UART Service (JSON telemetry packets from custom Arduino/ESP32 BLE)
    try {
      const uartService = await server.getPrimaryService(BLE_UART_SERVICE);
      const uartRx = await uartService.getCharacteristic(BLE_UART_RX_CHAR);
      uartRx.addEventListener("characteristicvaluechanged", (ev) => {
        const target = ev.target as unknown as BleCharacteristicLike | null;
        const value = target?.value;
        if (!value) return;
        try {
          const text = new TextDecoder().decode(
            new Uint8Array(value.buffer, value.byteOffset, value.byteLength),
          );
          const json = JSON.parse(text.trim()) as Partial<HardwareGpsPacket>;
          this.handleBackendPacket(
            {
              latitude: json.latitude ?? null,
              longitude: json.longitude ?? null,
              satellites: json.satellites ?? 0,
              gps_fix: Boolean(json.gps_fix),
              sos_active: Boolean(json.sos_active),
              heart_rate: json.heart_rate ?? null,
              spo2: json.spo2 ?? null,
              temperature: json.temperature ?? null,
              timestamp: json.timestamp ?? new Date().toISOString(),
              connected: true,
              is_fresh: true,
              port: `BLE:${device.name || "UART"}`,
              baud: 115200,
              simulated: false,
            },
            "ble",
          );
        } catch {
          // Ignore non-JSON chunk
        }
      });
      await uartRx.startNotifications();
      subscribedAny = true;
    } catch {
      // Service optional
    }

    if (!subscribedAny) {
      throw new Error(
        "BLE device connected, but no compatible health or UART GATT services found.",
      );
    }

    this.meta.bleConnected = true;
    this.meta.bleDeviceName = device.name || "BLE Sensor";
    this.meta.lastError = null;
    this.wasHardwareConnected = true;
    this.emitUpdate(true, false, "ble");
  }

  private handleBleDisconnected(): void {
    this.meta.bleConnected = false;
    if (this.bleManualDisconnect || !this.running || !this.bleDevice) {
      this.meta.bleDeviceName = null;
      this.emitUpdate(this.meta.connected, false, "ble");
      return;
    }

    this.bleReconnectAttempts += 1;
    if (this.bleReconnectAttempts <= this.maxBleReconnectAttempts) {
      this.emitUpdate(
        this.meta.connected,
        !this.meta.connected,
        "ble",
        `BLE sensor (${this.bleDevice.name || "device"}) disconnected. Reconnecting...`,
        this.bleReconnectAttempts,
      );
      this.bleReconnectTimer = setTimeout(async () => {
        if (!this.running || !this.bleDevice) return;
        try {
          await this.attachBleGattServices(this.bleDevice);
          this.bleReconnectAttempts = 0;
        } catch {
          this.handleBleDisconnected();
        }
      }, 1500);
    } else {
      const lostName = this.bleDevice.name || "BLE sensor";
      this.bleDevice = null;
      this.meta.bleDeviceName = null;
      this.meta.lastError = `${lostName} disconnected`;
      if (!this.meta.connected) {
        this.wasHardwareConnected = false;
      }
      this.emitUpdate(this.meta.connected, false, "ble", this.meta.lastError);
    }
  }

  private handleBackendPacket(packet: HardwareGpsPacket, transport: TrackingTransport): void {
    const serialConnected = Boolean(packet.connected);
    const hasFix = Boolean(
      serialConnected &&
      packet.gps_fix &&
      packet.is_fresh &&
      packet.latitude !== null &&
      packet.longitude !== null,
    );

    const anyHardwareConnected = serialConnected || this.meta.bleConnected;
    const isReconnecting = !anyHardwareConnected && this.wasHardwareConnected;

    this.meta = {
      ...this.meta,
      connected: serialConnected,
      port: packet.port || "Auto-detect",
      baud: packet.baud || 115200,
      isFresh: Boolean(packet.is_fresh),
      simulated: Boolean(packet.simulated),
      rawLatitude: packet.latitude,
      rawLongitude: packet.longitude,
      rawSatellites: packet.satellites ?? 0,
      lastError: anyHardwareConnected ? null : this.meta.lastError,
    };

    if (anyHardwareConnected) {
      this.wasHardwareConnected = true;
    }

    this.latestLocation = hasFix
      ? {
          latitude: packet.latitude,
          longitude: packet.longitude,
          satellites: packet.satellites ?? 0,
          hasFix: true,
          address: `Hardware GPS (${this.meta.port})`,
          updatedAt: packet.timestamp || new Date().toISOString(),
        }
      : {
          latitude: null,
          longitude: null,
          satellites: serialConnected ? (packet.satellites ?? 0) : 0,
          hasFix: false,
          address: serialConnected
            ? "Hardware connected (searching satellites)"
            : "Hardware offline",
          updatedAt: packet.timestamp,
        };

    if (
      packet.heart_rate !== undefined ||
      packet.spo2 !== undefined ||
      packet.temperature !== undefined
    ) {
      this.latestVitals = {
        ...this.latestVitals,
        heartRateBpm: packet.heart_rate ?? this.latestVitals.heartRateBpm ?? null,
        spo2Pct: packet.spo2 ?? this.latestVitals.spo2Pct ?? null,
        temperatureC: packet.temperature ?? this.latestVitals.temperatureC ?? null,
        source: transport === "ble" ? "ble" : "hardware",
        updatedAt: packet.timestamp || new Date().toISOString(),
      };
    }

    this.latestSos = {
      active: Boolean(packet.sos_active),
      ambulanceRequested: Boolean(packet.ambulance_requested),
      hardwareButtonPressed: Boolean(packet.hardware_button_pressed),
      driverAccepted: Boolean(packet.driver_accepted),
    };

    this.emitUpdate(
      anyHardwareConnected,
      isReconnecting,
      transport,
      this.meta.lastError,
      undefined,
      packet.patient_location,
    );
  }

  private emitUpdate(
    connected: boolean,
    reconnecting: boolean,
    transport: TrackingTransport,
    error: string | null = null,
    attempt?: number,
    patientLocation?: HardwareGpsPacket["patient_location"],
  ): void {
    const update: HardwareProviderUpdate = {
      kind: "hardware",
      connected,
      reconnecting,
      attempt,
      transport,
      location: { ...this.latestLocation },
      vitals: Object.keys(this.latestVitals).length > 0 ? { ...this.latestVitals } : undefined,
      hardware: { ...this.meta },
      sos: { ...this.latestSos },
      patientLocation,
      error,
    };

    for (const listener of this.listeners) {
      listener(update);
    }
  }
}
