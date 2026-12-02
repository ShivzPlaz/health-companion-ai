import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  ArrowLeft,
  Ambulance,
  Phone,
  MessageSquare,
  Navigation,
  Activity,
  User,
  Send,
  Radio,
  ExternalLink,
  Locate,
  Play,
  Pause,
  RotateCcw,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { API_BASE_URL } from "@/lib/api";
import { calculateDistanceMeters, useTrackingManager } from "@/lib/tracking";
import { TrackingStatusBar } from "@/components/tracking/tracking-status-bar";
import type L from "leaflet";

export const Route = createFileRoute("/ambulance-tracking")({
  head: () => ({
    meta: [
      { title: "Ambulance Tracking — Live Hardware & Device GPS" },
      {
        name: "description",
        content:
          "Two-way live ambulance tracking with real-time patient device GPS and driver hardware/phone GPS.",
      },
    ],
  }),
  component: AmbulanceTracking,
});

interface ChatMessage {
  id: string;
  sender: "patient" | "driver";
  text: string;
  time: string;
}

export function AmbulanceTracking() {
  const navigate = useNavigate();
  const { state, manager } = useTrackingManager({ autoStart: true });

  // Active View Tab: "patient" (Booked Person) or "driver" (Driver Console)
  const [activeTab, setActiveTab] = useState<"patient" | "driver">("patient");

  // Flow State
  const [isDriverAccepted, setIsDriverAccepted] = useState<boolean>(false);
  const [timelineStep, setTimelineStep] = useState<number>(2);
  const [computedDistance, setComputedDistance] = useState<string>("820 m");
  const [computedEta, setComputedEta] = useState<string>("3 min");

  // 1. Booked Person's Device Live Location (sourced from unified TrackingManager)
  const patientLoc = {
    lat: state.patientLocation.latitude ?? 13.0135,
    lng: state.patientLocation.longitude ?? 77.4985,
    accuracy: state.patientLocation.accuracyMeters ?? 12,
    address: state.patientLocation.address || "Acquiring your device's live GPS...",
    isLiveDevice: state.patientLocation.hasFix,
  };

  // 2. Ambulance Location (Hardware GPS when connected, or standby reference)
  const ambLat = state.ambulanceLocation.latitude ?? state.hardware.rawLatitude ?? 13.008926;
  const ambLng = state.ambulanceLocation.longitude ?? state.hardware.rawLongitude ?? 77.492362;
  const ambSatellites = state.hardware.connected ? state.hardware.rawSatellites || 11 : 0;

  // 3. Live Driver Approach State (Ambulance driving closer to patient)
  const [isApproaching, setIsApproaching] = useState<boolean>(true);
  const [simulatedAmbPos, setSimulatedAmbPos] = useState<{ lat: number; lng: number } | null>(null);

  // 4. Editable Driver Chat Column State
  const [isChatOpen, setIsChatOpen] = useState<boolean>(false);
  const [chatInput, setChatInput] = useState<string>("");
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: "1",
      sender: "driver",
      text: "Hello! I am Driver Rajesh Kumar. I have accepted your ambulance request and am navigating to your live location.",
      time: "Just now",
    },
  ]);

  // Map Refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const leafletRef = useRef<typeof L | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);
  const patientMarkerRef = useRef<L.Marker | null>(null);
  const patientCircleRef = useRef<L.Circle | null>(null);
  const ambMarkerRef = useRef<L.Marker | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // Sync driver acceptance from unified TrackingManager SOS state
  useEffect(() => {
    if (state.sos.driverAccepted || state.sos.hardwareButtonPressed || state.sos.active) {
      setIsDriverAccepted(true);
      setTimelineStep((prev) => (prev < 3 ? 3 : prev));
    }
  }, [state.sos.driverAccepted, state.sos.hardwareButtonPressed, state.sos.active]);

  // ── Live Driver Approaching Simulation towards Patient's Device ──
  useEffect(() => {
    if (!isDriverAccepted || !isApproaching) return;

    const interval = setInterval(() => {
      setSimulatedAmbPos((prev) => {
        const cLat = prev?.lat ?? ambLat;
        const cLng = prev?.lng ?? ambLng;
        const pLat = patientLoc.lat;
        const pLng = patientLoc.lng;

        const dist = calculateDistanceMeters(cLat, cLng, pLat, pLng);
        if (dist <= 40) {
          setTimelineStep(5);
          return { lat: pLat, lng: pLng };
        }

        const step = 0.05;
        return {
          lat: cLat + (pLat - cLat) * step,
          lng: cLng + (pLng - cLng) * step,
        };
      });
    }, 2500);

    return () => clearInterval(interval);
  }, [isDriverAccepted, isApproaching, patientLoc.lat, patientLoc.lng, ambLat, ambLng]);

  // ── FEATURE D: Initialize Leaflet Map ONCE on Mount (Rock Solid!) ──
  useEffect(() => {
    if (typeof window === "undefined" || !mapContainerRef.current) return;
    if (mapInstanceRef.current) return;

    let isMounted = true;

    import("leaflet").then((leafletModule) => {
      if (!isMounted || !mapContainerRef.current || mapInstanceRef.current) return;
      const L = (leafletModule.default || leafletModule) as typeof import("leaflet");
      leafletRef.current = L;

      // Fix marker asset paths
      delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
        iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
        shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
      });

      const initAmbLat = ambLat;
      const initAmbLng = ambLng;
      const pLat = patientLoc.lat;
      const pLng = patientLoc.lng;

      const map = L.map(mapContainerRef.current, {
        center: [(initAmbLat + pLat) / 2, (initAmbLng + pLng) / 2],
        zoom: 15,
        zoomControl: true,
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);

      // 1. Patient Marker (Booked Person's Live Device)
      const patientIcon = L.divIcon({
        html: `<div class="relative flex flex-col items-center">
                 <div class="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-blue-400 animate-ping"></div>
                 <div class="h-10 w-10 rounded-full bg-blue-600 border-2 border-white shadow-2xl flex items-center justify-center text-white">
                   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>
                 </div>
                 <div class="bg-blue-950/95 text-blue-200 text-[10px] font-bold px-2 py-0.5 rounded shadow mt-1 border border-blue-400/50 whitespace-nowrap">
                   Patient (Live Device)
                 </div>
               </div>`,
        className: "custom-patient-pin",
        iconSize: [40, 52],
        iconAnchor: [20, 26],
      });

      const patientMarker = L.marker([pLat, pLng], { icon: patientIcon })
        .addTo(map)
        .bindPopup(
          `<b>Patient Pickup Location (Live Device)</b><br>Lat: ${pLat.toFixed(6)}<br>Lng: ${pLng.toFixed(6)}`,
        );

      // Patient Accuracy Radius Circle
      const patientCircle = L.circle([pLat, pLng], {
        radius: patientLoc.accuracy || 20,
        color: "#3b82f6",
        fillColor: "#3b82f6",
        fillOpacity: 0.15,
        weight: 1.5,
      }).addTo(map);

      // 2. Ambulance Marker (Driver's Hardware GPS)
      const ambIcon = L.divIcon({
        html: `<div class="relative flex flex-col items-center">
                 <div class="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-red-500 animate-ping"></div>
                 <div class="h-10 w-10 rounded-xl bg-red-600 border-2 border-white shadow-2xl flex items-center justify-center text-white">
                   <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2"><path d="M10 17h4V5H2v12h3m11 0h4v-7l-3-4h-5v11h4Z"/><circle cx="7.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/></svg>
                 </div>
                 <div class="bg-red-950/95 text-red-200 text-[10px] font-bold px-2 py-0.5 rounded shadow mt-1 border border-red-400/50 whitespace-nowrap">
                   Ambulance (Hardware)
                 </div>
               </div>`,
        className: "custom-amb-pin",
        iconSize: [42, 54],
        iconAnchor: [21, 27],
      });

      const ambMarker = L.marker([initAmbLat, initAmbLng], { icon: ambIcon })
        .addTo(map)
        .bindPopup(`<b>Ambulance (Driver Rajesh Kumar)</b><br>Live unified tracking channel.`);

      // 3. Dynamic Dashed Route Line connecting Ambulance to Patient
      const routeLine = L.polyline(
        [
          [initAmbLat, initAmbLng],
          [pLat, pLng],
        ],
        {
          color: "#ef4444",
          weight: 4,
          dashArray: "8, 10",
          opacity: 0.85,
        },
      ).addTo(map);

      map.fitBounds(L.latLngBounds([initAmbLat, initAmbLng], [pLat, pLng]), { padding: [60, 60] });

      mapInstanceRef.current = map;
      patientMarkerRef.current = patientMarker;
      patientCircleRef.current = patientCircle;
      ambMarkerRef.current = ambMarker;
      routeLineRef.current = routeLine;
    });

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, []);

  // ── FEATURE E: Update Map Markers & Live Convergence ──
  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map) return;

    const currentAmbLat = simulatedAmbPos?.lat ?? ambLat;
    const currentAmbLng = simulatedAmbPos?.lng ?? ambLng;
    const pLat = patientLoc.lat;
    const pLng = patientLoc.lng;

    // Update Ambulance Marker
    if (ambMarkerRef.current) {
      ambMarkerRef.current.setLatLng([currentAmbLat, currentAmbLng]);
    }
    // Update Patient Marker & Accuracy Circle
    if (patientMarkerRef.current) {
      patientMarkerRef.current.setLatLng([pLat, pLng]);
    }
    if (patientCircleRef.current) {
      patientCircleRef.current.setLatLng([pLat, pLng]);
      patientCircleRef.current.setRadius(patientLoc.accuracy || 20);
    }
    // Update Route Line
    if (routeLineRef.current) {
      routeLineRef.current.setLatLngs([
        [currentAmbLat, currentAmbLng],
        [pLat, pLng],
      ]);
    }

    // Dynamic Distance & ETA Calculation
    const distMeters = calculateDistanceMeters(currentAmbLat, currentAmbLng, pLat, pLng);
    if (distMeters <= 35) {
      setComputedDistance("Arrived");
      setComputedEta("At Pickup Spot");
    } else if (distMeters >= 1000) {
      setComputedDistance(`${(distMeters / 1000).toFixed(1)} km`);
      setComputedEta(`${Math.max(1, Math.round(distMeters / 350))} min`);
    } else {
      setComputedDistance(`${Math.round(distMeters)} m`);
      setComputedEta(`${Math.max(1, Math.round(distMeters / 300))} min`);
    }

    map.invalidateSize();
  }, [ambLat, ambLng, simulatedAmbPos, patientLoc.lat, patientLoc.lng, patientLoc.accuracy]);

  // Recenter / fit bounds when driver accepts
  useEffect(() => {
    if (isDriverAccepted && mapInstanceRef.current && leafletRef.current) {
      setTimeout(() => {
        if (mapInstanceRef.current && leafletRef.current) {
          mapInstanceRef.current.invalidateSize();
          const currentAmbLat = simulatedAmbPos?.lat ?? ambLat;
          const currentAmbLng = simulatedAmbPos?.lng ?? ambLng;
          mapInstanceRef.current.fitBounds(
            leafletRef.current.latLngBounds(
              [currentAmbLat, currentAmbLng],
              [patientLoc.lat, patientLoc.lng],
            ),
            { padding: [70, 70] },
          );
        }
      }, 100);
    }
  }, [isDriverAccepted]);

  // ── FEATURE F: Editable Driver Messaging ──
  const handleSendMessage = async (textToSend?: string) => {
    const msgText = (textToSend || chatInput).trim();
    if (!msgText) return;

    const newMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: activeTab === "driver" ? "driver" : "patient",
      text: msgText,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setMessages((prev) => [...prev, newMsg]);
    setChatInput("");

    // Auto scroll chat
    setTimeout(() => {
      if (chatScrollRef.current) {
        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
      }
    }, 50);

    // Persist to backend
    try {
      await fetch(`${API_BASE_URL}/api/ambulance/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sender: newMsg.sender, text: msgText }),
      });
    } catch {
      // Backend message persistence is best-effort
    }

    // Driver automatic realistic response if sent by patient
    if (activeTab === "patient") {
      setTimeout(() => {
        const replies = [
          "Understood! I see your live GPS pin on my console. Navigating directly to you.",
          "Received! The siren is on, ETA is under 2 minutes.",
          "Noted! Our paramedic team is prepped with medical equipment.",
          "Copy that! I will pull up right in front of the location.",
        ];
        const randomReply = replies[Math.floor(Math.random() * replies.length)];
        const driverReply: ChatMessage = {
          id: (Date.now() + 1).toString(),
          sender: "driver",
          text: randomReply,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        };
        setMessages((prev) => [...prev, driverReply]);
        setTimeout(() => {
          if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
          }
        }, 50);
      }, 2000);
    }
  };

  const quickMessagePresets = [
    "🚪 I am waiting outside the main entrance",
    "♿ Stretcher / wheelchair required",
    "📍 Beside the green landmark gate",
    "⚠️ Patient is breathing heavily, please hurry",
  ];

  // Google Maps navigation link for driver
  const driverNavUrl = `https://www.google.com/maps/dir/?api=1&origin=${simulatedAmbPos?.lat ?? ambLat},${simulatedAmbPos?.lng ?? ambLng}&destination=${patientLoc.lat},${patientLoc.lng}&travelmode=driving`;

  return (
    <div className="min-h-screen bg-slate-950 text-white font-sans flex flex-col">
      {/* Top Header Bar */}
      <header className="sticky top-0 z-50 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-4 py-3 flex flex-wrap items-center justify-between gap-2 shadow-sm">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate({ to: "/emergency" })}
            className="text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="font-bold text-sm sm:text-base text-white flex items-center gap-2">
              <span>Live Emergency Ambulance Dispatch & Tracking</span>
              <Badge className="bg-red-600 text-white text-[10px] hidden sm:inline-flex">
                Two-Way Live
              </Badge>
            </h1>
            <p className="text-xs text-slate-400">
              {state.hardware.connected
                ? `Hardware Serial: ${state.hardware.port} (${state.hardware.baud} baud) · ${ambSatellites} Sats Locked`
                : `Unified Tracking (${state.statusEvent}) · ${state.statusMessage}`}
            </p>
          </div>
        </div>

        {/* View Switcher: Booked Person View vs Driver Console */}
        <div className="flex flex-wrap items-center gap-2">
          <TrackingStatusBar state={state} manager={manager} compact />
          <div className="bg-slate-800 p-1 rounded-xl border border-slate-700 hidden sm:flex">
            <button
              onClick={() => setActiveTab("patient")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                activeTab === "patient"
                  ? "bg-red-600 text-white shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Booked Person View
            </button>
            <button
              onClick={() => setActiveTab("driver")}
              className={`px-3 py-1 rounded-lg text-xs font-bold transition-all ${
                activeTab === "driver"
                  ? "bg-blue-600 text-white shadow"
                  : "text-slate-400 hover:text-white"
              }`}
            >
              Driver Navigation Console
            </button>
          </div>

          {isDriverAccepted ? (
            <Badge className="bg-emerald-600 text-white text-xs font-bold px-3 py-1 flex items-center gap-1.5">
              <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
              Driver Accepted · Live En Route
            </Badge>
          ) : (
            <Badge className="bg-amber-600 text-white text-xs font-bold px-3 py-1 animate-pulse">
              Awaiting Driver Push Button
            </Badge>
          )}
        </div>
      </header>

      {/* Main Interactive Grid */}
      <div className="flex-1 overflow-hidden flex flex-col lg:flex-row">
        {/* Left Side: Real OpenStreetMap Leaflet Map */}
        <div className="flex-1 relative bg-slate-900 min-h-[480px] lg:min-h-full flex flex-col">
          {/* THE REAL LEAFLET MAP ELEMENT */}
          <div
            ref={mapContainerRef}
            className="w-full flex-1 min-h-[480px] h-full z-10"
            style={{ minHeight: "480px" }}
          />

          {/* Floating Live Telemetry Cards on Map */}
          {isDriverAccepted && (
            <div className="absolute top-4 left-4 right-4 z-[400] flex flex-wrap items-center justify-between gap-3 pointer-events-none">
              {/* Patient Device Live GPS Pill */}
              <div className="bg-slate-900/95 backdrop-blur-md border border-blue-500/50 px-3.5 py-2 rounded-xl shadow-xl pointer-events-auto flex items-center gap-2.5">
                <div className="h-3 w-3 rounded-full bg-blue-500 animate-pulse shrink-0" />
                <div className="text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-blue-300">BOOKED PERSON (DEVICE LIVE GPS)</span>
                    <Badge className="bg-blue-600 text-[9px] text-white px-1">LIVE DEVICE</Badge>
                  </div>
                  <span className="font-mono text-slate-300 text-[11px]">
                    {patientLoc.lat.toFixed(5)}° N, {patientLoc.lng.toFixed(5)}° E (±
                    {patientLoc.accuracy}m)
                  </span>
                </div>
              </div>

              {/* Ambulance Hardware GPS Pill */}
              <div className="bg-slate-900/95 backdrop-blur-md border border-red-500/50 px-3.5 py-2 rounded-xl shadow-xl pointer-events-auto flex items-center gap-2.5">
                <div className="h-3 w-3 rounded-full bg-red-500 animate-ping shrink-0" />
                <div className="text-xs">
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-red-300">AMBULANCE (HARDWARE GPS)</span>
                    <Badge className="bg-red-600 text-[9px] text-white px-1">LIVE</Badge>
                  </div>
                  <span className="font-mono text-emerald-400 text-[11px]">
                    {(simulatedAmbPos?.lat ?? ambLat).toFixed(5)}° N,{" "}
                    {(simulatedAmbPos?.lng ?? ambLng).toFixed(5)}° E ({ambSatellites || "--"} Sats)
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Live Driving Simulation Bar at Bottom of Map */}
          {isDriverAccepted && (
            <div className="absolute bottom-4 left-4 right-4 z-[400] bg-slate-900/95 backdrop-blur-md border border-slate-700 p-2.5 rounded-xl shadow-2xl flex items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2">
                <Ambulance className="h-4 w-4 text-red-400 animate-pulse" />
                <span className="font-medium text-slate-200">
                  Ambulance is approaching patient:{" "}
                  <b className="text-red-400 font-mono">{computedDistance}</b> ({computedEta})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setIsApproaching(!isApproaching)}
                  className="h-7 text-xs border-slate-700 bg-slate-800 text-slate-200"
                >
                  {isApproaching ? (
                    <Pause className="h-3 w-3 mr-1" />
                  ) : (
                    <Play className="h-3 w-3 mr-1" />
                  )}
                  {isApproaching ? "Pause Movement" : "Resume Movement"}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSimulatedAmbPos(null);
                    setTimelineStep(3);
                  }}
                  className="h-7 text-xs border-slate-700 bg-slate-800 text-slate-200"
                >
                  <RotateCcw className="h-3 w-3 mr-1" /> Reset Distance
                </Button>
              </div>
            </div>
          )}

          {/* STANDBY OVERLAY: Visible ONLY before driver presses the hardware button */}
          <AnimatePresence>
            {!isDriverAccepted && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                className="absolute inset-0 z-[500] bg-slate-950/90 backdrop-blur-md flex items-center justify-center p-6"
              >
                <div className="max-w-lg w-full text-center p-6 sm:p-8 rounded-3xl bg-slate-900/95 border-2 border-amber-500/60 shadow-2xl space-y-5">
                  <div className="mx-auto w-20 h-20 rounded-2xl bg-amber-500/20 border border-amber-500/40 flex items-center justify-center text-amber-400 shadow-xl">
                    <Ambulance className="h-10 w-10 animate-bounce" />
                  </div>

                  <div>
                    <Badge className="bg-amber-500/20 text-amber-300 border border-amber-500/40 uppercase tracking-widest text-[11px] px-3 py-1 mb-2">
                      Booking Dispatched to Ambulance
                    </Badge>
                    <h2 className="text-xl sm:text-2xl font-black text-white">
                      Waiting for Driver to Accept Ride
                    </h2>
                    <p className="text-xs sm:text-sm text-slate-300 mt-1.5">
                      Your live device GPS coordinates were transmitted to Driver Rajesh Kumar's
                      Arduino hardware in the ambulance.
                    </p>
                  </div>

                  {/* Hardware 16x2 LCD Simulation Box */}
                  <div className="bg-black/80 border border-emerald-500/40 rounded-xl p-3.5 max-w-xs mx-auto text-left font-mono">
                    <div className="text-[10px] text-emerald-400/70 uppercase tracking-wider mb-1">
                      Driver's Arduino 16×2 LCD Screen
                    </div>
                    <div className="text-emerald-400 text-xs font-bold tracking-widest bg-emerald-950/40 p-2 rounded border border-emerald-800/40">
                      <div>NEW EMERGENCY!</div>
                      <div className="text-emerald-300">PRESS BTN:ACCEPT</div>
                    </div>
                  </div>

                  <div className="p-3.5 rounded-xl bg-amber-950/60 border border-amber-500/30 text-amber-200 text-xs text-left space-y-1">
                    <p className="font-bold text-amber-100 flex items-center gap-1.5">
                      <Radio className="h-3.5 w-3.5 animate-pulse text-amber-400" />
                      Driver Action Required:
                    </p>
                    <p>
                      👉 <b>The driver must press the physical push button on Pin D2</b> on the
                      Arduino to accept the booking and stream their live GPS location.
                    </p>
                  </div>

                  <div className="pt-2">
                    <Button
                      size="sm"
                      onClick={() => setIsDriverAccepted(true)}
                      className="bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs"
                    >
                      (Click to Simulate Driver Push Button)
                    </Button>
                  </div>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {/* Right Side: Tabbed Sidebar */}
        <div className="w-full lg:w-[420px] bg-slate-900 border-t lg:border-t-0 lg:border-l border-slate-800 flex flex-col h-[50vh] lg:h-full overflow-y-auto p-4 space-y-4">
          {/* Mobile Tab Switcher */}
          <div className="flex sm:hidden bg-slate-800 p-1 rounded-xl border border-slate-700">
            <button
              onClick={() => setActiveTab("patient")}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold ${
                activeTab === "patient" ? "bg-red-600 text-white" : "text-slate-400"
              }`}
            >
              Booked Person
            </button>
            <button
              onClick={() => setActiveTab("driver")}
              className={`flex-1 py-1.5 rounded-lg text-xs font-bold ${
                activeTab === "driver" ? "bg-blue-600 text-white" : "text-slate-400"
              }`}
            >
              Driver Console
            </button>
          </div>

          {activeTab === "patient" ? (
            /* TAB 1: BOOKED PERSON VIEW */
            <div className="space-y-4">
              {/* ETA & Distance Card */}
              <Card className="p-4 bg-slate-950/80 border-slate-800 shadow-sm">
                <div className="flex justify-between items-start mb-2">
                  <div className="flex items-center gap-2">
                    <div
                      className={`w-2.5 h-2.5 rounded-full ${
                        isDriverAccepted
                          ? "bg-emerald-500 animate-pulse"
                          : "bg-amber-500 animate-ping"
                      }`}
                    />
                    <span className="font-bold text-sm text-white">
                      {isDriverAccepted ? "Ambulance En Route" : "Awaiting Driver Accept"}
                    </span>
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-black text-red-500">
                      {isDriverAccepted ? computedEta : "--"}
                    </div>
                    <div className="text-xs text-slate-400 font-mono">
                      {isDriverAccepted ? computedDistance : "--"} away
                    </div>
                  </div>
                </div>

                <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden mt-3">
                  <motion.div
                    initial={{ width: "15%" }}
                    animate={{
                      width: isDriverAccepted
                        ? computedDistance === "Arrived"
                          ? "100%"
                          : "75%"
                        : "20%",
                    }}
                    transition={{ duration: 1 }}
                    className={`h-full ${
                      computedDistance === "Arrived"
                        ? "bg-emerald-400"
                        : isDriverAccepted
                          ? "bg-emerald-500"
                          : "bg-amber-500"
                    } rounded-full`}
                  />
                </div>
              </Card>

              {/* Patient Live Device Status Card */}
              <Card className="p-3 bg-blue-950/30 border border-blue-500/30 text-xs flex items-center justify-between">
                <div className="flex items-center gap-2 text-blue-300">
                  <Locate className="h-4 w-4 animate-spin text-blue-400" />
                  <div>
                    <span className="font-bold block text-white">Your Device Location</span>
                    <span className="text-[11px] text-blue-300 font-mono">
                      {patientLoc.lat.toFixed(5)}°, {patientLoc.lng.toFixed(5)}° (±
                      {patientLoc.accuracy}m)
                    </span>
                  </div>
                </div>
                <Badge className="bg-blue-600 text-white text-[10px]">Continuous GPS</Badge>
              </Card>

              {/* Driver Details Card with EDITABLE Message Button */}
              <Card className="p-4 bg-slate-950/80 border-slate-800 shadow-sm">
                <div className="flex gap-3.5 items-center">
                  <div className="w-12 h-12 rounded-full bg-slate-800 flex items-center justify-center shrink-0 border border-slate-700">
                    <User className="h-6 w-6 text-slate-400" />
                  </div>
                  <div className="flex-1">
                    <h3 className="font-bold text-sm text-white">Rajesh Kumar (Driver)</h3>
                    <p className="text-xs text-slate-400">
                      Apollo Emergency Fleet · Unit #AMB-8821
                    </p>
                    <Badge
                      variant="outline"
                      className="font-mono text-[10px] text-slate-300 border-slate-700 mt-1"
                    >
                      KA-01-AB-1234
                    </Badge>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-3.5">
                  <Button className="w-full bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-xs h-9">
                    <Phone className="mr-1.5 h-3.5 w-3.5" /> Call Driver
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => setIsChatOpen(!isChatOpen)}
                    className={`w-full font-semibold text-xs h-9 border-slate-700 ${
                      isChatOpen
                        ? "bg-red-600 text-white border-red-500"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    <MessageSquare className="mr-1.5 h-3.5 w-3.5" />
                    {isChatOpen ? "Close Chat" : "Message Driver"}
                  </Button>
                </div>
              </Card>

              {/* ── FEATURE G: EDITABLE DRIVER MESSAGING COLUMN / BOX ── */}
              <AnimatePresence>
                {isChatOpen && (
                  <motion.div
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: "auto" }}
                    exit={{ opacity: 0, height: 0 }}
                    className="overflow-hidden"
                  >
                    <Card className="p-3.5 bg-slate-950 border-2 border-red-500/40 rounded-2xl shadow-xl space-y-3">
                      <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                        <div className="flex items-center gap-2">
                          <MessageSquare className="h-4 w-4 text-red-400" />
                          <h4 className="font-bold text-xs text-white">Live Chat with Driver</h4>
                        </div>
                        <span className="text-[10px] text-emerald-400 font-medium">
                          ● Driver Online
                        </span>
                      </div>

                      {/* Chat Bubbles Scroll Window */}
                      <div
                        ref={chatScrollRef}
                        className="max-h-48 overflow-y-auto space-y-2 p-2 bg-slate-900/60 rounded-xl border border-slate-800 text-xs"
                      >
                        {messages.map((m) => (
                          <div
                            key={m.id}
                            className={`flex flex-col ${m.sender === "patient" ? "items-end" : "items-start"}`}
                          >
                            <div
                              className={`p-2.5 rounded-2xl max-w-[85%] text-xs ${
                                m.sender === "patient"
                                  ? "bg-red-600 text-white rounded-br-none"
                                  : "bg-slate-800 text-slate-200 border border-slate-700 rounded-bl-none"
                              }`}
                            >
                              <div className="font-semibold text-[10px] opacity-75 mb-0.5">
                                {m.sender === "patient" ? "You (Booked Person)" : "Driver Rajesh"}
                              </div>
                              <p className="leading-relaxed">{m.text}</p>
                            </div>
                            <span className="text-[9px] text-slate-500 mt-0.5 px-1">{m.time}</span>
                          </div>
                        ))}
                      </div>

                      {/* Quick Chips (Preset Messages) */}
                      <div className="space-y-1">
                        <span className="text-[10px] text-slate-400 block font-medium">
                          Quick Presets:
                        </span>
                        <div className="flex flex-wrap gap-1">
                          {quickMessagePresets.map((chip, i) => (
                            <button
                              key={i}
                              onClick={() => handleSendMessage(chip)}
                              className="text-[10px] bg-slate-800/80 hover:bg-slate-700 text-slate-300 px-2 py-1 rounded-md border border-slate-700 text-left transition-all"
                            >
                              {chip}
                            </button>
                          ))}
                        </div>
                      </div>

                      {/* Editable Text Input Column */}
                      <div className="flex gap-2 pt-1">
                        <Input
                          value={chatInput}
                          onChange={(e) => setChatInput(e.target.value)}
                          onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
                          placeholder="Type custom message to driver..."
                          className="h-9 text-xs bg-slate-900 border-slate-700 text-white focus-visible:ring-red-500"
                        />
                        <Button
                          size="sm"
                          onClick={() => handleSendMessage()}
                          className="h-9 px-3 bg-red-600 hover:bg-red-500 text-white shrink-0 font-bold"
                        >
                          <Send className="h-3.5 w-3.5 mr-1" /> Send
                        </Button>
                      </div>
                    </Card>
                  </motion.div>
                )}
              </AnimatePresence>

              {/* Destination Hospital */}
              <Card className="p-3.5 bg-slate-950/80 border-slate-800 flex items-start gap-3">
                <div className="w-9 h-9 rounded-xl bg-blue-900/30 border border-blue-500/30 flex items-center justify-center shrink-0">
                  <Activity className="h-4 w-4 text-blue-400" />
                </div>
                <div className="flex-1">
                  <h3 className="font-bold text-xs text-white">Apollo Emergency Hospital</h3>
                  <p className="text-[11px] text-slate-400">
                    Level 1 Trauma Center · 12 ICU Beds Ready
                  </p>
                </div>
              </Card>
            </div>
          ) : (
            /* TAB 2: DRIVER NAVIGATION CONSOLE (Shows the driver where the booked person is!) */
            <div className="space-y-4">
              <Card className="p-4 bg-blue-950/40 border-2 border-blue-500/40 shadow-sm space-y-3">
                <div className="flex items-center gap-2 text-blue-300">
                  <Navigation className="h-5 w-5 text-blue-400 animate-pulse" />
                  <h3 className="font-bold text-sm text-white">Driver Navigation Console</h3>
                </div>

                <div className="bg-black/50 p-3 rounded-xl border border-blue-900/60 space-y-1">
                  <div className="text-[10px] text-slate-400 uppercase tracking-wider">
                    Booked Person's Location
                  </div>
                  <div className="text-xs font-bold text-white">{patientLoc.address}</div>
                  <div className="font-mono text-emerald-400 text-xs mt-1">
                    Lat: {patientLoc.lat.toFixed(6)}° · Lng: {patientLoc.lng.toFixed(6)}°
                  </div>
                </div>

                <div className="space-y-2 pt-1 text-xs text-slate-300">
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900/80">
                    <span className="text-slate-400">Remaining Distance:</span>
                    <span className="font-mono font-bold text-white">{computedDistance}</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900/80">
                    <span className="text-slate-400">Estimated Drive Time:</span>
                    <span className="font-mono font-bold text-amber-300">{computedEta}</span>
                  </div>
                  <div className="flex items-center justify-between p-2 rounded-lg bg-slate-900/80">
                    <span className="text-slate-400">
                      Ambulance GPS ({state.hardware.connected ? "Hardware" : "Fallback"}):
                    </span>
                    <span className="font-mono text-emerald-400">
                      {(simulatedAmbPos?.lat ?? ambLat).toFixed(5)}°,{" "}
                      {(simulatedAmbPos?.lng ?? ambLng).toFixed(5)}°
                    </span>
                  </div>
                </div>

                {/* Open Turn-by-Turn in Google Maps Navigation Button */}
                <a
                  href={driverNavUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs h-10 px-4 rounded-xl shadow-lg transition-all"
                >
                  <ExternalLink className="h-4 w-4" /> Open Turn-by-Turn in Google Maps
                </a>
              </Card>

              {/* Driver Chat Console Section */}
              <Card className="p-3.5 bg-slate-950 border border-slate-800 rounded-xl space-y-2">
                <div className="flex items-center justify-between">
                  <h4 className="font-bold text-xs text-white">Driver Reply Console</h4>
                  <span className="text-[10px] text-slate-400">Messages with Patient</span>
                </div>
                <div className="flex gap-2">
                  <Input
                    value={chatInput}
                    onChange={(e) => setChatInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
                    placeholder="Reply to patient as Driver..."
                    className="h-8 text-xs bg-slate-900 border-slate-700 text-white"
                  />
                  <Button
                    size="sm"
                    onClick={() => handleSendMessage()}
                    className="h-8 px-3 bg-blue-600 text-white text-xs"
                  >
                    Send
                  </Button>
                </div>
              </Card>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
