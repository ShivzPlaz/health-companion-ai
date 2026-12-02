import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  HardwareTrackingProvider,
  type BleDeviceLike,
  type BluetoothNavigatorLike,
  type WebSocketLike,
} from "./hardware-provider";
import { PhoneTrackingProvider } from "./phone-provider";
import { TrackingManager } from "./tracking-manager";
import { buildWebSocketUrl } from "./geo";
import type { HealthConnectBridge } from "./types";

class MockWebSocket implements WebSocketLike {
  readyState = 0;
  onopen: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onclose: ((ev: CloseEvent) => void) | null = null;
  sent: string[] = [];

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
  }

  triggerOpen(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }

  triggerMessage(payload: unknown): void {
    this.onmessage?.({ data: JSON.stringify(payload) } as MessageEvent);
  }

  triggerClose(): void {
    this.readyState = 3;
    this.onclose?.({} as CloseEvent);
  }
}

function makeFakePosition(lat: number, lng: number, accuracy = 8, speed: number | null = null) {
  return {
    coords: {
      latitude: lat,
      longitude: lng,
      accuracy,
      altitude: null,
      altitudeAccuracy: null,
      heading: null,
      speed,
      toJSON: () => ({}),
    },
    timestamp: Date.now(),
    toJSON: () => ({}),
  } as GeolocationPosition;
}

describe("buildWebSocketUrl", () => {
  it("derives ws and wss from API base URL regardless of window protocol", () => {
    assert.equal(
      buildWebSocketUrl("http://192.168.1.5:8000", "/ws/gps"),
      "ws://192.168.1.5:8000/ws/gps",
    );
    assert.equal(
      buildWebSocketUrl("https://api.nexcure.ai/", "ws/gps"),
      "wss://api.nexcure.ai/ws/gps",
    );
  });
});

describe("PhoneTrackingProvider", () => {
  it("tracks standalone phone GPS, Health Connect vitals, simulated vitals, and manual vitals without hardware", async () => {
    const watchHolder: { cb: PositionCallback | null } = { cb: null };
    const fakeGeo = {
      getCurrentPosition: (ok: PositionCallback) => ok(makeFakePosition(13.01, 77.5, 10)),
      watchPosition: (ok: PositionCallback) => {
        watchHolder.cb = ok;
        ok(makeFakePosition(13.01, 77.5, 10));
        return 42;
      },
      clearWatch: () => {},
    } as unknown as Geolocation;

    const fakeHc: HealthConnectBridge = {
      isAvailable: () => true,
      requestPermissions: async () => true,
      readLatestVitals: async () => ({
        heartRateBpm: 71,
        spo2Pct: 99,
        steps: 1200,
      }),
    };

    const phone = new PhoneTrackingProvider({
      geolocation: fakeGeo,
      healthConnectBridge: fakeHc,
      syncPatientLocation: false,
      enableReverseGeocode: false,
      simulationIntervalMs: 50,
      storage: null,
    });

    await phone.start();
    assert.equal(phone.getLocation().hasFix, true);
    assert.equal(phone.getLocation().latitude, 13.01);
    assert.equal(phone.getVitals().heartRateBpm, 71);
    assert.equal(phone.getVitals().source, "health_connect");

    watchHolder.cb?.(makeFakePosition(13.02, 77.51, 6, 8.5));
    assert.equal(phone.getLocation().latitude, 13.02);
    assert.equal(phone.getVitals().activity, "in_transit");

    phone.setSimulatedVitalsEnabled(true);
    assert.equal(phone.getMeta().simulatedVitalsActive, true);
    assert.equal(phone.getVitals().source, "simulated");

    const manual = phone.setManualVitals({
      heartRateBpm: 300, // clamped to 250
      spo2Pct: 96,
      temperatureC: 37.2,
    });
    assert.equal(manual.heartRateBpm, 250);
    assert.equal(manual.spo2Pct, 96);
    assert.equal(manual.source, "manual");
    assert.equal(phone.getMeta().simulatedVitalsActive, false);

    await phone.stop();
  });
});

describe("TrackingManager", () => {
  it("falls back to PhoneTrackingProvider when hardware is unavailable on startup", async () => {
    const mockWs = new MockWebSocket();
    const hw = new HardwareTrackingProvider({
      apiBaseUrl: "http://localhost:8000",
      pollIntervalMs: 0,
      wsReconnectDelayMs: 5000,
      enableSseFallback: false,
      bluetooth: null,
      webSocketFactory: () => mockWs,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            latitude: 13.008926,
            longitude: 77.492362,
            satellites: 11,
            gps_fix: false,
            sos_active: false,
            connected: false,
            is_fresh: false,
            port: "Auto-detect",
            baud: 115200,
            simulated: false,
            timestamp: null,
          }),
          { status: 200 },
        )) as typeof fetch,
    });

    const fakeGeo = {
      getCurrentPosition: (ok: PositionCallback) => ok(makeFakePosition(12.9716, 77.5946)),
      watchPosition: (ok: PositionCallback) => {
        ok(makeFakePosition(12.9716, 77.5946));
        return 1;
      },
      clearWatch: () => {},
    } as unknown as Geolocation;

    const phone = new PhoneTrackingProvider({
      geolocation: fakeGeo,
      healthConnectBridge: null,
      syncPatientLocation: false,
      enableReverseGeocode: false,
      storage: null,
    });

    const manager = new TrackingManager({
      defaultMode: "auto",
      reconnectGraceMs: 50,
      hardwareProvider: hw,
      phoneProvider: phone,
    });

    await manager.start();
    const state = manager.getSnapshot();
    assert.equal(state.activeSource, "phone");
    assert.equal(state.statusEvent, "phone_mode_active");
    assert.equal(state.location.latitude, 12.9716);
    assert.equal(state.location.hasFix, true);
    assert.equal(state.trail.length, 1);

    await manager.triggerSos("Phone SOS test");
    assert.equal(manager.getSnapshot().sos.active, true);
    assert.equal(manager.getSnapshot().sosEvents[0]?.source, "phone");

    await manager.stop();
  });

  it("hot-swaps seamlessly from hardware -> reconnecting -> phone_mode_active while preserving session state", async (t) => {
    const mockWs = new MockWebSocket();
    const hw = new HardwareTrackingProvider({
      apiBaseUrl: "http://localhost:8000",
      pollIntervalMs: 0,
      wsReconnectDelayMs: 5000,
      enableSseFallback: false,
      bluetooth: null,
      webSocketFactory: () => mockWs,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            latitude: 13.0144,
            longitude: 77.4627,
            satellites: 7,
            gps_fix: true,
            sos_active: false,
            connected: true,
            is_fresh: true,
            port: "COM9",
            baud: 115200,
            simulated: false,
            timestamp: new Date().toISOString(),
          }),
          { status: 200 },
        )) as typeof fetch,
    });

    const watchHolder: { cb: PositionCallback | null } = { cb: null };
    const fakeGeo = {
      getCurrentPosition: (ok: PositionCallback) => ok(makeFakePosition(13.02, 77.47)),
      watchPosition: (ok: PositionCallback) => {
        watchHolder.cb = ok;
        ok(makeFakePosition(13.02, 77.47));
        return 9;
      },
      clearWatch: () => {},
    } as unknown as Geolocation;

    const phone = new PhoneTrackingProvider({
      geolocation: fakeGeo,
      healthConnectBridge: null,
      syncPatientLocation: false,
      enableReverseGeocode: false,
      storage: null,
    });

    const manager = new TrackingManager({
      defaultMode: "auto",
      reconnectGraceMs: 40,
      hardwareProvider: hw,
      phoneProvider: phone,
    });
    t.after(async () => {
      await manager.stop();
    });

    const emittedEvents: string[] = [];
    manager.onStatusEvent((evt) => emittedEvents.push(evt.type));

    await manager.start();
    const initialSessionId = manager.getSnapshot().sessionId;
    assert.equal(manager.getSnapshot().activeSource, "hardware");
    assert.equal(manager.getSnapshot().statusEvent, "hardware_connected");

    // Trigger SOS & hardware vitals while connected
    mockWs.triggerOpen();
    mockWs.triggerMessage({
      type: "gps_update",
      data: {
        latitude: 13.015,
        longitude: 77.463,
        satellites: 8,
        gps_fix: true,
        sos_active: true,
        heart_rate: 92,
        connected: true,
        is_fresh: true,
        port: "COM9",
        baud: 115200,
        simulated: false,
        timestamp: new Date().toISOString(),
      },
    });

    assert.equal(manager.getSnapshot().sos.active, true);
    assert.equal(manager.getSnapshot().sosEvents.length, 1);
    assert.equal(manager.getSnapshot().vitals.heartRateBpm, 92);
    const trailCountBeforeDrop = manager.getSnapshot().trail.length;
    assert.ok(trailCountBeforeDrop >= 1);

    // Hardware disconnects -> must emit 'reconnecting' first, then fall back to 'phone_mode_active'
    mockWs.triggerClose();
    assert.equal(manager.getSnapshot().statusEvent, "reconnecting");

    await new Promise((r) => setTimeout(r, 80));

    const afterFallback = manager.getSnapshot();
    assert.equal(afterFallback.activeSource, "phone");
    assert.equal(afterFallback.statusEvent, "phone_mode_active");
    // Session state preserved!
    assert.equal(afterFallback.sessionId, initialSessionId);
    assert.equal(afterFallback.sos.active, true);
    assert.equal(afterFallback.sosEvents.length, 1);
    assert.equal(afterFallback.vitals.heartRateBpm, 92);

    // Phone continues appending trail
    watchHolder.cb?.(makeFakePosition(13.025, 77.475));
    assert.ok(manager.getSnapshot().trail.length > trailCountBeforeDrop);

    // Hardware hot-swaps back on reconnect without wiping active phone SOS or trail
    mockWs.triggerOpen();
    mockWs.triggerMessage({
      type: "gps_update",
      data: {
        latitude: 13.03,
        longitude: 77.48,
        satellites: 9,
        gps_fix: true,
        sos_active: false,
        connected: true,
        is_fresh: true,
        port: "COM9",
        baud: 115200,
        simulated: false,
        timestamp: new Date().toISOString(),
      },
    });

    assert.equal(manager.getSnapshot().activeSource, "hardware");
    assert.equal(manager.getSnapshot().statusEvent, "hardware_connected");
    assert.equal(manager.getSnapshot().sessionId, initialSessionId);
    assert.equal(manager.getSnapshot().sos.active, true);
    assert.ok(emittedEvents.includes("hardware_connected"));
    assert.ok(emittedEvents.includes("reconnecting"));
    assert.ok(emittedEvents.includes("phone_mode_active"));

    await manager.stop();
  });

  it("supports BLE sensor pairing and hot-swapping back to phone on GATT disconnect", async (t) => {
    let hrListener: ((ev: Event) => void) | null = null;
    let disconnectListener: (() => void) | null = null;
    const hrBytes = new Uint8Array([0x00, 84]);
    const hrView = new DataView(hrBytes.buffer);

    const mockBleDevice: BleDeviceLike = {
      name: "NexCure Band",
      addEventListener: (type, fn) => {
        if (type === "gattserverdisconnected") disconnectListener = fn;
      },
      gatt: {
        connected: false,
        connect: async () => {
          mockBleDevice.gatt!.connected = true;
          return mockBleDevice.gatt!;
        },
        disconnect: () => {
          mockBleDevice.gatt!.connected = false;
        },
        getPrimaryService: async (svc) => {
          if (svc !== 0x180d) throw new Error("Unsupported");
          return {
            getCharacteristic: async () => ({
              value: hrView,
              addEventListener: (_t, cb) => {
                hrListener = cb;
              },
              startNotifications: async () => ({
                startNotifications: async () => ({}) as never,
                addEventListener: () => {},
              }),
            }),
          };
        },
      },
    };

    const mockBluetooth: BluetoothNavigatorLike = {
      requestDevice: async () => mockBleDevice,
    };

    const mockWs = new MockWebSocket();
    const hw = new HardwareTrackingProvider({
      apiBaseUrl: "http://localhost:8000",
      pollIntervalMs: 0,
      wsReconnectDelayMs: 5000,
      enableSseFallback: false,
      maxBleReconnectAttempts: 0,
      bluetooth: mockBluetooth,
      webSocketFactory: () => mockWs,
      fetchImpl: (async () =>
        new Response(
          JSON.stringify({
            latitude: null,
            longitude: null,
            satellites: 0,
            gps_fix: false,
            sos_active: false,
            connected: false,
            is_fresh: false,
            port: "Auto-detect",
            baud: 115200,
            simulated: false,
            timestamp: null,
          }),
          { status: 200 },
        )) as typeof fetch,
    });

    const fakeGeo = {
      getCurrentPosition: (ok: PositionCallback) => ok(makeFakePosition(13.01, 77.5)),
      watchPosition: (ok: PositionCallback) => {
        ok(makeFakePosition(13.01, 77.5));
        return 1;
      },
      clearWatch: () => {},
    } as unknown as Geolocation;

    const phone = new PhoneTrackingProvider({
      geolocation: fakeGeo,
      healthConnectBridge: null,
      syncPatientLocation: false,
      enableReverseGeocode: false,
      storage: null,
    });

    const manager = new TrackingManager({
      defaultMode: "auto",
      reconnectGraceMs: 40,
      hardwareProvider: hw,
      phoneProvider: phone,
    });
    t.after(async () => {
      await manager.stop();
    });

    await manager.start();
    assert.equal(manager.getSnapshot().activeSource, "phone");

    const pairRes = await manager.connectBle();
    assert.equal(pairRes.connected, true);
    assert.equal(manager.getSnapshot().activeSource, "hardware");
    assert.equal(manager.getSnapshot().statusEvent, "hardware_connected");
    // BLE heart rate notification updates vitals while keeping phone GPS position!
    (hrListener as ((ev: Event) => void) | null)?.({
      target: { value: hrView },
    } as unknown as Event);
    assert.equal(manager.getSnapshot().vitals.heartRateBpm, 84);
    assert.equal(manager.getSnapshot().location.latitude, 13.01);

    // BLE disconnects -> smoothly falls back to Phone Mode preserving vitals & GPS
    (disconnectListener as (() => void) | null)?.();
    assert.equal(manager.getSnapshot().activeSource, "phone");
    assert.equal(manager.getSnapshot().statusEvent, "phone_mode_active");
    assert.equal(manager.getSnapshot().vitals.heartRateBpm, 84);

    await manager.stop();
  });
});
