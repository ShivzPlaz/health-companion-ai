import { useState } from "react";
import {
  Bluetooth,
  BluetoothConnected,
  Cpu,
  RefreshCw,
  Smartphone,
  Sparkles,
  Usb,
  WifiOff,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import type { TrackingManager } from "@/lib/tracking/tracking-manager";
import type { TrackingMode, TrackingSessionState } from "@/lib/tracking/types";

interface TrackingStatusBarProps {
  state: TrackingSessionState;
  manager: TrackingManager;
  compact?: boolean;
}

export function TrackingStatusBar({ state, manager, compact = false }: TrackingStatusBarProps) {
  const [bleBusy, setBleBusy] = useState(false);
  const [recalibrating, setRecalibrating] = useState(false);

  const bleSupported = manager.hardwareProvider.isBleSupported();

  const statusMeta = (() => {
    switch (state.statusEvent) {
      case "hardware_connected":
        return {
          label: "hardware_connected",
          display: "Hardware Connected",
          classes: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
          dot: "bg-emerald-400 animate-pulse",
          Icon: state.hardware.bleConnected ? BluetoothConnected : Usb,
        };
      case "reconnecting":
        return {
          label: "reconnecting",
          display: "Reconnecting Hardware",
          classes: "border-amber-500/40 bg-amber-500/10 text-amber-300",
          dot: "bg-amber-400 animate-ping",
          Icon: WifiOff,
        };
      case "phone_mode_active":
      default:
        return {
          label: "phone_mode_active",
          display: "Phone Mode Active",
          classes: "border-blue-500/40 bg-blue-500/10 text-blue-300",
          dot: "bg-blue-400 animate-pulse",
          Icon: Smartphone,
        };
    }
  })();

  const handleModeChange = async (mode: TrackingMode) => {
    await manager.setMode(mode);
  };

  const handleBleToggle = async () => {
    if (state.hardware.bleConnected) {
      manager.disconnectBle();
      toast.info("Disconnected BLE sensor");
      return;
    }
    setBleBusy(true);
    try {
      const res = await manager.connectBle();
      if (res.connected) {
        toast.success(`Paired BLE device: ${res.deviceName}`);
      } else if (res.error) {
        toast.error(res.error);
      }
    } finally {
      setBleBusy(false);
    }
  };

  const handleRecalibrate = async () => {
    setRecalibrating(true);
    try {
      await manager.recalibrateLocation();
      toast.success("Phone GPS recalibrated");
    } finally {
      setRecalibrating(false);
    }
  };

  if (compact) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant="outline"
          className={`flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold ${statusMeta.classes}`}
          title={state.statusMessage}
        >
          <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
          <statusMeta.Icon className="h-3.5 w-3.5" />
          <span>{statusMeta.display}</span>
        </Badge>
        <Badge
          variant="outline"
          className="border-slate-700 bg-slate-900/70 text-[11px] text-slate-300"
        >
          Mode: {state.mode.toUpperCase()}
        </Badge>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-800 bg-slate-900/80 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 shadow-lg">
      <div className="flex flex-wrap items-center gap-3">
        <div
          className={`inline-flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-bold ${statusMeta.classes}`}
        >
          <span className={`h-2 w-2 rounded-full ${statusMeta.dot}`} />
          <statusMeta.Icon className="h-4 w-4" />
          <span>{statusMeta.display}</span>
          <span className="font-mono text-[10px] opacity-75">({statusMeta.label})</span>
        </div>

        <div className="text-xs text-slate-300">
          <div className="font-medium text-white">{state.statusMessage}</div>
          <div className="text-[11px] text-slate-400 font-mono">
            Session {state.sessionId.slice(0, 14)} · Active Source:{" "}
            <span className="text-slate-200 font-semibold">{state.activeSource.toUpperCase()}</span>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {/* Source Mode Switcher */}
        <div className="inline-flex rounded-xl border border-slate-700 bg-slate-950/80 p-1">
          {(
            [
              { id: "auto", label: "Auto", icon: Sparkles },
              { id: "hardware", label: "Hardware", icon: Cpu },
              { id: "phone", label: "Phone", icon: Smartphone },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = state.mode === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => void handleModeChange(item.id)}
                className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition-all ${
                  active
                    ? item.id === "phone"
                      ? "bg-blue-600 text-white shadow"
                      : item.id === "hardware"
                        ? "bg-emerald-600 text-white shadow"
                        : "bg-indigo-600 text-white shadow"
                    : "text-slate-400 hover:text-white"
                }`}
              >
                <Icon className="h-3 w-3" />
                {item.label}
              </button>
            );
          })}
        </div>

        {bleSupported && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={bleBusy}
            onClick={() => void handleBleToggle()}
            className={`h-8 text-xs border-slate-700 ${
              state.hardware.bleConnected
                ? "bg-emerald-950/60 border-emerald-500/50 text-emerald-300 hover:bg-emerald-900/60"
                : "bg-slate-800/80 text-slate-200 hover:text-white"
            }`}
          >
            <Bluetooth className="h-3.5 w-3.5 mr-1" />
            {bleBusy
              ? "Pairing..."
              : state.hardware.bleConnected
                ? `Disconnect ${state.hardware.bleDeviceName || "BLE"}`
                : "Pair BLE"}
          </Button>
        )}

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={recalibrating}
          onClick={() => void handleRecalibrate()}
          className="h-8 text-xs border-slate-700 bg-slate-800/80 text-slate-200 hover:text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${recalibrating ? "animate-spin" : ""}`} />
          Recalibrate GPS
        </Button>
      </div>
    </div>
  );
}
