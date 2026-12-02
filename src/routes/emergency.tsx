import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { motion } from "framer-motion";
import { Ambulance, Hospital, ArrowLeft, Activity, ShieldAlert, Radio } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useTrackingManager } from "@/lib/tracking";
import { TrackingStatusBar } from "@/components/tracking/tracking-status-bar";

export const Route = createFileRoute("/emergency")({
  head: () => ({
    meta: [
      { title: "Emergency Medical Assistance — NexCure AI" },
      {
        name: "description",
        content:
          "Choose an emergency service: GPS SOS hardware/phone tracker, ambulance with live tracking, or hospital helpline.",
      },
    ],
  }),
  component: EmergencySelection,
});

function EmergencySelection() {
  const navigate = useNavigate();
  const { state, manager } = useTrackingManager({ autoStart: true });

  return (
    <div
      className="min-h-screen bg-transparent text-white flex flex-col relative overflow-hidden font-sans"
      role="alert"
      aria-live="assertive"
    >
      {/* Background Ambience */}
      <div className="absolute inset-0 bg-gradient-to-br from-red-900/20 via-transparent to-transparent z-0 pointer-events-none" />
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[800px] h-[800px] bg-red-900/10 rounded-full blur-[150px] z-0 pointer-events-none" />
      <Activity className="absolute right-20 top-20 h-[500px] w-[500px] text-red-500/5 animate-pulse z-0 pointer-events-none" />

      {/* Header */}
      <header className="relative z-10 p-6 flex flex-wrap justify-between items-center gap-3">
        <Button
          variant="ghost"
          onClick={() => navigate({ to: "/" })}
          className="text-red-200 hover:text-white hover:bg-red-900/50"
        >
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to Home
        </Button>
        <TrackingStatusBar state={state} manager={manager} compact />
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-8">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="text-center mb-8 max-w-2xl"
        >
          <div className="inline-flex items-center justify-center p-3 bg-red-500/20 rounded-2xl border border-red-500/30 mb-4">
            <ShieldAlert className="h-8 w-8 text-red-400" />
          </div>
          <h1 className="text-3xl md:text-5xl font-bold tracking-tight mb-3 drop-shadow-md">
            Emergency Command Center
          </h1>
          <p className="text-red-200/80 text-base md:text-lg">
            Rapid emergency response, unified hardware/phone tracking, and ambulance dispatch.
          </p>
        </motion.div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 w-full max-w-6xl">
          {/* Card 1: Ambulance */}
          <motion.div
            initial={{ opacity: 0, x: -30 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.1 }}
          >
            <div className="glass p-6 rounded-2xl flex flex-col items-center text-center h-full border border-red-500/30 shadow-xl hover:shadow-[0_0_30px_rgba(229,57,53,0.25)] transition-all group">
              <div className="w-16 h-16 rounded-full bg-gradient-to-b from-red-500 to-red-700 flex items-center justify-center mb-4 shadow-lg group-hover:scale-110 transition-transform">
                <Ambulance className="h-8 w-8 text-white" />
              </div>
              <h2 className="text-xl font-bold mb-2">Call Ambulance</h2>
              <p className="text-red-200/80 text-sm mb-6 flex-1">
                Request emergency ambulance dispatch with live two-way tracking and hospital
                destination.
              </p>
              <Button
                onClick={async () => {
                  await manager.requestAmbulance();
                  navigate({ to: "/ambulance-tracking" });
                }}
                className="w-full h-11 text-sm font-bold bg-red-700 hover:bg-red-600 text-white rounded-xl shadow-md border border-red-400/30"
              >
                Request Ambulance
              </Button>
            </div>
          </motion.div>

          {/* Card 2: Hospital Helpline */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.15 }}
          >
            <div className="glass p-6 rounded-2xl flex flex-col items-center text-center h-full border border-blue-500/30 shadow-xl hover:shadow-[0_0_30px_rgba(59,130,246,0.25)] transition-all group">
              <div className="w-16 h-16 rounded-full bg-gradient-to-b from-blue-500 to-blue-700 flex items-center justify-center mb-4 shadow-lg group-hover:scale-110 transition-transform">
                <Hospital className="h-8 w-8 text-white" />
              </div>
              <h2 className="text-xl font-bold mb-2">Emergency Hospital Helpline</h2>
              <p className="text-blue-200/80 text-sm mb-6 flex-1">
                Speak directly with the nearest hospital emergency desk for immediate medical
                triage.
              </p>
              <Button
                onClick={() => navigate({ to: "/hospital-helpline" })}
                className="w-full h-11 text-sm font-bold bg-blue-600 hover:bg-blue-500 text-white rounded-xl shadow-md border border-blue-400/30"
              >
                Call Hospital
              </Button>
            </div>
          </motion.div>

          {/* Card 3: Unified GPS & Vitals Tracker */}
          <motion.div
            initial={{ opacity: 0, x: 30 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.2 }}
          >
            <div className="glass p-6 rounded-2xl flex flex-col items-center text-center h-full border border-emerald-500/30 shadow-xl hover:shadow-[0_0_30px_rgba(16,185,129,0.25)] transition-all group">
              <div className="w-16 h-16 rounded-full bg-gradient-to-b from-emerald-500 to-emerald-700 flex items-center justify-center mb-4 shadow-lg group-hover:scale-110 transition-transform">
                <Radio className="h-8 w-8 text-white" />
              </div>
              <h2 className="text-xl font-bold mb-2">Vitals & SOS Tracker</h2>
              <p className="text-emerald-200/80 text-sm mb-6 flex-1">
                Monitor live vitals, motion activity, and GPS SOS across external hardware or Phone
                Mode.
              </p>
              <Button
                onClick={() => navigate({ to: "/gps-tracker" })}
                className="w-full h-11 text-sm font-bold bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-md border border-emerald-400/30"
              >
                Open Live Tracker
              </Button>
            </div>
          </motion.div>
        </div>
      </main>
    </div>
  );
}
