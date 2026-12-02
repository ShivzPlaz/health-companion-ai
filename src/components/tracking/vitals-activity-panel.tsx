import { useState } from "react";
import {
  Activity,
  Droplets,
  Footprints,
  HeartPulse,
  Play,
  SlidersHorizontal,
  Smartphone,
  Square,
  Thermometer,
  Wind,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import type { TrackingManager } from "@/lib/tracking/tracking-manager";
import type { ActivityState, TrackingSessionState } from "@/lib/tracking/types";

interface VitalsActivityPanelProps {
  state: TrackingSessionState;
  manager: TrackingManager;
}

const ACTIVITY_LABELS: Record<ActivityState, string> = {
  stationary: "Stationary",
  walking: "Walking",
  running: "Running",
  in_transit: "In Transit",
  unknown: "Standby",
};

export function VitalsActivityPanel({ state, manager }: VitalsActivityPanelProps) {
  const { vitals, phone } = state;

  const [showManualForm, setShowManualForm] = useState(false);
  const [hrInput, setHrInput] = useState("74");
  const [spo2Input, setSpo2Input] = useState("98");
  const [tempInput, setTempInput] = useState("36.7");
  const [rrInput, setRrInput] = useState("16");
  const [activityInput, setActivityInput] = useState<ActivityState>("stationary");
  const [syncingHc, setSyncingHc] = useState(false);

  const handleSaveManualVitals = (e: React.FormEvent) => {
    e.preventDefault();
    manager.setManualVitals({
      heartRateBpm: hrInput ? Number(hrInput) : undefined,
      spo2Pct: spo2Input ? Number(spo2Input) : undefined,
      temperatureC: tempInput ? Number(tempInput) : undefined,
      respiratoryRate: rrInput ? Number(rrInput) : undefined,
      activity: activityInput,
    });
    toast.success("Manual vitals updated for active session");
    setShowManualForm(false);
  };

  const handleToggleSimulation = () => {
    const next = !phone.simulatedVitalsActive;
    manager.setSimulatedVitalsEnabled(next);
    toast.info(next ? "Phone vitals simulation active" : "Phone vitals simulation stopped");
  };

  const handleSyncHealthConnect = async () => {
    setSyncingHc(true);
    try {
      const res = await manager.syncHealthConnect();
      if (res.ok) {
        toast.success(res.message);
      } else {
        toast.info(res.message);
      }
    } finally {
      setSyncingHc(false);
    }
  };

  const handleEnableMotion = async () => {
    const granted = await manager.requestMotionPermission();
    if (granted) {
      toast.success("Phone motion sensors enabled");
    } else {
      toast.info("Motion sensors unavailable or permission declined on this device");
    }
  };

  return (
    <Card className="bg-slate-900/75 border-slate-800 p-5 rounded-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-800">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-400">
            <HeartPulse className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h3 className="font-semibold text-sm text-white">Live Vitals & Motion Context</h3>
              <Badge
                variant="outline"
                className="text-[10px] uppercase border-slate-700 bg-slate-950/70 text-slate-300"
              >
                Source: {vitals.source.replace("_", " ")}
              </Badge>
            </div>
            <p className="text-[11px] text-slate-400">
              Supports BLE/Hardware sensors, Health Connect bridge, Phone IMU, or manual/simulated
              entry
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleToggleSimulation}
            className={`h-8 text-xs border-slate-700 ${
              phone.simulatedVitalsActive
                ? "bg-emerald-950/60 border-emerald-500/40 text-emerald-300"
                : "bg-slate-800/80 text-slate-200 hover:text-white"
            }`}
          >
            {phone.simulatedVitalsActive ? (
              <>
                <Square className="h-3 w-3 mr-1" /> Stop Sim Vitals
              </>
            ) : (
              <>
                <Play className="h-3 w-3 mr-1" /> Simulate Vitals
              </>
            )}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowManualForm((prev) => !prev)}
            className="h-8 text-xs border-slate-700 bg-slate-800/80 text-slate-200 hover:text-white"
          >
            <SlidersHorizontal className="h-3 w-3 mr-1" />
            {showManualForm ? "Close Entry" : "Manual Vitals"}
          </Button>

          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={syncingHc}
            onClick={() => void handleSyncHealthConnect()}
            className="h-8 text-xs border-slate-700 bg-slate-800/80 text-slate-200 hover:text-white"
          >
            <Smartphone className="h-3 w-3 mr-1 text-blue-400" />
            {syncingHc ? "Syncing..." : "Health Connect"}
          </Button>
        </div>
      </div>

      {/* 5 Vitals & Activity Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Heart Rate</span>
            <HeartPulse className="h-3.5 w-3.5 text-rose-400" />
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">
            {vitals.heartRateBpm !== null ? `${vitals.heartRateBpm} bpm` : "--"}
          </div>
          <span className="text-[10px] text-slate-500">Pulse telemetry</span>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>SpO₂</span>
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">
            {vitals.spo2Pct !== null ? `${vitals.spo2Pct}%` : "--"}
          </div>
          <span className="text-[10px] text-slate-500">Blood oxygen</span>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Temperature</span>
            <Thermometer className="h-3.5 w-3.5 text-amber-400" />
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">
            {vitals.temperatureC !== null ? `${vitals.temperatureC.toFixed(1)}°C` : "--"}
          </div>
          <span className="text-[10px] text-slate-500">Body temp</span>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Resp. Rate</span>
            <Wind className="h-3.5 w-3.5 text-teal-400" />
          </div>
          <div className="mt-1 font-mono text-lg font-bold text-white">
            {vitals.respiratoryRate !== null ? `${vitals.respiratoryRate}/min` : "--"}
          </div>
          <span className="text-[10px] text-slate-500">Breathing cadence</span>
        </div>

        <div className="rounded-xl bg-slate-950/70 border border-slate-800 p-3 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-slate-400">
            <span>Activity</span>
            <Footprints className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <div className="mt-1 text-base font-bold text-emerald-300 flex items-center gap-1.5">
            <Activity className="h-3.5 w-3.5" />
            {ACTIVITY_LABELS[vitals.activity]}
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-500 mt-0.5">
            <span>{vitals.steps !== null ? `${vitals.steps} steps` : "No step count"}</span>
            {!phone.motionAvailable && (
              <button
                type="button"
                onClick={() => void handleEnableMotion()}
                className="text-blue-400 hover:underline"
              >
                Enable IMU
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Manual Vitals Entry Form */}
      {showManualForm && (
        <form
          onSubmit={handleSaveManualVitals}
          className="rounded-xl border border-slate-800 bg-slate-950/80 p-3.5 grid grid-cols-2 sm:grid-cols-6 gap-2.5 items-end"
        >
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Heart Rate (bpm)</label>
            <Input
              type="number"
              min={25}
              max={250}
              value={hrInput}
              onChange={(e) => setHrInput(e.target.value)}
              className="h-8 text-xs bg-slate-900 border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">SpO₂ (%)</label>
            <Input
              type="number"
              min={50}
              max={100}
              value={spo2Input}
              onChange={(e) => setSpo2Input(e.target.value)}
              className="h-8 text-xs bg-slate-900 border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Temp (°C)</label>
            <Input
              type="number"
              step="0.1"
              min={30}
              max={45}
              value={tempInput}
              onChange={(e) => setTempInput(e.target.value)}
              className="h-8 text-xs bg-slate-900 border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Resp. (/min)</label>
            <Input
              type="number"
              min={4}
              max={60}
              value={rrInput}
              onChange={(e) => setRrInput(e.target.value)}
              className="h-8 text-xs bg-slate-900 border-slate-700 text-white"
            />
          </div>
          <div>
            <label className="text-[10px] text-slate-400 block mb-1">Activity</label>
            <select
              value={activityInput}
              onChange={(e) => setActivityInput(e.target.value as ActivityState)}
              className="h-8 w-full rounded-md border border-slate-700 bg-slate-900 px-2 text-xs text-white"
            >
              <option value="stationary">Stationary</option>
              <option value="walking">Walking</option>
              <option value="running">Running</option>
              <option value="in_transit">In Transit</option>
            </select>
          </div>
          <Button
            type="submit"
            size="sm"
            className="h-8 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
          >
            Save Vitals
          </Button>
        </form>
      )}
    </Card>
  );
}
