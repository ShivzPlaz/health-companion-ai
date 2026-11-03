import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef, useMemo } from "react";
import {
  ArrowLeft,
  Phone,
  MessageSquare,
  Navigation,
  Activity,
  Clock,
  ShieldPlus,
  Users,
  AlertCircle,
  MapPin,
  Radio,
  RefreshCw,
  Search,
  CheckCircle2,
  ExternalLink,
  Map as MapIcon,
  LayoutGrid,
  Ambulance,
  HeartPulse,
  Send,
  X,
  Sparkles,
  PhoneCall,
  Copy,
  Check,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { API_BASE_URL } from "@/lib/api";
import type L from "leaflet";

export const Route = createFileRoute("/hospital-helpline")({
  head: () => ({
    meta: [
      { title: "Emergency Hospital Helpline — Live Proximity Triage" },
      {
        name: "description",
        content:
          "Suggests nearest emergency hospital desks in real-time based on your booking device's live GPS location.",
      },
    ],
  }),
  component: HospitalHelpline,
});

interface Hospital {
  id: string;
  name: string;
  lat: number;
  lng: number;
  phone: string;
  emergency_phone: string;
  address: string;
  specialties: string[];
  doctors: number;
  beds: number;
  status: "Available" | "High Traffic";
  distance_km?: number;
  distance?: string;
  wait?: string;
}

interface ChatMessage {
  id: string;
  sender: "user" | "hospital";
  text: string;
  time: string;
}

const DEFAULT_HOSPITALS: Hospital[] = [
  {
    id: "apollo",
    name: "Apollo Hospital",
    lat: 12.9904,
    lng: 77.5746,
    phone: "+91 80 2630 4050",
    emergency_phone: "1066",
    address: "1, Old Trunk Rd, Sheshadripuram, Bengaluru",
    specialties: ["Cardiology", "Trauma", "Neurology"],
    doctors: 12,
    beds: 15,
    status: "Available",
  },
  {
    id: "manipal",
    name: "Manipal Hospital",
    lat: 13.0163,
    lng: 77.5704,
    phone: "+91 80 2502 4444",
    emergency_phone: "080-25023333",
    address: "8th Main Rd, Malleshwaram, Bengaluru",
    specialties: ["Orthopedics", "Pediatrics", "General"],
    doctors: 8,
    beds: 5,
    status: "Available",
  },
  {
    id: "fortis",
    name: "Fortis Hospital",
    lat: 12.9868,
    lng: 77.5997,
    phone: "+91 80 6621 4444",
    emergency_phone: "105711",
    address: "Cunningham Road, Vasanth Nagar, Bengaluru",
    specialties: ["Oncology", "Trauma", "Burns"],
    doctors: 15,
    beds: 2,
    status: "High Traffic",
  },
  {
    id: "narayana",
    name: "Narayana Health",
    lat: 12.9121,
    lng: 77.6446,
    phone: "+91 80 7122 2222",
    emergency_phone: "080-67506800",
    address: "HSR Layout & Health City, Bengaluru",
    specialties: ["Cardiac", "Neurology"],
    doctors: 20,
    beds: 22,
    status: "Available",
  },
  {
    id: "aster_cmi",
    name: "Aster CMI Hospital",
    lat: 13.0538,
    lng: 77.5925,
    phone: "+91 80 4342 0100",
    emergency_phone: "080-43420101",
    address: "No. 43/2, New Airport Road, NH 44, Sahakar Nagar, Bengaluru",
    specialties: ["Neurology", "Cardiology", "Emergency Medicine"],
    doctors: 14,
    beds: 9,
    status: "Available",
  },
  {
    id: "columbia_asia",
    name: "Columbia Asia Hospital",
    lat: 13.0142,
    lng: 77.5539,
    phone: "+91 80 3989 8969",
    emergency_phone: "080-39898966",
    address: "Brigade Gateway, 26/4, Malleswaram West, Bengaluru",
    specialties: ["Cardiology", "Critical Care", "Gastroenterology"],
    doctors: 11,
    beds: 8,
    status: "Available",
  },
];

// Haversine distance in kilometers
function calculateHaversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

function HospitalHelpline() {
  const navigate = useNavigate();

  // 1. Device Live Location (Booking Device as primary source)
  const [deviceLocation, setDeviceLocation] = useState<{
    lat: number;
    lng: number;
    accuracy: number;
    address: string;
    isLive: boolean;
    isLocating: boolean;
  }>(() => {
    let savedLat = 13.0135;
    let savedLng = 77.4985;
    let savedAcc = 15;
    let savedAddr = "Acquiring live GPS from your device...";
    if (typeof window !== "undefined") {
      try {
        const item = localStorage.getItem("booked_device_location");
        if (item) {
          const parsed = JSON.parse(item);
          if (parsed.lat && parsed.lng) {
            savedLat = parsed.lat;
            savedLng = parsed.lng;
            savedAcc = parsed.accuracy || 15;
            savedAddr = parsed.address || "Last Recorded Device GPS";
          }
        }
      } catch {}
    }
    return {
      lat: savedLat,
      lng: savedLng,
      accuracy: savedAcc,
      address: savedAddr,
      isLive: false,
      isLocating: true,
    };
  });

  // 2. Hospitals Raw Data
  const [rawHospitals, setRawHospitals] = useState<Hospital[]>(DEFAULT_HOSPITALS);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedTag, setSelectedTag] = useState<string>("All");
  const [viewMode, setViewMode] = useState<"grid" | "map">("grid");

  // 3. Interactive Modals State
  const [activeCallHosp, setActiveCallHosp] = useState<Hospital | null>(null);
  const [activeChatHosp, setActiveChatHosp] = useState<Hospital | null>(null);
  const [copiedPhone, setCopiedPhone] = useState(false);
  const [chatInput, setChatInput] = useState("");
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);

  // 4. Map Container Refs
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<L.Map | null>(null);

  // ── FEATURE: Continuous Device Geolocation Tracking ──
  const triggerGeolocation = () => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setDeviceLocation((prev) => ({
        ...prev,
        isLocating: false,
        address: "GPS not supported on this device. Using default coordinates.",
      }));
      return;
    }

    setDeviceLocation((prev) => ({ ...prev, isLocating: true }));

    const onSuccess = (pos: GeolocationPosition) => {
      const uLat = pos.coords.latitude;
      const uLng = pos.coords.longitude;
      const acc = Math.round(pos.coords.accuracy || 10);

      setDeviceLocation((prev) => ({
        ...prev,
        lat: uLat,
        lng: uLng,
        accuracy: acc,
        isLive: true,
        isLocating: false,
        address: prev.address.includes("Acquiring")
          ? `Lat: ${uLat.toFixed(4)}, Lng: ${uLng.toFixed(4)}`
          : prev.address,
      }));

      // Cache locally
      try {
        localStorage.setItem(
          "booked_device_location",
          JSON.stringify({
            lat: uLat,
            lng: uLng,
            accuracy: acc,
            address: `Live Device GPS (±${acc}m)`,
          })
        );
      } catch {}

      // Inform backend patient location endpoint
      fetch(`${API_BASE_URL}/api/ambulance/patient-location`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_lat: uLat,
          patient_lng: uLng,
          address: `Live Booked Device (±${acc}m)`,
        }),
      }).catch(() => {});

      // Reverse geocode to friendly neighborhood name
      fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${uLat}&lon=${uLng}`)
        .then((res) => res.json())
        .then((data) => {
          if (data && data.display_name) {
            const parts = data.display_name.split(",");
            const humanAddr = parts.slice(0, 3).join(",").trim();
            setDeviceLocation((prev) => ({
              ...prev,
              address: humanAddr,
            }));
          }
        })
        .catch(() => {});
    };

    const onError = (err: GeolocationPositionError) => {
      console.warn("Geolocation warning:", err.message);
      setDeviceLocation((prev) => ({
        ...prev,
        isLocating: false,
        address: prev.isLive
          ? prev.address
          : "GPS Permission pending · Using default reference",
      }));
    };

    navigator.geolocation.getCurrentPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      timeout: 10000,
      maximumAge: 5000,
    });

    return navigator.geolocation.watchPosition(onSuccess, onError, {
      enableHighAccuracy: true,
      timeout: 15000,
      maximumAge: 3000,
    });
  };

  useEffect(() => {
    const watchId = triggerGeolocation();
    return () => {
      if (typeof watchId === "number") {
        navigator.geolocation.clearWatch(watchId);
      }
    };
  }, []);

  // ── FEATURE: Fetch Dynamically Suggested Hospitals from Backend ──
  useEffect(() => {
    let isCancelled = false;

    const fetchHospitals = async () => {
      try {
        const res = await fetch(
          `${API_BASE_URL}/api/hospitals/nearby?lat=${deviceLocation.lat}&lng=${deviceLocation.lng}`
        );
        if (res.ok) {
          const data = await res.json();
          if (data.hospitals && !isCancelled) {
            setRawHospitals(data.hospitals);
            return;
          }
        }
      } catch (e) {
        console.warn("Using offline hospital catalog with dynamic live calculations.");
      }

      if (!isCancelled) {
        setRawHospitals(DEFAULT_HOSPITALS);
      }
    };

    fetchHospitals();
    return () => {
      isCancelled = true;
    };
  }, [deviceLocation.lat, deviceLocation.lng]);

  // ── FEATURE: Real-time Haversine Distance & Wait Time Calculation ──
  const computedHospitals = useMemo(() => {
    return rawHospitals
      .map((hosp) => {
        const distKm = calculateHaversineKm(
          deviceLocation.lat,
          deviceLocation.lng,
          hosp.lat,
          hosp.lng
        );
        const distanceText =
          distKm < 1 ? `${Math.round(distKm * 1000)} m` : `${distKm.toFixed(1)} km`;
        const waitMinutes = Math.max(2, Math.round(distKm * 2.8 + 2));
        const waitText = `${waitMinutes} mins`;

        return {
          ...hosp,
          distance_km: distKm,
          distance: distanceText,
          wait: hosp.wait || waitText,
        };
      })
      .sort((a, b) => (a.distance_km || 0) - (b.distance_km || 0));
  }, [rawHospitals, deviceLocation.lat, deviceLocation.lng]);

  // Filtered by Search & Specialties
  const filteredHospitals = useMemo(() => {
    return computedHospitals.filter((hosp) => {
      const matchesSearch =
        hosp.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
        hosp.address.toLowerCase().includes(searchQuery.toLowerCase()) ||
        hosp.specialties.some((s) => s.toLowerCase().includes(searchQuery.toLowerCase()));

      const matchesTag =
        selectedTag === "All" ||
        (selectedTag === "ICU Available" && hosp.beds > 0) ||
        (selectedTag === "Available" && hosp.status === "Available") ||
        hosp.specialties.includes(selectedTag);

      return matchesSearch && matchesTag;
    });
  }, [computedHospitals, searchQuery, selectedTag]);

  // Nearest Hospital (Closest to Booked Device)
  const nearestHospital = computedHospitals[0];

  // ── FEATURE: Leaflet Map for Live Device + Nearby Hospitals ──
  useEffect(() => {
    if (viewMode !== "map" || !mapContainerRef.current) return;

    let isMounted = true;

    import("leaflet").then((leafletModule) => {
      if (!isMounted || !mapContainerRef.current) return;
      const L = (leafletModule.default || leafletModule) as typeof import("leaflet");

      // Reset existing instance
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }

      // Default Leaflet icon fix
      delete (L.Icon.Default.prototype as unknown as { _getIconUrl?: unknown })._getIconUrl;
      L.Icon.Default.mergeOptions({
        iconRetinaUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon-2x.png",
        iconUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-icon.png",
        shadowUrl: "https://unpkg.com/leaflet@1.9.4/dist/images/marker-shadow.png",
      });

      const map = L.map(mapContainerRef.current, {
        center: [deviceLocation.lat, deviceLocation.lng],
        zoom: 13,
      });

      mapInstanceRef.current = map;

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);

      // 1. Live Device Marker (Patient Booking Device)
      const deviceIcon = L.divIcon({
        html: `<div class="relative flex flex-col items-center">
                 <div class="absolute -top-1 -right-1 h-3.5 w-3.5 rounded-full bg-blue-400 animate-ping"></div>
                 <div class="h-10 w-10 rounded-full bg-blue-600 border-2 border-white shadow-2xl flex items-center justify-center text-white font-bold">
                   <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 2a8 8 0 0 0-8 8c0 5.25 8 12 8 12s8-6.75 8-12a8 8 0 0 0-8-8z"/><circle cx="12" cy="10" r="3"/></svg>
                 </div>
                 <div class="bg-blue-950/95 text-blue-200 text-[10px] font-bold px-2 py-0.5 rounded shadow mt-1 border border-blue-400/50 whitespace-nowrap">
                   Your Device (Live GPS)
                 </div>
               </div>`,
        className: "custom-device-pin",
        iconSize: [40, 52],
        iconAnchor: [20, 26],
      });

      L.marker([deviceLocation.lat, deviceLocation.lng], { icon: deviceIcon })
        .addTo(map)
        .bindPopup(
          `<b>Your Booking Device (Live Source)</b><br>${deviceLocation.address}<br>Lat: ${deviceLocation.lat.toFixed(5)}, Lng: ${deviceLocation.lng.toFixed(5)}`
        )
        .openPopup();

      // Accuracy circle
      L.circle([deviceLocation.lat, deviceLocation.lng], {
        radius: Math.max(30, deviceLocation.accuracy),
        color: "#3b82f6",
        fillColor: "#3b82f6",
        fillOpacity: 0.15,
        weight: 1.5,
      }).addTo(map);

      // 2. Hospitals Markers
      computedHospitals.forEach((hosp, idx) => {
        const isClosest = idx === 0;
        const hospIcon = L.divIcon({
          html: `<div class="relative flex flex-col items-center">
                   ${isClosest ? '<div class="absolute -top-1 -right-1 h-3 w-3 rounded-full bg-emerald-400 animate-ping"></div>' : ""}
                   <div class="h-9 w-9 rounded-xl ${isClosest ? "bg-emerald-600 ring-2 ring-emerald-300" : "bg-red-600"} border border-white shadow-xl flex items-center justify-center text-white">
                     <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5"><path d="M12 6v12m-6-6h12"/></svg>
                   </div>
                   <div class="bg-slate-950/90 text-white text-[9px] font-bold px-1.5 py-0.5 rounded shadow mt-0.5 border border-white/20 whitespace-nowrap">
                     ${hosp.name.split(" ")[0]} (${hosp.distance})
                   </div>
                 </div>`,
          className: "custom-hosp-pin",
          iconSize: [36, 48],
          iconAnchor: [18, 24],
        });

        const marker = L.marker([hosp.lat, hosp.lng], { icon: hospIcon }).addTo(map);

        marker.bindPopup(`
          <div style="font-family: sans-serif; min-width: 170px;">
            <div style="font-weight: bold; font-size: 14px; margin-bottom: 2px;">${hosp.name}</div>
            <div style="color: #2563eb; font-weight: 600; font-size: 12px; margin-bottom: 6px;">📍 ${hosp.distance} away · ${hosp.wait} wait</div>
            <div style="font-size: 11px; color: #64748b; margin-bottom: 8px;">ICU Beds: <b>${hosp.beds}</b> | Doctors: <b>${hosp.doctors}</b></div>
            <a href="https://www.google.com/maps/dir/?api=1&origin=${deviceLocation.lat},${deviceLocation.lng}&destination=${hosp.lat},${hosp.lng}&travelmode=driving" 
               target="_blank" 
               style="display: block; text-align: center; background: #2563eb; color: #fff; padding: 6px 10px; border-radius: 6px; text-decoration: none; font-size: 12px; font-weight: bold;">
              Route Directions ↗
            </a>
          </div>
        `);
      });
    });

    return () => {
      isMounted = false;
      if (mapInstanceRef.current) {
        mapInstanceRef.current.remove();
        mapInstanceRef.current = null;
      }
    };
  }, [viewMode, deviceLocation.lat, deviceLocation.lng, computedHospitals]);

  // Open Chat with Initial Greeting
  const handleOpenChat = (hosp: Hospital) => {
    setActiveChatHosp(hosp);
    setChatMessages([
      {
        id: "1",
        sender: "hospital",
        text: `Emergency Triage Desk at ${hosp.name}. We have logged your live device location (${deviceLocation.address}, ${hosp.distance} away). Please describe your condition or immediate medical emergency.`,
        time: "Just now",
      },
    ]);
  };

  // Send Chat Message with Simulated ER Doctor/Nurse response
  const handleSendChatMessage = (textToSend?: string) => {
    const text = textToSend || chatInput.trim();
    if (!text || !activeChatHosp) return;

    const userMsg: ChatMessage = {
      id: Date.now().toString(),
      sender: "user",
      text,
      time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
    };

    setChatMessages((prev) => [...prev, userMsg]);
    if (!textToSend) setChatInput("");

    // Auto-reply from ER desk
    setTimeout(() => {
      let reply = `Understood. Our ER team at ${activeChatHosp.name} has prepared an emergency bay (${activeChatHosp.beds} ICU beds open). Keep the patient resting and airway clear.`;
      if (text.toLowerCase().includes("chest") || text.toLowerCase().includes("heart")) {
        reply = `CRITICAL: Keep the patient sitting upright and calm. Do not exert. We advise initiating immediate ambulance dispatch to your coordinates.`;
      } else if (text.toLowerCase().includes("fever") || text.toLowerCase().includes("convulsion")) {
        reply = `Keep patient on their side to maintain open airway. Apply cool compress to forehead and neck. Our pediatric/general trauma specialists are on standby.`;
      } else if (text.toLowerCase().includes("breath") || text.toLowerCase().includes("shortness")) {
        reply = `Sit upright, loosen tight clothing around collar and chest. An oxygen-ready bay is reserved at ${activeChatHosp.name}.`;
      }

      setChatMessages((prev) => [
        ...prev,
        {
          id: (Date.now() + 1).toString(),
          sender: "hospital",
          text: reply,
          time: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        },
      ]);
    }, 900);
  };

  // Auto-scroll chat
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages]);

  return (
    <div className="min-h-screen bg-transparent font-sans pb-12">
      {/* Top Header */}
      <header className="sticky top-0 z-50 glass border-b border-border/40 px-4 py-3.5 md:px-8 flex items-center justify-between shadow-sm">
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate({ to: "/emergency" })}
            className="rounded-full hover:bg-slate-800/40"
          >
            <ArrowLeft className="h-5 w-5" />
          </Button>
          <div>
            <h1 className="font-bold text-lg md:text-xl flex items-center gap-2">
              <ShieldPlus className="h-5 w-5 text-blue-500" /> Emergency Hospital Assistance
            </h1>
            <p className="text-xs text-muted-foreground hidden sm:block">
              Suggesting nearby hospitals mapped directly from your booking device's live location.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {/* View Mode Toggle */}
          <div className="flex items-center bg-slate-900/60 p-1 rounded-xl border border-border/50">
            <button
              onClick={() => setViewMode("grid")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                viewMode === "grid"
                  ? "bg-blue-600 text-white shadow"
                  : "text-muted-foreground hover:text-white"
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" /> List View
            </button>
            <button
              onClick={() => setViewMode("map")}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                viewMode === "map"
                  ? "bg-blue-600 text-white shadow"
                  : "text-muted-foreground hover:text-white"
              }`}
            >
              <MapIcon className="h-3.5 w-3.5" /> Live Map
            </button>
          </div>
        </div>
      </header>

      <main className="container max-w-5xl mx-auto py-6 px-4 space-y-6">
        {/* ── LIVE BOOKING DEVICE LOCATION BANNER ── */}
        <div className="p-4 md:p-5 rounded-2xl border border-blue-500/30 bg-gradient-to-r from-blue-950/50 via-slate-900/60 to-purple-950/40 backdrop-blur-xl shadow-xl flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <div className="relative mt-0.5">
              <div className="w-11 h-11 rounded-2xl bg-blue-500/20 border border-blue-400/40 flex items-center justify-center shrink-0 text-blue-400 shadow-md">
                <MapPin className="h-5 w-5 animate-bounce" />
              </div>
              <span className="absolute -top-1 -right-1 flex h-3 w-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-3 w-3 bg-emerald-500"></span>
              </span>
            </div>

            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-sm md:text-base text-foreground flex items-center gap-1.5">
                  <Radio className="h-4 w-4 text-emerald-400 animate-pulse" />
                  Booking Device Live Location
                </span>
                <Badge
                  variant="outline"
                  className="bg-emerald-500/10 text-emerald-400 border-emerald-500/30 text-[11px] font-semibold py-0.5"
                >
                  ● Active Live GPS
                </Badge>
                <Badge
                  variant="secondary"
                  className="text-[11px] bg-slate-800 text-slate-300 border-slate-700"
                >
                  ±{deviceLocation.accuracy}m accuracy
                </Badge>
              </div>

              <p className="text-xs md:text-sm text-foreground/90 font-medium mt-1">
                {deviceLocation.address}
              </p>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Coordinates: {deviceLocation.lat.toFixed(5)}° N, {deviceLocation.lng.toFixed(5)}° E
                {" · "}
                Hospitals sorted by real distance from this device
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 w-full md:w-auto shrink-0">
            <Button
              size="sm"
              variant="outline"
              onClick={triggerGeolocation}
              disabled={deviceLocation.isLocating}
              className="text-xs rounded-xl h-9 border-blue-400/30 hover:bg-blue-500/10 text-blue-300 font-semibold w-full md:w-auto"
            >
              <RefreshCw
                className={`mr-1.5 h-3.5 w-3.5 ${deviceLocation.isLocating ? "animate-spin" : ""}`}
              />
              {deviceLocation.isLocating ? "Acquiring Fix..." : "Recalibrate GPS"}
            </Button>
          </div>
        </div>

        {/* ── NEAREST HOSPITAL RECOMMENDATION BANNER ── */}
        {nearestHospital && (
          <div className="p-4 rounded-2xl border border-emerald-500/30 bg-emerald-950/20 backdrop-blur-md flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-md">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
                <HeartPulse className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-emerald-400 flex items-center gap-1">
                    <Sparkles className="h-3.5 w-3.5" /> Nearest Recommended Hospital
                  </span>
                  <Badge className="bg-emerald-600 hover:bg-emerald-600 text-white text-[10px] px-2 py-0">
                    {nearestHospital.distance} away
                  </Badge>
                </div>
                <h3 className="font-bold text-base text-foreground mt-0.5">
                  {nearestHospital.name}{" "}
                  <span className="text-xs font-normal text-muted-foreground">
                    ({nearestHospital.wait} estimated transit)
                  </span>
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto">
              <Button
                size="sm"
                onClick={() => handleOpenChat(nearestHospital)}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl text-xs h-9 flex-1 sm:flex-none shadow-md"
              >
                <MessageSquare className="mr-1.5 h-3.5 w-3.5" /> Instant ER Chat
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  window.open(
                    `https://www.google.com/maps/dir/?api=1&origin=${deviceLocation.lat},${deviceLocation.lng}&destination=${nearestHospital.lat},${nearestHospital.lng}&travelmode=driving`,
                    "_blank"
                  )
                }
                className="border-emerald-500/40 text-emerald-300 hover:bg-emerald-900/30 font-bold rounded-xl text-xs h-9 flex-1 sm:flex-none"
              >
                <Navigation className="mr-1.5 h-3.5 w-3.5" /> Route
              </Button>
            </div>
          </div>
        )}

        {/* ── SEARCH & FILTER CONTROLS ── */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              type="text"
              placeholder="Search nearby hospitals by name, area or specialty..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 h-11 rounded-xl bg-slate-900/40 border-border/50 text-sm focus-visible:ring-blue-500"
            />
          </div>

          <div className="flex items-center gap-1.5 overflow-x-auto pb-1 sm:pb-0 scrollbar-none">
            {["All", "Available", "ICU Available", "Cardiology", "Trauma", "Neurology"].map(
              (tag) => (
                <button
                  key={tag}
                  onClick={() => setSelectedTag(tag)}
                  className={`text-xs font-semibold px-3 py-2 rounded-xl transition-all whitespace-nowrap ${
                    selectedTag === tag
                      ? "bg-blue-600 text-white shadow-md"
                      : "bg-slate-900/40 text-muted-foreground hover:text-white border border-border/40"
                  }`}
                >
                  {tag}
                </button>
              )
            )}
          </div>
        </div>

        {/* ── MAP VIEW ── */}
        {viewMode === "map" && (
          <div className="space-y-3">
            <div
              ref={mapContainerRef}
              className="w-full h-[450px] rounded-2xl overflow-hidden border border-border/50 shadow-2xl relative z-10"
            />
            <p className="text-xs text-muted-foreground text-center">
              📍 Blue marker shows your live booking device GPS. Green/Red markers show nearby
              hospitals with live distance.
            </p>
          </div>
        )}

        {/* ── HOSPITALS GRID ── */}
        {viewMode === "grid" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {filteredHospitals.map((hosp, idx) => {
              const isNearest = idx === 0 && !searchQuery && selectedTag === "All";

              return (
                <Card
                  key={hosp.id}
                  className={`overflow-hidden border-border/50 shadow-lg hover:shadow-xl transition-all group liquid-glass relative ${
                    isNearest ? "ring-2 ring-emerald-500/50 shadow-emerald-950/20" : ""
                  }`}
                >
                  {isNearest && (
                    <div className="absolute top-0 right-0 bg-emerald-600 text-white text-[10px] font-bold px-3 py-0.5 rounded-bl-xl shadow-md tracking-wider uppercase">
                      ★ Nearest To Device
                    </div>
                  )}

                  <div className="p-6">
                    <div className="flex justify-between items-start mb-4">
                      <div className="flex items-center gap-3">
                        <div
                          className={`w-12 h-12 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 border ${
                            isNearest
                              ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-400"
                              : "bg-blue-50 dark:bg-blue-900/20 border-blue-100 dark:border-blue-800 text-blue-600 dark:text-blue-400"
                          }`}
                        >
                          <Activity className="h-6 w-6" />
                        </div>
                        <div>
                          <h3 className="font-bold text-lg leading-snug">{hosp.name}</h3>
                          <p className="text-sm text-emerald-400 font-semibold flex items-center gap-1.5 mt-0.5">
                            <Navigation className="h-3.5 w-3.5 text-blue-400" />
                            <span>{hosp.distance} away</span>
                            <span className="text-xs text-muted-foreground font-normal">
                              from this device
                            </span>
                          </p>
                        </div>
                      </div>

                      <Badge
                        variant={hosp.status === "Available" ? "default" : "destructive"}
                        className={
                          hosp.status === "Available"
                            ? "bg-green-500 hover:bg-green-600"
                            : "animate-pulse"
                        }
                      >
                        {hosp.status}
                      </Badge>
                    </div>

                    <div className="text-xs text-muted-foreground mb-4 line-clamp-1">
                      {hosp.address}
                    </div>

                    <div className="grid grid-cols-2 gap-4 mb-5 p-4 glass rounded-xl border border-border/50">
                      <div>
                        <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                          <Clock className="h-3 w-3" /> Est. Wait Time
                        </div>
                        <div className="font-bold text-lg text-foreground">{hosp.wait}</div>
                      </div>
                      <div>
                        <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                          <AlertCircle className="h-3 w-3" /> ICU Beds
                        </div>
                        <div className="font-bold text-lg text-foreground">
                          {hosp.beds}{" "}
                          <span className="text-xs font-normal text-muted-foreground">
                            Available
                          </span>
                        </div>
                      </div>
                      <div className="col-span-2">
                        <div className="text-xs text-muted-foreground mb-1 flex items-center gap-1">
                          <Users className="h-3 w-3" /> Emergency Doctors on duty
                        </div>
                        <div className="font-bold text-foreground">{hosp.doctors} Specialists</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 mb-5">
                      {hosp.specialties.map((spec) => (
                        <Badge
                          key={spec}
                          variant="secondary"
                          className="bg-blue-50 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 border-none text-xs"
                        >
                          {spec}
                        </Badge>
                      ))}
                    </div>

                    {/* Action Buttons */}
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <Button
                        onClick={() => setActiveCallHosp(hosp)}
                        className="col-span-1 bg-blue-600 hover:bg-blue-700 text-white font-bold h-11 rounded-xl shadow-md text-xs sm:text-sm"
                      >
                        <Phone className="mr-1.5 h-4 w-4" /> Call
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => handleOpenChat(hosp)}
                        className="col-span-1 h-11 rounded-xl font-bold border-blue-200 dark:border-blue-900 hover:bg-blue-50 dark:hover:bg-blue-900/20 text-xs sm:text-sm"
                      >
                        <MessageSquare className="mr-1.5 h-4 w-4" /> Chat
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() =>
                          window.open(
                            `https://www.google.com/maps/dir/?api=1&origin=${deviceLocation.lat},${deviceLocation.lng}&destination=${hosp.lat},${hosp.lng}&travelmode=driving`,
                            "_blank"
                          )
                        }
                        className="col-span-1 h-11 rounded-xl font-bold border-border hover:bg-slate-50 dark:hover:bg-slate-800 text-xs sm:text-sm"
                      >
                        <Navigation className="mr-1.5 h-4 w-4" /> Route
                      </Button>
                    </div>

                    {/* Ambulance Dispatch Quick Button */}
                    <button
                      onClick={async () => {
                        try {
                          await fetch(`${API_BASE_URL}/api/ambulance/request`, {
                            method: "POST",
                            headers: { "Content-Type": "application/json" },
                            body: JSON.stringify({
                              patient_lat: deviceLocation.lat,
                              patient_lng: deviceLocation.lng,
                              address: `Pickup for ${hosp.name}`,
                            }),
                          });
                        } catch {}
                        navigate({ to: "/ambulance-tracking" });
                      }}
                      className="w-full mt-3 py-2 text-xs font-semibold text-red-300 hover:text-white bg-red-950/30 hover:bg-red-900/50 border border-red-500/20 hover:border-red-500/40 rounded-xl flex items-center justify-center gap-1.5 transition-all"
                    >
                      <Ambulance className="h-3.5 w-3.5 text-red-400" /> Request Ambulance to this
                      Hospital
                    </button>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {filteredHospitals.length === 0 && (
          <div className="text-center py-12 glass rounded-2xl border border-border/40">
            <AlertCircle className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
            <h4 className="font-bold text-base">No hospitals match your search</h4>
            <p className="text-xs text-muted-foreground mt-1">
              Try adjusting your specialty filter or clear your search query.
            </p>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setSearchQuery("");
                setSelectedTag("All");
              }}
              className="mt-4 rounded-xl text-xs"
            >
              Reset Filters
            </Button>
          </div>
        )}
      </main>

      {/* ── CALL MODAL ── */}
      {activeCallHosp && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-blue-500/30 rounded-2xl max-w-md w-full p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-150">
            <button
              onClick={() => setActiveCallHosp(null)}
              className="absolute top-4 right-4 text-muted-foreground hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>

            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-xl bg-blue-600/20 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <PhoneCall className="h-6 w-6" />
              </div>
              <div>
                <h3 className="font-bold text-lg">{activeCallHosp.name}</h3>
                <p className="text-xs text-muted-foreground">Direct Emergency Hospital Helpline</p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-950/70 border border-slate-800 mb-5 space-y-3">
              <div>
                <div className="text-xs text-muted-foreground">Emergency Desk Hotline</div>
                <div className="text-xl font-mono font-bold text-emerald-400">
                  {activeCallHosp.emergency_phone}
                </div>
              </div>

              <div>
                <div className="text-xs text-muted-foreground">Hospital General Desk</div>
                <div className="text-sm font-mono text-foreground font-semibold">
                  {activeCallHosp.phone}
                </div>
              </div>

              <div>
                <div className="text-xs text-muted-foreground">Live Distance from Device</div>
                <div className="text-sm font-semibold text-blue-300">
                  {activeCallHosp.distance} ({activeCallHosp.wait} ETA)
                </div>
              </div>
            </div>

            <div className="space-y-2">
              <Button
                onClick={() => {
                  window.location.href = `tel:${activeCallHosp.emergency_phone}`;
                }}
                className="w-full bg-blue-600 hover:bg-blue-500 text-white font-bold h-11 rounded-xl shadow-lg flex items-center justify-center gap-2"
              >
                <Phone className="h-4 w-4" /> Dial Emergency Desk ({activeCallHosp.emergency_phone})
              </Button>

              <Button
                variant="outline"
                onClick={() => {
                  window.location.href = `tel:108`;
                }}
                className="w-full border-red-500/40 text-red-400 hover:bg-red-950/30 font-bold h-11 rounded-xl flex items-center justify-center gap-2"
              >
                <Ambulance className="h-4 w-4" /> Dial National 108 Ambulance Hotline
              </Button>

              <Button
                variant="ghost"
                onClick={() => {
                  navigator.clipboard.writeText(activeCallHosp.emergency_phone);
                  setCopiedPhone(true);
                  setTimeout(() => setCopiedPhone(false), 2000);
                }}
                className="w-full text-xs text-muted-foreground hover:text-white h-9"
              >
                {copiedPhone ? (
                  <Check className="h-3.5 w-3.5 mr-1 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5 mr-1" />
                )}
                {copiedPhone ? "Hotline Number Copied!" : "Copy Phone Number"}
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* ── ER CHAT MODAL ── */}
      {activeChatHosp && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-border/50 rounded-2xl max-w-lg w-full h-[620px] flex flex-col shadow-2xl relative animate-in fade-in zoom-in-95 duration-150 overflow-hidden">
            {/* Chat Header */}
            <div className="p-4 border-b border-border/50 bg-slate-950/80 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="relative">
                  <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                    <Activity className="h-5 w-5" />
                  </div>
                  <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 bg-emerald-500 border-2 border-slate-900 rounded-full"></span>
                </div>
                <div>
                  <h3 className="font-bold text-sm text-foreground">{activeChatHosp.name}</h3>
                  <p className="text-[11px] text-emerald-400 font-medium">
                    ER Triage Desk · {activeChatHosp.distance} from your device
                  </p>
                </div>
              </div>

              <button
                onClick={() => setActiveChatHosp(null)}
                className="text-muted-foreground hover:text-white p-1 rounded-lg"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Chat Body */}
            <div ref={chatScrollRef} className="flex-1 p-4 overflow-y-auto space-y-3">
              {chatMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    msg.sender === "user" ? "items-end" : "items-start"
                  }`}
                >
                  <div
                    className={`max-w-[85%] p-3 rounded-2xl text-xs md:text-sm leading-relaxed ${
                      msg.sender === "user"
                        ? "bg-blue-600 text-white rounded-br-none shadow-md"
                        : "bg-slate-800/90 text-slate-100 rounded-bl-none border border-border/40 shadow-sm"
                    }`}
                  >
                    {msg.text}
                  </div>
                  <span className="text-[10px] text-muted-foreground mt-1 px-1">{msg.time}</span>
                </div>
              ))}
            </div>

            {/* Emergency Prompt Chips */}
            <div className="p-2 border-t border-border/30 bg-slate-950/40 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
              {[
                "Severe Chest Pain",
                "Difficulty Breathing",
                "Accident / Bleeding",
                "High Fever / Convulsions",
              ].map((chip) => (
                <button
                  key={chip}
                  onClick={() => handleSendChatMessage(chip)}
                  className="text-[11px] font-medium bg-slate-800 hover:bg-slate-700 text-slate-200 border border-border/40 px-2.5 py-1 rounded-lg whitespace-nowrap transition-all shrink-0"
                >
                  {chip}
                </button>
              ))}
            </div>

            {/* Chat Input */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleSendChatMessage();
              }}
              className="p-3 border-t border-border/50 bg-slate-950 flex items-center gap-2"
            >
              <Input
                type="text"
                placeholder="Describe patient emergency symptoms..."
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                className="h-10 rounded-xl bg-slate-900 border-border/60 text-xs md:text-sm"
              />
              <Button
                type="submit"
                size="icon"
                disabled={!chatInput.trim()}
                className="h-10 w-10 shrink-0 rounded-xl bg-blue-600 hover:bg-blue-500 text-white"
              >
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
