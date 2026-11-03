import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState, useMemo } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Activity,
  AlertTriangle,
  Ambulance,
  ArrowLeft,
  Check,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  ExternalLink,
  Globe,
  HelpCircle,
  Info,
  Layers,
  MapPin,
  Maximize2,
  Radio,
  RefreshCw,
  RotateCcw,
  Satellite,
  Send,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Usb,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { API_BASE_URL } from "@/lib/api";
import type L from "leaflet";

export const Route = createFileRoute("/gps-tracker")({
  head: () => ({
    meta: [
      { title: "GPS SOS Emergency Tracking System — Live Hardware Dashboard" },
      {
        name: "description",
        content:
          "Real-time GPS emergency tracking system reading coordinates and SOS button state directly from Arduino UNO via USB serial.",
      },
    ],
  }),
  component: GpsTrackerDashboard,
});

interface GpsPacket {
  latitude: number | null;
  longitude: number | null;
  satellites: number;
  gps_fix: boolean;
  sos_active: boolean;
  ambulance_requested?: boolean;
  hardware_button_pressed?: boolean;
  timestamp: string | null;
  connected: boolean;
  is_fresh: boolean;
  port: string;
  baud: number;
  simulated: boolean;
}

interface SosEvent {
  id: string;
  timestamp: string;
  lat: number | null;
  lng: number | null;
  sats: number;
}

export function GpsTrackerDashboard() {
  const navigate = useNavigate();

  // State
  const [gpsData, setGpsData] = useState<GpsPacket>({
    latitude: null,
    longitude: null,
    satellites: 0,
    gps_fix: false,
    sos_active: false,
    ambulance_requested: false,
    hardware_button_pressed: false,
    timestamp: null,
    connected: false,
    is_fresh: false,
    port: "Auto-detect",
    baud: 115200,
    simulated: false,
  });

  const [wsConnected, setWsConnected] = useState<boolean>(false);
  const [trail, setTrail] = useState<[number, number][]>([]);
  const [sosEvents, setSosEvents] = useState<SosEvent[]>([]);
  const [sosDismissed, setSosDismissed] = useState<boolean>(false);
  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [showTroubleshooting, setShowTroubleshooting] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [ambulanceRequestedLocally, setAmbulanceRequestedLocally] = useState<boolean>(false);
  const [isSendingAmbulanceCmd, setIsSendingAmbulanceCmd] = useState<boolean>(false);
  const [dispatchStatusMsg, setDispatchStatusMsg] = useState<string>("");

  const handleRequestAmbulance = async () => {
    setIsSendingAmbulanceCmd(true);
    setDispatchStatusMsg("Sending SOS alert to Arduino via USB serial...");
    try {
      const res = await fetch(`${API_BASE_URL}/api/ambulance/request`, { method: "POST" });
      const data = await res.json();
      setAmbulanceRequestedLocally(true);
      setSosDismissed(false);
      setDispatchStatusMsg(data.message || "Alert sent to Arduino! Now press the physical button on Pin D2.");
    } catch (err) {
      console.error("Failed to dispatch ambulance request:", err);
      setDispatchStatusMsg("Error communicating with backend.");
    } finally {
      setIsSendingAmbulanceCmd(false);
    }
  };

  const handleResetSystem = async () => {
    try {
      await fetch(`${API_BASE_URL}/api/gps/reset`, { method: "POST" });
      setAmbulanceRequestedLocally(false);
      setSosDismissed(true);
      setDispatchStatusMsg("");
    } catch (err) {
      console.error("Failed to reset:", err);
    }
  };

  // Refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const polylineRef = useRef<L.Polyline | null>(null);
  const hasCenteredInitiallyRef = useRef<boolean>(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const sirenTimerRef = useRef<number | null>(null);

  // Live wall clock
  useEffect(() => {
    const updateTime = () => {
      const now = new Date();
      setCurrentTime(
        now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) +
          " · " +
          now.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Initialize Leaflet Map (Browser-only dynamic import to avoid SSR 'window is not defined' crash)
  useEffect(() => {
    if (typeof window === "undefined" || !mapContainerRef.current) return;

    let isMounted = true;

    // Load Leaflet CSS dynamically in browser
    if (!document.getElementById("leaflet-css")) {
      const link = document.createElement("link");
      link.id = "leaflet-css";
      link.rel = "stylesheet";
      link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
      document.head.appendChild(link);
    }

    import("leaflet").then((leafletModule) => {
      if (!isMounted || !mapContainerRef.current || mapInstanceRef.current) return;
      const LInstance = (leafletModule.default || leafletModule) as typeof L;
      leafletRef.current = LInstance;

      // Fix default icons
      delete (LInstance.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
      LInstance.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
        iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
        shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
      });

      const map = LInstance.map(mapContainerRef.current, {
        center: [20.5937, 78.9629],
        zoom: 5,
        zoomControl: true,
        attributionControl: true,
      });

      LInstance.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      }).addTo(map);

      const polyline = LInstance.polyline([], {
        color: "#3b82f6",
        weight: 4,
        opacity: 0.8,
        dashArray: "6, 8",
      }).addTo(map);

      mapInstanceRef.current = map;
      polylineRef.current = polyline;
    });

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
        markerRef.current = null;
        polylineRef.current = null;
      }
    };
  }, []);

  // Distance calculation helper (Haversine formula in meters)
  const calculateDistanceMeters = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
    const R = 6371e3;
    const φ1 = (lat1 * Math.PI) / 180;
    const φ2 = (lat2 * Math.PI) / 180;
    const Δφ = ((lat2 - lat1) * Math.PI) / 180;
    const Δλ = ((lon2 - lon1) * Math.PI) / 180;
    const a =
      Math.sin(Δφ / 2) * Math.sin(Δφ / 2) +
      Math.cos(φ1) * Math.cos(φ2) * Math.sin(Δλ / 2) * Math.sin(Δλ / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  };

  // Update map marker & trail when coordinates change
  useEffect(() => {
    const map = mapInstanceRef.current;
    const LInstance = leafletRef.current;
    if (!map || !LInstance) return;

    const { latitude, longitude, gps_fix, sos_active, satellites, timestamp } = gpsData;

    if (latitude !== null && longitude !== null && gps_fix) {
      const pos: [number, number] = [latitude, longitude];

      // Custom pulsing marker icons
      const markerHtml = sos_active
        ? `<div class="relative flex items-center justify-center">
             <div class="absolute h-8 w-8 rounded-full bg-red-500/50 animate-ping"></div>
             <div class="h-5 w-5 rounded-full bg-red-600 border-2 border-white shadow-lg flex items-center justify-center text-[10px] text-white font-bold">!</div>
           </div>`
        : `<div class="relative flex items-center justify-center">
             <div class="absolute h-6 w-6 rounded-full bg-blue-500/40 animate-ping"></div>
             <div class="h-4 w-4 rounded-full bg-blue-600 border-2 border-white shadow-md"></div>
           </div>`;

      const customIcon = LInstance.divIcon({
        html: markerHtml,
        className: "custom-gps-pin",
        iconSize: [24, 24],
        iconAnchor: [12, 12],
      });

      if (!markerRef.current) {
        const marker = LInstance.marker(pos, { icon: customIcon }).addTo(map);
        markerRef.current = marker;
      } else {
        markerRef.current.setLatLng(pos);
        markerRef.current.setIcon(customIcon);
      }

      // Popup content
      const popupContent = `
        <div class="p-1 font-sans text-xs">
          <div class="font-bold text-sm ${sos_active ? "text-red-600" : "text-blue-600"}">
            ${sos_active ? "🚨 SOS EMERGENCY ACTIVE" : "📍 Current GPS Fix"}
          </div>
          <div class="mt-1"><b>Latitude:</b> ${latitude.toFixed(6)}°</div>
          <div><b>Longitude:</b> ${longitude.toFixed(6)}°</div>
          <div><b>Satellites:</b> ${satellites}</div>
          <div><b>Fix Status:</b> ${gps_fix ? "3D DGPS/GPS" : "No Fix"}</div>
          <div class="text-[10px] text-gray-500 mt-1">${timestamp || "Live"}</div>
        </div>
      `;
      markerRef.current.bindPopup(popupContent);

      // Auto-center map on first valid fix
      if (!hasCenteredInitiallyRef.current) {
        map.setView(pos, 16, { animate: true });
        hasCenteredInitiallyRef.current = true;
      }

      // Append to movement trail if moved > 4 meters from last point
      setTrail((prev) => {
        if (prev.length > 0) {
          const [lastLat, lastLng] = prev[prev.length - 1];
          const dist = calculateDistanceMeters(lastLat, lastLng, latitude, longitude);
          if (dist < 4.0) return prev; // Filter redundant jitter points
        }
        const updated = [...prev, pos];
        if (polylineRef.current) {
          polylineRef.current.setLatLngs(updated);
        }
        return updated;
      });
    }
  }, [gpsData]);

  // Recenter button action
  const handleRecenter = () => {
    if (mapInstanceRef.current && gpsData.latitude !== null && gpsData.longitude !== null && gpsData.gps_fix) {
      mapInstanceRef.current.setView([gpsData.latitude, gpsData.longitude], 17, { animate: true });
    }
  };

  // Clear trail action
  const handleClearTrail = () => {
    setTrail([]);
    if (polylineRef.current) {
      polylineRef.current.setLatLngs([]);
    }
  };

  // SOS Audio siren handler using Web Audio API
  useEffect(() => {
    if (gpsData.sos_active && !sosDismissed && !audioMuted) {
      if (!audioContextRef.current) {
        try {
          const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioContextRef.current = new AudioCtx();
        } catch {}
      }

      const playTone = () => {
        const ctx = audioContextRef.current;
        if (!ctx || ctx.state !== "running") return;
        try {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = "sawtooth";
          osc.frequency.setValueAtTime(850, ctx.currentTime);
          osc.frequency.exponentialRampToValueAtTime(1100, ctx.currentTime + 0.25);
          gain.gain.setValueAtTime(0.001, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.05);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.42);
        } catch {}
      };

      playTone();
      sirenTimerRef.current = window.setInterval(playTone, 800);

      return () => {
        if (sirenTimerRef.current !== null) {
          clearInterval(sirenTimerRef.current);
          sirenTimerRef.current = null;
        }
      };
    } else {
      if (sirenTimerRef.current !== null) {
        clearInterval(sirenTimerRef.current);
        sirenTimerRef.current = null;
      }
    }
  }, [gpsData.sos_active, sosDismissed, audioMuted]);

  // Track SOS event log entries
  useEffect(() => {
    if (gpsData.sos_active) {
      setSosDismissed(false); // Reset dismissal on new active state
      const now = new Date().toLocaleTimeString();
      setSosEvents((prev) => {
        // Avoid duplicate log if already logged within last 5 seconds
        if (prev.length > 0 && prev[0].timestamp === now) return prev;
        return [
          {
            id:
              typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
                ? crypto.randomUUID()
                : "sos-" + Date.now().toString(36) + "-" + Math.random().toString(36).substring(2, 7),
            timestamp: now,
            lat: gpsData.latitude,
            lng: gpsData.longitude,
            sats: gpsData.satellites,
          },
          ...prev.slice(0, 9), // Keep last 10 events
        ];
      });
    }
  }, [gpsData.sos_active]);

  // WebSocket Connection & Real-Time Stream
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: NodeJS.Timeout | null = null;
    let isCancelled = false;

    const connectWs = () => {
      if (isCancelled) return;

      const wsProtocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const host = API_BASE_URL.replace(/^https?:\/\//, "");
      const wsUrl = `${wsProtocol}//${host}/ws/gps`;

      try {
        ws = new WebSocket(wsUrl);

        ws.onopen = () => {
          setWsConnected(true);
        };

        ws.onmessage = (event) => {
          try {
            const parsed = JSON.parse(event.data);
            if (parsed.type === "gps_update" && parsed.data) {
              setGpsData(parsed.data);
            }
          } catch {}
        };

        ws.onerror = () => {
          setWsConnected(false);
        };

        ws.onclose = () => {
          setWsConnected(false);
          if (!isCancelled) {
            reconnectTimer = setTimeout(connectWs, 3000);
          }
        };
      } catch {
        setWsConnected(false);
        reconnectTimer = setTimeout(connectWs, 3000);
      }
    };

    connectWs();

    // Fallback polling every 2 seconds in case WebSocket disconnects
    const pollInterval = setInterval(async () => {
      try {
        const res = await fetch(`${API_BASE_URL}/api/gps`);
        if (res.ok) {
          const data: GpsPacket = await res.json();
          setGpsData(data);
        }
      } catch {}
    }, 2000);

    return () => {
      isCancelled = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      clearInterval(pollInterval);
      if (ws) ws.close();
    };
  }, []);

  // Compute status summary
  const connectionStatus = useMemo(() => {
    if (!gpsData.connected) {
      return {
        label: "Arduino Disconnected",
        color: "text-red-400 bg-red-500/10 border-red-500/30",
        badge: "Disconnected",
      };
    }
    if (!gpsData.gps_fix) {
      return {
        label: "Connected (No GPS Fix)",
        color: "text-amber-400 bg-amber-500/10 border-amber-500/30",
        badge: "Searching Satellites",
      };
    }
    return {
      label: "Live Hardware Tracking",
      color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
      badge: "GPS Fix Active",
    };
  }, [gpsData.connected, gpsData.gps_fix]);

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Top Header */}
      <header className="sticky top-0 z-40 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 sm:px-6">
        <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => navigate({ to: "/emergency" })}
              className="text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <ArrowLeft className="h-4 w-4 mr-1.5" /> Emergency Hub
            </Button>
            <div className="h-4 w-[1px] bg-slate-700 hidden sm:block" />
            <div>
              <div className="flex items-center gap-2">
                <span className="flex h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" />
                <h1 className="font-bold text-base sm:text-lg tracking-tight text-white">
                  GPS-Based SOS Emergency Tracking System
                </h1>
                <Badge variant="outline" className="text-[10px] uppercase tracking-wider text-blue-400 border-blue-500/30 hidden sm:inline-flex">
                  Hardware Node
                </Badge>
              </div>
              <p className="text-xs text-slate-400">
                Arduino UNO · NEO-6M GPS · I2C LCD · SOS Switch (115200 Baud)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className={`px-2.5 py-1 rounded-full text-xs font-medium border flex items-center gap-1.5 ${connectionStatus.color}`}>
              <span className={`h-2 w-2 rounded-full ${gpsData.connected ? (gpsData.gps_fix ? "bg-emerald-400" : "bg-amber-400 animate-ping") : "bg-red-400"}`} />
              {connectionStatus.badge}
            </div>

            <div className="hidden lg:flex items-center gap-1.5 text-xs text-slate-400 px-3 py-1 rounded-md bg-slate-800/60 border border-slate-700/50">
              <Clock className="h-3.5 w-3.5 text-slate-400" />
              <span>{currentTime || "Live"}</span>
            </div>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-7xl mx-auto w-full p-4 sm:p-6 space-y-6">
        {/* Ambulance Dispatched Banner (Waiting for physical push button confirmation) */}
        <AnimatePresence>
          {(ambulanceRequestedLocally || gpsData.ambulance_requested) && !gpsData.sos_active && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -10 }}
              className="rounded-2xl border-2 border-amber-500 bg-amber-950/90 text-white p-5 shadow-2xl shadow-amber-950/80 animate-pulse relative overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-amber-600 rounded-xl shadow-lg">
                    <Ambulance className="h-8 w-8 text-white animate-bounce" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl sm:text-2xl font-black tracking-wide text-amber-100">
                        AMBULANCE SOS SENT TO ARDUINO!
                      </h2>
                      <Badge className="bg-amber-600 text-white uppercase text-[11px] font-bold">
                        Awaiting Push Button
                      </Badge>
                    </div>
                    <p className="text-sm text-amber-200 mt-1">
                      Arduino LCD display: <b className="font-mono bg-black/40 px-1.5 py-0.5 rounded text-amber-300">!AMBULANCE REQ! / PRESS BTN TO ACK</b>
                    </p>
                    <p className="text-xs text-amber-300 mt-1">
                      👉 <b>Now press the physical push button on Arduino (Pin D2)</b> to transmit the live GPS location back to this map.
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={handleResetSystem}
                    className="border-amber-400/50 bg-amber-900/40 text-amber-100 hover:bg-amber-900/60"
                  >
                    Cancel Request
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* SOS Emergency Alert Banner (Shown prominently when SOS is pressed on Arduino) */}
        <AnimatePresence>
          {gpsData.sos_active && !sosDismissed && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -10 }}
              className="rounded-2xl border-2 border-red-500 bg-red-950/90 text-white p-5 shadow-2xl shadow-red-950/80 animate-pulse relative overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-red-600 rounded-xl shadow-lg">
                    <ShieldAlert className="h-8 w-8 text-white animate-bounce" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl sm:text-2xl font-black tracking-wide text-red-100">
                        EMERGENCY SOS & LIVE LOCATION TRANSMITTED!
                      </h2>
                      <Badge className="bg-red-600 text-white uppercase text-[11px] font-bold">
                        Hardware Triggered
                      </Badge>
                    </div>
                    <p className="text-sm text-red-200 mt-1">
                      The physical SOS push button on Arduino Pin D2 was pressed. Live GPS coordinates are broadcasting!
                    </p>
                    {gpsData.latitude !== null && gpsData.longitude !== null && (
                      <p className="text-xs font-mono text-red-300 mt-1">
                        Live GPS Coordinates: <b>{gpsData.latitude.toFixed(6)}° N, {gpsData.longitude.toFixed(6)}° E</b> (Satellites: {gpsData.satellites})
                      </p>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setAudioMuted(!audioMuted)}
                    className="border-red-400/50 bg-red-900/40 text-red-100 hover:bg-red-900/60"
                  >
                    {audioMuted ? <VolumeX className="h-4 w-4 mr-1.5" /> : <Volume2 className="h-4 w-4 mr-1.5" />}
                    {audioMuted ? "Unmute Alarm" : "Mute Siren"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => setSosDismissed(true)}
                    className="bg-red-600 hover:bg-red-500 text-white font-bold px-4"
                  >
                    Acknowledge Alert
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Two-Way Hardware Action Card */}
        <Card className="bg-gradient-to-r from-red-950/60 via-slate-900/80 to-slate-900/80 border-2 border-red-500/40 p-4 sm:p-5 rounded-2xl shadow-xl flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-red-600/30 border border-red-500/40 text-red-400">
              <Ambulance className="h-6 w-6" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Two-Way Hardware SOS Dispatch</h3>
              <p className="text-xs text-slate-400">
                1. Click <b>Request Ambulance</b> to notify Arduino &middot; 2. Press <b>Physical Push Button (Pin D2)</b> to transmit live location to map
              </p>
              {dispatchStatusMsg && (
                <p className="text-xs text-amber-300 mt-1 font-mono font-medium">{dispatchStatusMsg}</p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full md:w-auto">
            <Button
              onClick={handleRequestAmbulance}
              disabled={isSendingAmbulanceCmd}
              className="bg-red-600 hover:bg-red-500 text-white font-bold h-11 px-5 shadow-lg shadow-red-900/50 rounded-xl flex-1 md:flex-initial"
            >
              <Ambulance className="h-4 w-4 mr-2" />
              {isSendingAmbulanceCmd ? "Sending to Arduino..." : "Request Ambulance"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={handleResetSystem}
              className="border-slate-700 bg-slate-800/80 text-slate-300 hover:text-white h-11 rounded-xl"
            >
              Reset
            </Button>
          </div>
        </Card>

        {/* 6 GPS Metric Cards Grid */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* 1. Latitude */}
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">Latitude</span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100 truncate">
              {gpsData.latitude !== null && gpsData.gps_fix ? `${gpsData.latitude.toFixed(6)}°` : "--"}
            </div>
            <span className="text-[10px] text-slate-500">North / South coordinate</span>
          </Card>

          {/* 2. Longitude */}
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">Longitude</span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100 truncate">
              {gpsData.longitude !== null && gpsData.gps_fix ? `${gpsData.longitude.toFixed(6)}°` : "--"}
            </div>
            <span className="text-[10px] text-slate-500">East / West coordinate</span>
          </Card>

          {/* 3. Satellites */}
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
              Satellites
              <Satellite className="h-3 w-3 text-blue-400" />
            </span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100">
              {gpsData.connected ? `${gpsData.satellites} Sats` : "--"}
            </div>
            <span className="text-[10px] text-slate-500">NEO-6M tracked</span>
          </Card>

          {/* 4. GPS Fix Status */}
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">GPS Fix</span>
            <div className="mt-1 flex items-center gap-1.5 text-base font-bold">
              {gpsData.gps_fix ? (
                <span className="text-emerald-400 flex items-center gap-1 text-sm font-semibold">
                  <CheckCircle2 className="h-4 w-4" /> 3D Fix Active
                </span>
              ) : (
                <span className="text-amber-400 flex items-center gap-1 text-sm font-semibold">
                  <Crosshair className="h-4 w-4 animate-spin" /> No Satellite Fix
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">Accuracy lock</span>
          </Card>

          {/* 5. SOS Status */}
          <Card className={`p-3.5 rounded-xl border transition-colors ${gpsData.sos_active ? "bg-red-950/60 border-red-500/60" : "bg-slate-900/70 border-slate-800"}`}>
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">SOS Switch (D2)</span>
            <div className="mt-1 text-base font-bold truncate">
              {gpsData.sos_active ? (
                <span className="text-red-400 flex items-center gap-1 text-sm font-bold animate-pulse">
                  <ShieldAlert className="h-4 w-4" /> ACTIVE (Pressed)
                </span>
              ) : (
                <span className="text-emerald-400 flex items-center gap-1 text-sm font-medium">
                  <ShieldCheck className="h-4 w-4" /> Normal (Ready)
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">Hardware state</span>
          </Card>

          {/* 6. Hardware Port */}
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
              USB Serial
              <Usb className="h-3 w-3 text-emerald-400" />
            </span>
            <div className="mt-1 font-mono text-sm font-bold text-slate-200 truncate">
              {gpsData.connected ? (gpsData.port || "Connected") : "Disconnected"}
            </div>
            <span className="text-[10px] text-slate-500">{gpsData.baud} baud</span>
          </Card>
        </div>

        {/* Live Interactive Leaflet Map Section */}
        <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 shadow-xl">
          {/* Map Top Floating Toolbar */}
          <div className="absolute top-3 left-3 right-3 z-[400] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-700/60 text-xs shadow-lg pointer-events-auto flex items-center gap-2">
              <Radio className={`h-3.5 w-3.5 ${gpsData.gps_fix ? "text-emerald-400 animate-pulse" : "text-amber-400"}`} />
              <span className="font-medium text-slate-200">
                {gpsData.gps_fix
                  ? `Position: ${gpsData.latitude?.toFixed(5)}°, ${gpsData.longitude?.toFixed(5)}°`
                  : "Searching for GPS satellites (Place antenna outdoors or near window)..."}
              </span>
            </div>

            <div className="flex items-center gap-2 pointer-events-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRecenter}
                disabled={!gpsData.gps_fix}
                className="bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700 text-xs h-8 px-2.5 shadow-lg backdrop-blur-md"
              >
                <Compass className="h-3.5 w-3.5 mr-1 text-blue-400" /> Recenter Map
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={handleClearTrail}
                disabled={trail.length === 0}
                className="bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700 text-xs h-8 px-2.5 shadow-lg backdrop-blur-md"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1 text-slate-400" /> Clear Trail ({trail.length})
              </Button>
            </div>
          </div>

          {/* Leaflet Map DOM Element */}
          <div ref={mapContainerRef} className="w-full h-[450px] sm:h-[520px] z-10" />

          {/* Overlay when Ambulance has been requested from Web, awaiting hardware push button */}
          {(ambulanceRequestedLocally || gpsData.ambulance_requested) && !gpsData.sos_active && !gpsData.hardware_button_pressed && (
            <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-md z-[350] flex flex-col items-center justify-center p-6 text-center">
              <div className="max-w-md bg-slate-900 border-2 border-amber-500/60 p-6 rounded-2xl shadow-2xl">
                <div className="mx-auto w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 mb-3">
                  <Ambulance className="h-7 w-7 animate-bounce" />
                </div>
                <h3 className="text-lg font-black text-white">Ambulance Request Dispatched!</h3>
                <p className="text-xs text-amber-300 font-mono mt-1">
                  Arduino LCD: <b>!AMBULANCE REQ!! / PRESS BTN TO ACK</b>
                </p>
                <div className="bg-amber-950/60 border border-amber-500/30 p-3.5 rounded-xl text-xs text-amber-200 mt-4 leading-relaxed text-left">
                  👉 <b>Map is held on standby:</b> Press the physical push button on <b>Pin D2</b> on your Arduino board to transmit and reveal your live GPS coordinates on this map!
                </div>
                <div className="mt-4 flex items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={handleResetSystem}
                    className="border-slate-700 text-xs text-slate-300"
                  >
                    Cancel Request
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Overlay notice when GPS fix has not been acquired yet */}
          {!gpsData.gps_fix && (
            <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] z-[300] flex flex-col items-center justify-center p-6 text-center pointer-events-none">
              <div className="max-w-md bg-slate-900/95 border border-slate-800 p-6 rounded-2xl shadow-2xl pointer-events-auto">
                <div className="mx-auto w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
                  <Satellite className="h-6 w-6 animate-spin" />
                </div>
                <h3 className="text-base font-bold text-white">Waiting for NEO-6M GPS Satellite Lock</h3>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  The Arduino is connected, but the NEO-6M GPS antenna requires clear line-of-sight to orbiting satellites.
                </p>
                <ul className="text-[11px] text-slate-300 mt-3 text-left space-y-1.5 bg-slate-950/80 p-3 rounded-lg border border-slate-800">
                  <li>• Ensure the ceramic patch antenna has the metal side facing up towards the sky.</li>
                  <li>• Place the module near a window or outdoors for initial fix (takes 1–3 minutes cold start).</li>
                  <li>• Check that the green LED on the NEO-6M module begins blinking (indicates valid 1PPS fix).</li>
                </ul>
              </div>
            </div>
          )}
        </div>

        {/* Lower Grid: SOS Emergency Log & Connection Troubleshooting */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* Left: SOS History Log for Current Session */}
          <Card className="bg-slate-900/70 border-slate-800 p-5 rounded-2xl flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-red-400" />
                <h3 className="font-semibold text-sm text-white">SOS Event History (Current Session)</h3>
              </div>
              <Badge variant="outline" className="text-xs text-slate-400">
                {sosEvents.length} Recorded
              </Badge>
            </div>

            <div className="mt-3 flex-1 overflow-y-auto max-h-[220px] space-y-2 pr-1">
              {sosEvents.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  No SOS button activations recorded in this session.
                  <p className="mt-1 text-[11px]">Press the physical push button on Arduino D2 to test.</p>
                </div>
              ) : (
                sosEvents.map((event, idx) => (
                  <div
                    key={event.id}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-red-950/30 border border-red-900/40 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-red-500 animate-ping" />
                      <div>
                        <span className="font-bold text-red-200">SOS Trigger #{sosEvents.length - idx}</span>
                        <p className="text-[11px] text-slate-400 font-mono">
                          {event.lat ? `${event.lat.toFixed(5)}°, ${event.lng?.toFixed(5)}°` : "No GPS fix at trigger"}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono">{event.timestamp}</span>
                  </div>
                ))
              )}
            </div>
          </Card>

          {/* Right: Hardware Connection & Diagnostics */}
          <Card className="bg-slate-900/70 border-slate-800 p-5 rounded-2xl flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Usb className="h-4 w-4 text-emerald-400" />
                <h3 className="font-semibold text-sm text-white">Hardware Connection & Configuration</h3>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowTroubleshooting(!showTroubleshooting)}
                className="text-xs text-blue-400 hover:text-blue-300 h-7"
              >
                <HelpCircle className="h-3.5 w-3.5 mr-1" />
                {showTroubleshooting ? "Hide Tips" : "Troubleshoot"}
              </Button>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px]">Serial Port</span>
                <span className="font-mono font-bold text-slate-200 text-sm mt-0.5 block truncate">
                  {gpsData.port || "/dev/ttyACM0"}
                </span>
                <span className="text-[10px] text-slate-500">Config: SERIAL_PORT</span>
              </div>

              <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px]">Baud Rate</span>
                <span className="font-mono font-bold text-slate-200 text-sm mt-0.5 block">
                  {gpsData.baud} bps
                </span>
                <span className="text-[10px] text-slate-500">USB Serial rate</span>
              </div>
            </div>

            {/* Collapsible troubleshooting guide */}
            {showTroubleshooting && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="mt-3 bg-slate-950 p-3.5 rounded-lg border border-slate-800 text-[11px] text-slate-300 space-y-1.5"
              >
                <p className="font-bold text-white text-xs">Troubleshooting Steps:</p>
                <p>1. <b>Permission error on Linux:</b> Run <code className="bg-slate-800 px-1 py-0.5 rounded text-blue-300">sudo usermod -a -G dialout $USER</code> and re-login.</p>
                <p>2. <b>Port busy / conflict:</b> Ensure the Arduino IDE Serial Monitor is closed while the Python backend runs.</p>
                <p>3. <b>Check USB port:</b> On Linux, check with <code className="bg-slate-800 px-1 py-0.5 rounded text-blue-300">ls /dev/ttyACM* /dev/ttyUSB*</code>. On Windows, verify Device Manager (COM3, COM4, etc.).</p>
                <p>4. <b>Baud rate:</b> Both Arduino <code className="bg-slate-800 px-1 py-0.5 rounded">Serial.begin(115200)</code> and the backend use 115200 baud.</p>
              </motion.div>
            )}

            <div className="mt-auto pt-4 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <span className={`h-2 w-2 rounded-full ${wsConnected ? "bg-emerald-400" : "bg-red-400"}`} />
                WebSocket: {wsConnected ? "Connected (Live Push)" : "Reconnecting (HTTP Fallback)"}
              </span>
              <span>Backend: {API_BASE_URL}</span>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
