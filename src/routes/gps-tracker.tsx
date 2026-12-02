import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  AlertTriangle,
  Ambulance,
  ArrowLeft,
  CheckCircle2,
  Clock,
  Compass,
  Crosshair,
  HelpCircle,
  Radio,
  Satellite,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Trash2,
  Usb,
  Volume2,
  VolumeX,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { API_BASE_URL } from "@/lib/api";
import { useTrackingManager, type TrackingStatusEvent } from "@/lib/tracking";
import { TrackingStatusBar } from "@/components/tracking/tracking-status-bar";
import { VitalsActivityPanel } from "@/components/tracking/vitals-activity-panel";
import { toast } from "sonner";
import type L from "leaflet";

export const Route = createFileRoute("/gps-tracker")({
  head: () => ({
    meta: [
      { title: "Unified Health, Vitals & GPS SOS Tracker — NexCure AI" },
      {
        name: "description",
        content:
          "Real-time emergency tracking, vitals monitoring, and SOS dispatch across external hardware and standalone phone sensors.",
      },
    ],
  }),
  component: GpsTrackerDashboard,
});

export function GpsTrackerDashboard() {
  const navigate = useNavigate();

  const handleStatusEvent = useCallback((event: TrackingStatusEvent) => {
    if (event.type === "hardware_connected") {
      toast.success(event.message);
    } else if (event.type === "reconnecting") {
      toast.warning(event.message);
    } else if (event.type === "phone_mode_active") {
      toast.info(event.message);
    }
  }, []);

  const { state, manager } = useTrackingManager({
    autoStart: true,
    onStatusEvent: handleStatusEvent,
  });

  const [audioMuted, setAudioMuted] = useState<boolean>(false);
  const [showTroubleshooting, setShowTroubleshooting] = useState<boolean>(false);
  const [currentTime, setCurrentTime] = useState<string>("");
  const [isSendingAmbulanceCmd, setIsSendingAmbulanceCmd] = useState<boolean>(false);
  const [dispatchStatusMsg, setDispatchStatusMsg] = useState<string>("");

  const handleRequestAmbulance = async () => {
    setIsSendingAmbulanceCmd(true);
    setDispatchStatusMsg(
      state.activeSource === "hardware"
        ? "Sending SOS alert to hardware via backend..."
        : "Dispatching ambulance request with live Phone GPS...",
    );
    try {
      const data = await manager.requestAmbulance();
      setDispatchStatusMsg(
        data.message ||
          (state.activeSource === "hardware"
            ? "Alert sent to hardware! Press physical button on Pin D2."
            : "Emergency dispatch logged using Phone Mode GPS."),
      );
    } catch {
      setDispatchStatusMsg("Local emergency request active (backend unreachable).");
    } finally {
      setIsSendingAmbulanceCmd(false);
    }
  };

  const handleTriggerSos = async () => {
    await manager.triggerSos(
      state.activeSource === "phone"
        ? "Phone standalone emergency SOS activated"
        : "Unified emergency SOS activated",
    );
    setDispatchStatusMsg("SOS activated and logged to active session.");
  };

  const handleResetSystem = async () => {
    await manager.resetSos();
    setDispatchStatusMsg("");
  };

  // Refs for Leaflet & Siren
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
          now.toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }),
      );
    };
    updateTime();
    const interval = setInterval(updateTime, 1000);
    return () => clearInterval(interval);
  }, []);

  // Initialize Leaflet Map once in browser
  useEffect(() => {
    if (typeof window === "undefined" || !mapContainerRef.current) return;

    let isMounted = true;

    import("leaflet").then((leafletModule) => {
      if (!isMounted || !mapContainerRef.current || mapInstanceRef.current) return;
      const LInstance = (leafletModule.default || leafletModule) as typeof L;
      leafletRef.current = LInstance;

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
        attribution:
          '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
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

  // Update map marker & trail from TrackingManager state
  useEffect(() => {
    const map = mapInstanceRef.current;
    const LInstance = leafletRef.current;
    if (!map || !LInstance) return;

    const { latitude, longitude, hasFix, satellites, accuracyMeters, updatedAt } = state.location;
    const sosActive = state.sos.active;

    if (polylineRef.current) {
      polylineRef.current.setLatLngs(state.trail);
    }

    if (latitude !== null && longitude !== null && hasFix) {
      const pos: [number, number] = [latitude, longitude];
      const isPhone = state.activeSource === "phone";

      const markerHtml = sosActive
        ? `<div class="relative flex items-center justify-center">
             <div class="absolute h-8 w-8 rounded-full bg-red-500/50 animate-ping"></div>
             <div class="h-5 w-5 rounded-full bg-red-600 border-2 border-white shadow-lg flex items-center justify-center text-[10px] text-white font-bold">!</div>
           </div>`
        : `<div class="relative flex items-center justify-center">
             <div class="absolute h-6 w-6 rounded-full ${isPhone ? "bg-indigo-500/40" : "bg-blue-500/40"} animate-ping"></div>
             <div class="h-4 w-4 rounded-full ${isPhone ? "bg-indigo-600" : "bg-blue-600"} border-2 border-white shadow-md"></div>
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

      const popupContent = `
        <div class="p-1 font-sans text-xs">
          <div class="font-bold text-sm ${sosActive ? "text-red-600" : "text-blue-600"}">
            ${sosActive ? "🚨 SOS EMERGENCY ACTIVE" : isPhone ? "📱 Phone GPS Active" : "🛰️ Hardware GPS Fix"}
          </div>
          <div class="mt-1"><b>Source:</b> ${state.activeSource.toUpperCase()}</div>
          <div><b>Latitude:</b> ${latitude.toFixed(6)}°</div>
          <div><b>Longitude:</b> ${longitude.toFixed(6)}°</div>
          <div><b>${isPhone ? "Accuracy" : "Satellites"}:</b> ${isPhone ? `±${accuracyMeters ?? 15}m` : satellites}</div>
          <div class="text-[10px] text-gray-500 mt-1">${updatedAt || "Live"}</div>
        </div>
      `;
      markerRef.current.bindPopup(popupContent);

      if (!hasCenteredInitiallyRef.current) {
        map.setView(pos, 16, { animate: true });
        hasCenteredInitiallyRef.current = true;
      }
    }
  }, [state.location, state.trail, state.sos.active, state.activeSource]);

  const handleRecenter = () => {
    if (
      mapInstanceRef.current &&
      state.location.latitude !== null &&
      state.location.longitude !== null &&
      state.location.hasFix
    ) {
      mapInstanceRef.current.setView([state.location.latitude, state.location.longitude], 17, {
        animate: true,
      });
    }
  };

  // SOS Audio siren handler using Web Audio API
  useEffect(() => {
    if (state.sos.active && !state.sos.dismissed && !audioMuted) {
      if (!audioContextRef.current) {
        try {
          const AudioCtx =
            window.AudioContext ||
            (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
          audioContextRef.current = new AudioCtx();
        } catch {
          // Audio blocked
        }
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
        } catch {
          // Ignore oscillator error
        }
      };

      playTone();
      sirenTimerRef.current = window.setInterval(playTone, 800);

      return () => {
        if (sirenTimerRef.current !== null) {
          clearInterval(sirenTimerRef.current);
          sirenTimerRef.current = null;
        }
      };
    }

    if (sirenTimerRef.current !== null) {
      clearInterval(sirenTimerRef.current);
      sirenTimerRef.current = null;
    }
  }, [state.sos.active, state.sos.dismissed, audioMuted]);

  const headerStatusBadge = useMemo(() => {
    if (state.statusEvent === "reconnecting") {
      return {
        color: "text-amber-400 bg-amber-500/10 border-amber-500/30",
        dot: "bg-amber-400 animate-ping",
        badge: "Reconnecting Hardware",
      };
    }
    if (state.activeSource === "hardware") {
      if (!state.location.hasFix) {
        return {
          color: "text-amber-400 bg-amber-500/10 border-amber-500/30",
          dot: "bg-amber-400 animate-ping",
          badge: "Hardware · Searching Fix",
        };
      }
      return {
        color: "text-emerald-400 bg-emerald-500/10 border-emerald-500/30",
        dot: "bg-emerald-400 animate-pulse",
        badge: "Hardware GPS Active",
      };
    }
    return {
      color: "text-blue-400 bg-blue-500/10 border-blue-500/30",
      dot: state.location.hasFix ? "bg-blue-400 animate-pulse" : "bg-amber-400 animate-ping",
      badge: state.location.hasFix ? "Phone Mode · GPS Live" : "Phone Mode · Locating",
    };
  }, [state.statusEvent, state.activeSource, state.location.hasFix]);

  const isHardwareMode = state.activeSource === "hardware";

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
                  Unified Health, Vitals & SOS Tracker
                </h1>
                <Badge
                  variant="outline"
                  className="text-[10px] uppercase tracking-wider text-blue-400 border-blue-500/30 hidden sm:inline-flex"
                >
                  {isHardwareMode ? "Hardware Provider" : "Phone Provider"}
                </Badge>
              </div>
              <p className="text-xs text-slate-400">
                Seamless auto-fallback between Arduino/BLE Hardware & Standalone Phone Sensors
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div
              className={`px-2.5 py-1 rounded-full text-xs font-medium border flex items-center gap-1.5 ${headerStatusBadge.color}`}
            >
              <span className={`h-2 w-2 rounded-full ${headerStatusBadge.dot}`} />
              {headerStatusBadge.badge}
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
        {/* Unified Tracking Source & Hot-Swap Control Bar */}
        <TrackingStatusBar state={state} manager={manager} />

        {/* Ambulance Dispatched Banner */}
        <AnimatePresence>
          {state.sos.ambulanceRequested && !state.sos.active && (
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: -10 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: -10 }}
              className="rounded-2xl border-2 border-amber-500 bg-amber-950/90 text-white p-5 shadow-2xl shadow-amber-950/80 relative overflow-hidden"
            >
              <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="flex items-center gap-4">
                  <div className="p-3 bg-amber-600 rounded-xl shadow-lg">
                    <Ambulance className="h-8 w-8 text-white animate-bounce" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="text-xl sm:text-2xl font-black tracking-wide text-amber-100">
                        AMBULANCE REQUEST DISPATCHED!
                      </h2>
                      <Badge className="bg-amber-600 text-white uppercase text-[11px] font-bold">
                        {isHardwareMode ? "Awaiting Push Button" : "Phone GPS Shared"}
                      </Badge>
                    </div>
                    <p className="text-sm text-amber-200 mt-1">
                      {isHardwareMode
                        ? "Arduino LCD updated. Press physical button on Pin D2 to confirm."
                        : "Operating in Phone Mode — live mobile GPS is active for dispatch."}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void handleResetSystem()}
                    className="border-amber-400/50 bg-amber-900/40 text-amber-100 hover:bg-amber-900/60"
                  >
                    Cancel Request
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* SOS Emergency Alert Banner */}
        <AnimatePresence>
          {state.sos.active && !state.sos.dismissed && (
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
                        EMERGENCY SOS & LIVE LOCATION ACTIVE!
                      </h2>
                      <Badge className="bg-red-600 text-white uppercase text-[11px] font-bold">
                        {state.sos.hardwareButtonPressed ? "Hardware Triggered" : "Phone / App SOS"}
                      </Badge>
                    </div>
                    <p className="text-sm text-red-200 mt-1">
                      Emergency session state is preserved across hardware/phone hot-swaps.
                    </p>
                    {state.location.latitude !== null && state.location.longitude !== null && (
                      <p className="text-xs font-mono text-red-300 mt-1">
                        Coordinates:{" "}
                        <b>
                          {state.location.latitude.toFixed(6)}° N,{" "}
                          {state.location.longitude.toFixed(6)}° E
                        </b>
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
                    {audioMuted ? (
                      <VolumeX className="h-4 w-4 mr-1.5" />
                    ) : (
                      <Volume2 className="h-4 w-4 mr-1.5" />
                    )}
                    {audioMuted ? "Unmute Alarm" : "Mute Siren"}
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => manager.acknowledgeSos()}
                    className="bg-red-600 hover:bg-red-500 text-white font-bold px-4"
                  >
                    Acknowledge Alert
                  </Button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Two-Way SOS Dispatch Action Card */}
        <Card className="bg-gradient-to-r from-red-950/60 via-slate-900/80 to-slate-900/80 border-2 border-red-500/40 p-4 sm:p-5 rounded-2xl shadow-xl flex flex-col md:flex-row items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="p-3 rounded-xl bg-red-600/30 border border-red-500/40 text-red-400">
              <Ambulance className="h-6 w-6" />
            </div>
            <div>
              <h3 className="font-bold text-white text-base">Unified Emergency SOS Dispatch</h3>
              <p className="text-xs text-slate-400">
                Works via external hardware (Arduino/BLE) or standalone directly from Phone Mode.
              </p>
              {dispatchStatusMsg && (
                <p className="text-xs text-amber-300 mt-1 font-mono font-medium">
                  {dispatchStatusMsg}
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto">
            <Button
              onClick={() => void handleRequestAmbulance()}
              disabled={isSendingAmbulanceCmd}
              className="bg-red-600 hover:bg-red-500 text-white font-bold h-11 px-5 shadow-lg shadow-red-900/50 rounded-xl flex-1 md:flex-initial"
            >
              <Ambulance className="h-4 w-4 mr-2" />
              {isSendingAmbulanceCmd ? "Dispatching..." : "Request Ambulance"}
            </Button>
            <Button
              variant="outline"
              onClick={() => void handleTriggerSos()}
              className="border-red-500/50 bg-red-950/50 text-red-200 hover:bg-red-900/60 h-11 rounded-xl font-bold"
            >
              <ShieldAlert className="h-4 w-4 mr-1.5" />
              Trigger SOS
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void handleResetSystem()}
              className="border-slate-700 bg-slate-800/80 text-slate-300 hover:text-white h-11 rounded-xl"
            >
              Reset
            </Button>
          </div>
        </Card>

        {/* 6 Unified GPS Telemetry Metric Cards */}
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">
              Latitude
            </span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100 truncate">
              {state.location.latitude !== null && state.location.hasFix
                ? `${state.location.latitude.toFixed(6)}°`
                : "--"}
            </div>
            <span className="text-[10px] text-slate-500">North / South coordinate</span>
          </Card>

          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">
              Longitude
            </span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100 truncate">
              {state.location.longitude !== null && state.location.hasFix
                ? `${state.location.longitude.toFixed(6)}°`
                : "--"}
            </div>
            <span className="text-[10px] text-slate-500">East / West coordinate</span>
          </Card>

          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
              {isHardwareMode ? "Satellites" : "GPS Accuracy"}
              <Satellite className="h-3 w-3 text-blue-400" />
            </span>
            <div className="mt-1 font-mono text-lg font-bold text-slate-100">
              {isHardwareMode
                ? state.hardware.connected
                  ? `${state.location.satellites} Sats`
                  : "--"
                : state.location.accuracyMeters !== null
                  ? `±${state.location.accuracyMeters} m`
                  : "--"}
            </div>
            <span className="text-[10px] text-slate-500">
              {isHardwareMode ? "NEO-6M tracked" : "Phone GNSS"}
            </span>
          </Card>

          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">
              GPS Fix
            </span>
            <div className="mt-1 flex items-center gap-1.5 text-base font-bold">
              {state.location.hasFix ? (
                <span className="text-emerald-400 flex items-center gap-1 text-sm font-semibold">
                  <CheckCircle2 className="h-4 w-4" />
                  {isHardwareMode ? "3D Fix Active" : "Phone Fix Live"}
                </span>
              ) : (
                <span className="text-amber-400 flex items-center gap-1 text-sm font-semibold">
                  <Crosshair className="h-4 w-4 animate-spin" /> Searching
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">Position lock</span>
          </Card>

          <Card
            className={`p-3.5 rounded-xl border transition-colors ${
              state.sos.active
                ? "bg-red-950/60 border-red-500/60"
                : "bg-slate-900/70 border-slate-800"
            }`}
          >
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider block">
              SOS State
            </span>
            <div className="mt-1 text-base font-bold truncate">
              {state.sos.active ? (
                <span className="text-red-400 flex items-center gap-1 text-sm font-bold animate-pulse">
                  <ShieldAlert className="h-4 w-4" /> ACTIVE
                </span>
              ) : (
                <span className="text-emerald-400 flex items-center gap-1 text-sm font-medium">
                  <ShieldCheck className="h-4 w-4" /> Ready
                </span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">Session emergency state</span>
          </Card>

          <Card className="bg-slate-900/70 border-slate-800 p-3.5 rounded-xl">
            <span className="text-[11px] font-medium text-slate-400 uppercase tracking-wider flex items-center justify-between">
              Active Provider
              {isHardwareMode ? (
                <Usb className="h-3 w-3 text-emerald-400" />
              ) : (
                <Smartphone className="h-3 w-3 text-blue-400" />
              )}
            </span>
            <div className="mt-1 font-mono text-sm font-bold text-slate-200 truncate">
              {isHardwareMode
                ? state.hardware.bleConnected
                  ? state.hardware.bleDeviceName || "BLE"
                  : state.hardware.port
                : "Phone Sensors"}
            </div>
            <span className="text-[10px] text-slate-500">
              {isHardwareMode ? `${state.hardware.baud} baud / BLE` : "Standalone ready"}
            </span>
          </Card>
        </div>

        {/* Live Vitals & Motion Context Panel */}
        <VitalsActivityPanel state={state} manager={manager} />

        {/* Live Interactive Leaflet Map Section */}
        <div className="relative rounded-2xl overflow-hidden border border-slate-800 bg-slate-900 shadow-xl">
          <div className="absolute top-3 left-3 right-3 z-[400] flex flex-wrap items-center justify-between gap-2 pointer-events-none">
            <div className="bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-xl border border-slate-700/60 text-xs shadow-lg pointer-events-auto flex items-center gap-2">
              <Radio
                className={`h-3.5 w-3.5 ${
                  state.location.hasFix ? "text-emerald-400 animate-pulse" : "text-amber-400"
                }`}
              />
              <span className="font-medium text-slate-200">
                {state.location.hasFix &&
                state.location.latitude !== null &&
                state.location.longitude !== null
                  ? `${state.activeSource.toUpperCase()}: ${state.location.latitude.toFixed(5)}°, ${state.location.longitude.toFixed(5)}°`
                  : state.location.address}
              </span>
            </div>

            <div className="flex items-center gap-2 pointer-events-auto">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleRecenter}
                disabled={!state.location.hasFix}
                className="bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700 text-xs h-8 px-2.5 shadow-lg backdrop-blur-md"
              >
                <Compass className="h-3.5 w-3.5 mr-1 text-blue-400" /> Recenter Map
              </Button>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => manager.clearTrail()}
                disabled={state.trail.length === 0}
                className="bg-slate-900/90 hover:bg-slate-800 text-white border border-slate-700 text-xs h-8 px-2.5 shadow-lg backdrop-blur-md"
              >
                <Trash2 className="h-3.5 w-3.5 mr-1 text-slate-400" /> Clear Trail (
                {state.trail.length})
              </Button>
            </div>
          </div>

          <div ref={mapContainerRef} className="w-full h-[450px] sm:h-[520px] z-10" />

          {/* Hardware waiting for satellite fix overlay */}
          {isHardwareMode && !state.location.hasFix && (
            <div className="absolute inset-0 bg-slate-950/60 backdrop-blur-[2px] z-[300] flex flex-col items-center justify-center p-6 text-center pointer-events-none">
              <div className="max-w-md bg-slate-900/95 border border-slate-800 p-6 rounded-2xl shadow-2xl pointer-events-auto">
                <div className="mx-auto w-12 h-12 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center text-amber-400 mb-3">
                  <Satellite className="h-6 w-6 animate-spin" />
                </div>
                <h3 className="text-base font-bold text-white">
                  Waiting for Hardware GPS Satellite Lock
                </h3>
                <p className="text-xs text-slate-400 mt-2 leading-relaxed">
                  External hardware is connected, waiting for GPS fix — or switch to Phone Mode
                  anytime for immediate device tracking.
                </p>
                <div className="mt-4 flex justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void manager.setMode("phone")}
                    className="border-blue-500/40 text-blue-300 text-xs"
                  >
                    <Smartphone className="h-3.5 w-3.5 mr-1.5" /> Switch to Phone Mode
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* Phone waiting for GPS fix overlay */}
          {!isHardwareMode && !state.location.hasFix && (
            <div className="absolute inset-0 bg-slate-950/55 backdrop-blur-[2px] z-[300] flex flex-col items-center justify-center p-6 text-center pointer-events-none">
              <div className="max-w-md bg-slate-900/95 border border-slate-800 p-6 rounded-2xl shadow-2xl pointer-events-auto space-y-3">
                <div className="mx-auto w-12 h-12 rounded-full bg-blue-500/10 border border-blue-500/30 flex items-center justify-center text-blue-400">
                  <Smartphone className="h-6 w-6 animate-pulse" />
                </div>
                <h3 className="text-base font-bold text-white">Phone Mode Active</h3>
                <p className="text-xs text-slate-400 leading-relaxed">
                  {state.location.address}. Grant browser/phone location access to plot your live
                  position, or continue using vitals & SOS standalone.
                </p>
                <Button
                  size="sm"
                  onClick={() => void manager.recalibrateLocation()}
                  className="bg-blue-600 hover:bg-blue-500 text-white text-xs"
                >
                  Acquire Phone GPS
                </Button>
              </div>
            </div>
          )}
        </div>

        {/* Lower Grid: SOS History & Provider Status Log */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card className="bg-slate-900/70 border-slate-800 p-5 rounded-2xl flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-red-400" />
                <h3 className="font-semibold text-sm text-white">
                  SOS Event History (Active Session)
                </h3>
              </div>
              <Badge variant="outline" className="text-xs text-slate-400">
                {state.sosEvents.length} Recorded
              </Badge>
            </div>

            <div className="mt-3 flex-1 overflow-y-auto max-h-[220px] space-y-2 pr-1">
              {state.sosEvents.length === 0 ? (
                <div className="text-center py-8 text-xs text-slate-500">
                  No SOS activations recorded in this session.
                  <p className="mt-1 text-[11px]">
                    Use Trigger SOS or press the Arduino physical button (Pin D2).
                  </p>
                </div>
              ) : (
                state.sosEvents.map((event, idx) => (
                  <div
                    key={event.id}
                    className="flex items-center justify-between p-2.5 rounded-lg bg-red-950/30 border border-red-900/40 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span className="h-2 w-2 rounded-full bg-red-500 animate-ping" />
                      <div>
                        <span className="font-bold text-red-200">
                          SOS #{state.sosEvents.length - idx} ({event.source})
                        </span>
                        <p className="text-[11px] text-slate-400 font-mono">
                          {event.lat !== null && event.lng !== null
                            ? `${event.lat.toFixed(5)}°, ${event.lng.toFixed(5)}°`
                            : "No GPS fix at trigger"}
                        </p>
                      </div>
                    </div>
                    <span className="text-[11px] text-slate-400 font-mono">{event.timestamp}</span>
                  </div>
                ))
              )}
            </div>
          </Card>

          <Card className="bg-slate-900/70 border-slate-800 p-5 rounded-2xl flex flex-col">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <Usb className="h-4 w-4 text-emerald-400" />
                <h3 className="font-semibold text-sm text-white">
                  Provider Status & Hardware Diagnostics
                </h3>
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
                <span className="text-slate-400 block text-[11px]">Hardware Serial / BLE</span>
                <span className="font-mono font-bold text-slate-200 text-sm mt-0.5 block truncate">
                  {state.hardware.connected
                    ? state.hardware.port
                    : state.hardware.bleConnected
                      ? state.hardware.bleDeviceName || "BLE Connected"
                      : "Standby (Fallback Active)"}
                </span>
                <span className="text-[10px] text-slate-500">
                  WS: {state.hardware.wsConnected ? "Connected" : "Polling/Offline"}
                </span>
              </div>

              <div className="bg-slate-950/60 p-3 rounded-lg border border-slate-800">
                <span className="text-slate-400 block text-[11px]">Status Transitions</span>
                <span className="font-mono font-bold text-slate-200 text-sm mt-0.5 block truncate">
                  {state.statusEvent}
                </span>
                <span className="text-[10px] text-slate-500">
                  {state.statusHistory.length} event(s) logged
                </span>
              </div>
            </div>

            <div className="mt-3 max-h-[120px] overflow-y-auto space-y-1.5 pr-1">
              {state.statusHistory.slice(0, 6).map((evt, idx) => (
                <div
                  key={`${evt.timestamp}-${idx}`}
                  className="flex items-center justify-between text-[11px] bg-slate-950/60 border border-slate-800/80 rounded-lg px-2.5 py-1.5"
                >
                  <span className="text-slate-200 truncate mr-2">
                    <span className="font-mono text-blue-400 mr-1.5">[{evt.type}]</span>
                    {evt.message}
                  </span>
                  <span className="text-slate-500 font-mono shrink-0">
                    {new Date(evt.timestamp).toLocaleTimeString()}
                  </span>
                </div>
              ))}
            </div>

            {showTroubleshooting && (
              <motion.div
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: "auto" }}
                className="mt-3 bg-slate-950 p-3.5 rounded-lg border border-slate-800 text-[11px] text-slate-300 space-y-1.5"
              >
                <p className="font-bold text-white text-xs">Troubleshooting Steps:</p>
                <p>
                  1. <b>Hardware disconnected:</b> In Auto mode, the app automatically falls back to
                  Phone Mode without losing your session or SOS history.
                </p>
                <p>
                  2. <b>Serial port busy:</b> Close the Arduino IDE Serial Monitor so the Python
                  backend can read USB Serial at {state.hardware.baud} baud.
                </p>
                <p>
                  3. <b>BLE pairing:</b> Use HTTPS or localhost and click <b>Pair BLE</b> to attach
                  a compatible heart-rate, SpO₂, thermometer, or UART sensor.
                </p>
              </motion.div>
            )}

            <div className="mt-auto pt-4 flex items-center justify-between text-[11px] text-slate-400">
              <span className="flex items-center gap-1.5">
                <AlertTriangle className="h-3 w-3 text-slate-500" />
                Active source: {state.activeSource}
              </span>
              <span>Backend: {API_BASE_URL}</span>
            </div>
          </Card>
        </div>
      </main>
    </div>
  );
}
