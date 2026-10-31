import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { Calendar, Clock, MapPin, Star, UserRound, Plus, Bell, Pill, X, Check, Volume2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ThemeToggle } from "@/components/theme-toggle";
import { toast } from "sonner";
import { getToken } from "@/lib/auth";
import { API_BASE_URL } from "@/lib/api";
import { useTranslation } from "react-i18next";

export const Route = createFileRoute("/_authenticated/appointments")({
  head: () => ({ meta: [{ title: "Appointments — NexCure AI" }] }),
  component: AppointmentsPage,
});

type Doctor = {
  id: number;
  name: string;
  specialty: string;
  hospital: string;
  rating: string;
  image?: string;
};
type Appointment = { id: number; doctor: Doctor; date: string; time: string; status: string };
type Medication = {
  id: number;
  name: string;
  dosage: string;
  time: string;
  time_of_day: string;
  food_timing: string;
  duration_days: number;
  start_date: string;
  frequency: number;
  second_time?: string | null;
  taken: boolean;
  image?: string | null;
};

const MEDICINE_OPTIONS = [
  "Amoxicillin",
  "Amlodipine",
  "Azithromycin",
  "Cetirizine",
  "Ciprofloxacin",
  "Clonazepam",
  "Dolo 650",
  "Domperidone",
  "Ibuprofen",
  "Insulin",
  "Levothyroxine",
  "Loratadine",
  "Losartan",
  "Metformin",
  "Montelukast",
  "Naproxen",
  "Omeprazole",
  "Paracetamol",
  "Pantoprazole",
  "Rosuvastatin",
  "Salbutamol",
  "Telmisartan",
  "Vitamin B12",
  "Vitamin C",
  "Vitamin D3",
].sort((a, b) => a.localeCompare(b));

function AppointmentsPage() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [appointments, setAppointments] = useState<Appointment[]>([]);
  const [bookingMode, setBookingMode] = useState(false);
  const [appointmentDate, setAppointmentDate] = useState("");
  const [appointmentTime, setAppointmentTime] = useState("");
  const [medicineName, setMedicineName] = useState("");
  const [medicineDosage, setMedicineDosage] = useState("");
  const [medicineTimeOfDay, setMedicineTimeOfDay] = useState("morning");
  const [medicineFoodTiming, setMedicineFoodTiming] = useState("after_food");
  const [medicineDurationDays, setMedicineDurationDays] = useState("1");
  const [medicineFrequency, setMedicineFrequency] = useState("1");
  const [medicineFirstTime, setMedicineFirstTime] = useState("08:00");
  const [medicineSecondTime, setMedicineSecondTime] = useState("20:00");
  const [medicineImage, setMedicineImage] = useState<string | null>(null);
  const [medications, setMedications] = useState<Medication[]>([]);
  const [alarmMedication, setAlarmMedication] = useState<Medication | null>(null);
  const [soundEnabled, setSoundEnabled] = useState(false);
  const audioContextRef = useRef<AudioContext | null>(null);
  const alarmSoundTimerRef = useRef<number | null>(null);
  const lastAlarmedMinuteRef = useRef<Record<string, number>>({});
  const [bookingDoctorId, setBookingDoctorId] = useState<number | null>(null);
  const [notificationPermission, setNotificationPermission] = useState<
    NotificationPermission | "unsupported"
  >("default");
  const { t } = useTranslation();

  useEffect(() => {
    fetchAppointments();
    fetchDoctors();
    fetchMedications();
    if (typeof Notification === "undefined") {
      setNotificationPermission("unsupported");
    } else {
      setNotificationPermission(Notification.permission);
    }
  }, []);

  const fetchMedications = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/medications`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (res.ok) setMedications(await res.json());
    } catch {
      toast.error(t("appointments.medicine_load_error"));
    }
  };

  useEffect(() => {
    if (notificationPermission !== "granted") return;
    const timers = appointments
      .filter((appointment) => appointment.status === "upcoming")
      .map((appointment) => {
        const reminderAt =
          new Date(`${appointment.date}T${appointment.time}`).getTime() -
          Date.now() -
          15 * 60 * 1000;
        if (reminderAt <= 0) return null;
        return window.setTimeout(() => {
          new Notification(t("appointments.reminder_title"), {
            body: t("appointments.reminder_body"),
            tag: `appointment-${appointment.id}`,
          });
        }, reminderAt);
      })
      .filter((timer): timer is number => timer !== null);

    return () => timers.forEach(window.clearTimeout);
  }, [appointments, notificationPermission, t]);

  const getMedicationDoseTimes = (medication: Medication): string[] => {
    const times: string[] = [];
    if (medication.time) times.push(medication.time);
    if (medication.frequency >= 2 && medication.second_time) {
      times.push(medication.second_time);
    }
    // Also include 12h-to-24h converted time if time_of_day suggests PM (e.g. 09:31 with Night -> 21:31)
    const [h, m] = (medication.time || "").split(":").map(Number);
    if (Number.isInteger(h) && Number.isInteger(m)) {
      if ((medication.time_of_day === "night" || medication.time_of_day === "evening") && h < 12) {
        times.push(`${String(h + 12).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
      } else if (medication.time_of_day === "afternoon" && h < 12 && h >= 1) {
        times.push(`${String(h + 12).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
      }
    }
    return [...new Set(times)];
  };

  const triggerMedicationAlarm = (medication: Medication) => {
    setAlarmMedication(medication);
    // Lazily ensure audio context is active
    if (!audioContextRef.current) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioContextRef.current = new AudioCtx();
      } catch (e) {
        console.warn("Could not create AudioContext:", e);
      }
    }
    if (audioContextRef.current?.state === "suspended") {
      audioContextRef.current.resume().catch(() => {});
    }
    startAlarmSound();
    if ("vibrate" in navigator) {
      try {
        navigator.vibrate([350, 150, 350, 150, 350]);
      } catch {}
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      try {
        new Notification(t("appointments.medicine_reminder_title"), {
          body: `${medication.name}: ${medication.dosage} — ${t(`appointments.${medication.food_timing}`)}`,
          tag: `medication-${medication.id}`,
        });
      } catch (e) {
        console.warn("Notification error:", e);
      }
    }
  };

  useEffect(() => {
    const checkAlarms = () => {
      const now = new Date();
      const currentHours = now.getHours();
      const currentMinutes = now.getMinutes();
      const timeStr = `${String(currentHours).padStart(2, "0")}:${String(currentMinutes).padStart(2, "0")}`;

      medications.forEach((medication) => {
        if (medication.taken) return;
        if (medication.duration_days > 0 && medication.start_date) {
          const start = new Date(`${medication.start_date}T00:00:00`);
          const elapsedDays = Math.floor((Date.now() - start.getTime()) / 86400000);
          if (elapsedDays >= medication.duration_days) return;
        }

        const doseTimes = getMedicationDoseTimes(medication);
        for (const doseTime of doseTimes) {
          const [dh, dm] = doseTime.split(":").map(Number);
          if (dh === currentHours && dm === currentMinutes) {
            const key = `${medication.id}_${timeStr}`;
            if (!lastAlarmedMinuteRef.current[key]) {
              lastAlarmedMinuteRef.current[key] = Date.now();
              triggerMedicationAlarm(medication);
            }
          }
        }
      });
    };

    checkAlarms();
    const interval = window.setInterval(checkAlarms, 1000);
    return () => window.clearInterval(interval);
  }, [medications, notificationPermission, t]);

  useEffect(() => {
    return () => stopAlarmSound();
  }, []);

  const enableAlarmSound = async () => {
    try {
      if (!audioContextRef.current) {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioContextRef.current = new AudioCtx();
      }
      if (audioContextRef.current.state === "suspended") {
        await audioContextRef.current.resume();
      }
      setSoundEnabled(true);
      playAlarmTone();
      toast.success(t("appointments.sound_test"));
    } catch {
      toast.error(t("appointments.sound_error"));
    }
  };

  const playAlarmTone = () => {
    let context = audioContextRef.current;
    if (!context) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        context = new AudioCtx();
        audioContextRef.current = context;
      } catch (e) {
        return;
      }
    }
    if (!context) return;
    if (context.state === "suspended") {
      context.resume().catch(() => {});
    }
    try {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = "sine";
      oscillator.frequency.setValueAtTime(880, context.currentTime);
      oscillator.frequency.setValueAtTime(660, context.currentTime + 0.2);
      gain.gain.setValueAtTime(0.001, context.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.85, context.currentTime + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, context.currentTime + 0.45);
      oscillator.connect(gain);
      gain.connect(context.destination);
      oscillator.start();
      oscillator.stop(context.currentTime + 0.46);
    } catch (e) {
      console.warn("Audio play error:", e);
    }
  };

  const startAlarmSound = () => {
    stopAlarmSound();
    playAlarmTone();
    alarmSoundTimerRef.current = window.setInterval(playAlarmTone, 900);
  };

  const stopAlarmSound = () => {
    if (alarmSoundTimerRef.current !== null) {
      window.clearInterval(alarmSoundTimerRef.current);
      alarmSoundTimerRef.current = null;
    }
  };

  const fetchAppointments = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/appointments`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (res.ok) setAppointments(await res.json());
    } catch (e) {
      toast.error(t("appointments.load_error"));
    }
  };

  const fetchDoctors = async () => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/doctors`, {
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (res.ok) setDoctors(await res.json());
    } catch (e) {
      toast.error(t("appointments.doctor_load_error"));
    }
  };

  const enableAppointmentReminders = async () => {
    if (typeof Notification === "undefined") {
      toast.error(t("appointments.notifications_unsupported"));
      return;
    }
    const permission = await Notification.requestPermission();
    setNotificationPermission(permission);
    await enableAlarmSound();
    if (permission === "granted") toast.success(t("appointments.reminders_enabled"));
  };

  const bookAppointment = async (doctorId: number) => {
    if (!appointmentDate || !appointmentTime) {
      toast.error(t("appointments.select_slot"));
      return;
    }
    const date = appointmentDate;
    const time = appointmentTime;
    setBookingDoctorId(doctorId);

    try {
      const res = await fetch(`${API_BASE_URL}/api/appointments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({ doctor_id: doctorId, date, time }),
      });
      if (res.ok) {
        const appointment = (await res.json()) as Appointment;
        toast.success(
          t("appointments.book_success_with_slot", {
            doctor: appointment.doctor.name,
            date: appointment.date,
            time: appointment.time,
          }),
        );
        setBookingMode(false);
        setAppointmentDate("");
        setAppointmentTime("");
        fetchAppointments();
      } else {
        const error = await res.json().catch(() => null);
        toast.error(error?.detail || t("appointments.book_error"));
      }
    } catch (e) {
      toast.error(t("appointments.book_error"));
    } finally {
      setBookingDoctorId(null);
    }
  };

  const addMedication = async () => {
    // Proactively unlock AudioContext and request notification permissions on user interaction
    if (!audioContextRef.current) {
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        audioContextRef.current = new AudioCtx();
      } catch {}
    }
    if (audioContextRef.current?.state === "suspended") {
      audioContextRef.current.resume().catch(() => {});
    }
    if (typeof Notification !== "undefined" && Notification.permission === "default") {
      void Notification.requestPermission().then((perm) => setNotificationPermission(perm)).catch(() => {});
    }

    if (!medicineName || !medicineDosage || !medicineDurationDays) {
      toast.error(t("appointments.complete_medicine"));
      return;
    }
    const durationDays = Number(medicineDurationDays);
    if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365) {
      toast.error(t("appointments.duration_error"));
      return;
    }
    const frequency = Number(medicineFrequency);
    if (!medicineFirstTime || (frequency === 2 && !medicineSecondTime)) {
      toast.error(t("appointments.time_required"));
      return;
    }
    const time = medicineFirstTime;
    const timeOfDay = frequency === 2 ? "morning" : medicineTimeOfDay;
    const secondTime = frequency === 2 ? medicineSecondTime : null;

    try {
      const res = await fetch(`${API_BASE_URL}/api/medications`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${getToken()}`,
        },
        body: JSON.stringify({
          name: medicineName,
          dosage: medicineDosage,
          time,
          time_of_day: timeOfDay,
          food_timing: medicineFoodTiming,
          duration_days: durationDays,
          frequency,
          second_time: secondTime,
          image: medicineImage,
        }),
      });
      if (!res.ok) throw new Error("Medication could not be saved");
      toast.success(t("appointments.medicine_added"));
      setMedicineName("");
      setMedicineDosage("");
      setMedicineTimeOfDay("morning");
      setMedicineFoodTiming("after_food");
      setMedicineDurationDays("1");
      setMedicineFrequency("1");
      setMedicineFirstTime("08:00");
      setMedicineSecondTime("20:00");
      setMedicineImage(null);
      fetchMedications();
    } catch {
      toast.error(t("appointments.medicine_save_error"));
    }
  };

  const deleteMedication = async (id: number) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/medications/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (!res.ok) throw new Error("Medication could not be deleted");
      setMedications((current) => current.filter((medication) => medication.id !== id));
      toast.success(t("appointments.medicine_deleted"));
    } catch {
      toast.error(t("appointments.medicine_delete_error"));
    }
  };

  const cancelAppointment = async (id: number) => {
    try {
      const res = await fetch(`${API_BASE_URL}/api/appointments/${id}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${getToken()}` },
      });
      if (res.ok) {
        toast.success(t("appointments.cancel_success"));
        fetchAppointments();
      }
    } catch (e) {
      toast.error(t("appointments.cancel_error"));
    }
  };

  return (
    <div className="flex h-[calc(100vh-4rem)] flex-col bg-transparent">
      <header className="flex items-center justify-between border-b border-border/60 glass px-4 py-3 sm:px-6">
        <div>
          <h1 className="text-sm font-semibold">{t("appointments.title")}</h1>
          <p className="text-xs text-muted-foreground">{t("appointments.subtitle")}</p>
        </div>
        <ThemeToggle />
      </header>

      <div className="flex-1 overflow-auto p-4 sm:p-6 space-y-6 max-w-5xl mx-auto w-full">
        {!bookingMode ? (
          <>
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold">{t("appointments.consultations")}</h2>
              <Button
                onClick={() => setBookingMode(true)}
                className="liquid-glass text-foreground shadow-soft hover:opacity-95 border border-border/50"
              >
                <Plus className="mr-2 h-4 w-4" /> {t("appointments.book_new")}
              </Button>
            </div>
            <Card className="grid gap-4 p-4 liquid-glass">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{t("appointments.medicine_title")}</h2>
                  <p className="text-xs text-muted-foreground">
                    {t("appointments.medicine_separate")}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {notificationPermission !== "granted" ? (
                    <Button variant="outline" size="sm" onClick={enableAppointmentReminders}>
                      <Bell className="mr-2 h-4 w-4" />
                      {t("appointments.enable_reminders")}
                    </Button>
                  ) : (
                    <Badge variant="outline" className="gap-1 border-emerald-500/40 text-emerald-400 py-1 px-2.5">
                      <Check className="h-3.5 w-3.5" /> Reminders On
                    </Badge>
                  )}
                  <Button
                    variant={soundEnabled ? "secondary" : "outline"}
                    size="sm"
                    onClick={() => void enableAlarmSound()}
                    className={soundEnabled ? "border border-primary/40 text-primary" : ""}
                  >
                    <Volume2 className="mr-2 h-4 w-4" />
                    {soundEnabled ? "Alarm Sound Active (Test)" : t("appointments.enable_sound")}
                  </Button>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-4">
                <div className="grid gap-1">
                  <label htmlFor="medicine-name" className="text-xs font-medium">
                    {t("appointments.medicine_name")}
                  </label>
                  <input
                    id="medicine-name"
                    type="search"
                    list="medicine-options"
                    placeholder={t("appointments.medicine_search")}
                    value={medicineName}
                    onChange={(event) => setMedicineName(event.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  />
                  <datalist id="medicine-options">
                    {MEDICINE_OPTIONS.map((medicine) => (
                      <option key={medicine} value={medicine} />
                    ))}
                  </datalist>
                </div>
                <input
                  type="text"
                  placeholder={t("appointments.medicine_dosage")}
                  value={medicineDosage}
                  onChange={(event) => setMedicineDosage(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                />
                <select
                  aria-label={t("appointments.medicine_time_of_day")}
                  value={medicineTimeOfDay}
                  onChange={(event) => setMedicineTimeOfDay(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="morning">{t("appointments.morning")}</option>
                  <option value="afternoon">{t("appointments.afternoon")}</option>
                  <option value="night">{t("appointments.night")}</option>
                </select>
                <select
                  aria-label={t("appointments.food_timing")}
                  value={medicineFoodTiming}
                  onChange={(event) => setMedicineFoodTiming(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="before_food">{t("appointments.before_food")}</option>
                  <option value="after_food">{t("appointments.after_food")}</option>
                </select>
                <select
                  aria-label={t("appointments.frequency")}
                  value={medicineFrequency}
                  onChange={(event) => setMedicineFrequency(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                >
                  <option value="1">{t("appointments.once_daily")}</option>
                  <option value="2">{t("appointments.twice_daily")}</option>
                </select>
                <label className="grid gap-1">
                  <span className="text-xs font-medium">{t("appointments.first_dose_time")}</span>
                  <input
                    type="time"
                    value={medicineFirstTime}
                    onChange={(event) => setMedicineFirstTime(event.target.value)}
                    className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                  />
                </label>
                {medicineFrequency === "2" && (
                  <label className="grid gap-1">
                    <span className="text-xs font-medium">
                      {t("appointments.second_dose_time")}
                    </span>
                    <input
                      type="time"
                      value={medicineSecondTime}
                      onChange={(event) => setMedicineSecondTime(event.target.value)}
                      className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                    />
                  </label>
                )}
                <input
                  type="number"
                  min="1"
                  max="365"
                  aria-label={t("appointments.duration_days")}
                  placeholder={t("appointments.duration_days")}
                  value={medicineDurationDays}
                  onChange={(event) => setMedicineDurationDays(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                />
                <label className="flex h-9 cursor-pointer items-center justify-center rounded-md border border-input bg-background px-3 text-sm">
                  {medicineImage
                    ? t("appointments.medicine_photo_added")
                    : t("appointments.medicine_photo")}
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      if (!file) return;
                      const reader = new FileReader();
                      reader.onload = () => setMedicineImage(String(reader.result));
                      reader.readAsDataURL(file);
                    }}
                  />
                </label>
              </div>
              <Button className="w-full sm:w-auto sm:justify-self-end" onClick={addMedication}>
                <Pill className="mr-2 h-4 w-4" />
                {t("appointments.add_medicine")}
              </Button>
              {medications.length > 0 && (
                <div className="grid gap-2 sm:grid-cols-2">
                  {medications.map((medication) => (
                    <div
                      key={medication.id}
                      className="flex items-center gap-3 rounded-lg border p-3"
                    >
                      {medication.image ? (
                        <img
                          src={medication.image}
                          alt={medication.name}
                          className="h-12 w-12 rounded-md object-cover"
                        />
                      ) : (
                        <Pill className="h-8 w-8 text-primary" />
                      )}
                      <div>
                        <p className="text-sm font-medium">{medication.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {medication.dosage} ·{" "}
                          {medication.frequency === 2
                            ? `${medication.time} + ${medication.second_time ?? "20:00"}`
                            : medication.time}
                          {medication.time_of_day === "night" && !medication.time.startsWith("2")
                            ? ` (${medication.time} PM)`
                            : ""}{" "}
                          · {t(`appointments.${medication.food_timing}`)} ·{" "}
                          {medication.duration_days > 0
                            ? `${medication.duration_days} ${t("appointments.days")}`
                            : t("appointments.unlimited")}
                        </p>
                      </div>
                      <div className="ml-auto flex items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8 text-xs border-primary/40 hover:bg-primary/10 gap-1 px-2.5"
                          onClick={() => triggerMedicationAlarm(medication)}
                          title="Preview alarm sound & modal"
                        >
                          <Bell className="h-3.5 w-3.5 text-primary" />
                          Test Alarm
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-muted-foreground hover:text-destructive"
                          onClick={() => void deleteMedication(medication.id)}
                          aria-label={t("appointments.delete_medicine")}
                        >
                          <X className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            {appointments.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-12 text-center border rounded-xl border-dashed glass">
                <Calendar className="h-12 w-12 text-muted-foreground mb-4" />
                <h3 className="text-lg font-medium">{t("appointments.no_appointments")}</h3>
                <p className="text-sm text-muted-foreground mt-1">
                  {t("appointments.no_upcoming")}
                </p>
              </div>
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {appointments.map((apt) => (
                  <Card
                    key={apt.id}
                    className="p-4 flex flex-col gap-4 relative group liquid-glass"
                  >
                    <div className="flex justify-between items-start">
                      <div className="flex items-center gap-3">
                        <div className="h-10 w-10 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                          <UserRound className="h-5 w-5" />
                        </div>
                        <div>
                          <p className="font-medium">{apt.doctor.name}</p>
                          <p className="text-xs text-muted-foreground">{apt.doctor.specialty}</p>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        <Badge variant="secondary" className="capitalize">
                          {apt.status}
                        </Badge>
                        <Button
                          variant="destructive"
                          size="sm"
                          className="h-6 px-2 text-[10px] opacity-0 group-hover:opacity-100 transition-opacity"
                          onClick={() => cancelAppointment(apt.id)}
                        >
                          {t("appointments.cancel")}
                        </Button>
                      </div>
                    </div>
                    <div className="flex flex-col gap-2 text-sm text-muted-foreground glass p-3 rounded-lg">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-4">
                          <div className="flex items-center gap-1.5">
                            <Calendar className="h-4 w-4 text-primary" /> {apt.date}
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Clock className="h-4 w-4 text-primary" /> {apt.time}
                          </div>
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            <div className="flex items-center gap-4">
              <Button variant="outline" onClick={() => setBookingMode(false)}>
                ← {t("appointments.back")}
              </Button>
              <h2 className="text-xl font-semibold">{t("appointments.select_doctor")}</h2>
            </div>
            <Card className="flex flex-wrap items-end gap-3 p-4 liquid-glass">
              <div className="grid gap-1">
                <label htmlFor="appointment-date" className="text-xs font-medium">
                  {t("appointments.date")}
                </label>
                <input
                  id="appointment-date"
                  type="date"
                  min={new Date().toISOString().slice(0, 10)}
                  value={appointmentDate}
                  onChange={(event) => setAppointmentDate(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                />
              </div>
              <div className="grid gap-1">
                <label htmlFor="appointment-time" className="text-xs font-medium">
                  {t("appointments.time")}
                </label>
                <input
                  id="appointment-time"
                  type="time"
                  value={appointmentTime}
                  onChange={(event) => setAppointmentTime(event.target.value)}
                  className="h-9 rounded-md border border-input bg-background px-3 text-sm"
                />
              </div>
              {notificationPermission !== "granted" && (
                <Button type="button" variant="outline" onClick={enableAppointmentReminders}>
                  <Bell className="mr-2 h-4 w-4" />
                  {t("appointments.enable_reminders")}
                </Button>
              )}
            </Card>
            <p className="text-sm text-muted-foreground">
              {appointmentDate && appointmentTime
                ? t("appointments.selected_slot", {
                    date: appointmentDate,
                    time: appointmentTime,
                  })
                : t("appointments.select_slot_first")}
            </p>
            <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {doctors.map((doc) => (
                <Card
                  key={doc.id}
                  className="p-5 flex flex-col gap-4 hover:border-primary/50 transition-colors liquid-glass"
                >
                  <div className="flex items-center gap-3">
                    <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center text-primary">
                      <UserRound className="h-6 w-6" />
                    </div>
                    <div>
                      <p className="font-semibold">{doc.name}</p>
                      <p className="text-sm text-muted-foreground">{doc.specialty}</p>
                    </div>
                  </div>
                  <div className="space-y-1.5 text-sm text-muted-foreground">
                    <div className="flex items-center gap-2">
                      <MapPin className="h-4 w-4" /> {doc.hospital}
                    </div>
                    <div className="flex items-center gap-2">
                      <Star className="h-4 w-4 text-yellow-500 fill-yellow-500" /> {doc.rating}{" "}
                      {t("appointments.rating")}
                    </div>
                  </div>
                  <Button
                    onClick={() => void bookAppointment(doc.id)}
                    disabled={!appointmentDate || !appointmentTime || bookingDoctorId !== null}
                    className="w-full mt-2"
                    variant="secondary"
                  >
                    {bookingDoctorId === doc.id
                      ? t("appointments.booking")
                      : t("appointments.book_consultation")}
                  </Button>
                </Card>
              ))}
            </div>
          </>
        )}
      </div>
      {alarmMedication && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <Card className="relative w-full max-w-sm animate-pulse border-primary/40 p-6 text-center shadow-2xl liquid-glass">
            <Button
              variant="ghost"
              size="icon"
              className="absolute right-2 top-2"
              onClick={() => {
                stopAlarmSound();
                setAlarmMedication(null);
              }}
              aria-label={t("appointments.dismiss_alarm")}
            >
              <X className="h-4 w-4" />
            </Button>
            {alarmMedication.image ? (
              <img
                src={alarmMedication.image}
                alt={alarmMedication.name}
                className="mx-auto mb-4 h-32 w-32 rounded-xl object-cover"
              />
            ) : (
              <Pill className="mx-auto mb-4 h-16 w-16 text-primary" />
            )}
            <h2 className="text-xl font-bold">{t("appointments.medicine_alarm")}</h2>
            <p className="mt-2 text-lg font-semibold">{alarmMedication.name}</p>
            <p className="text-sm text-muted-foreground">{alarmMedication.dosage}</p>
            <p className="mt-1 text-sm font-medium">
              {t(`appointments.${alarmMedication.time_of_day}`)} ·{" "}
              {t(`appointments.${alarmMedication.food_timing}`)}
            </p>
            {alarmMedication.duration_days > 0 && (
              <p className="text-xs text-muted-foreground">
                {alarmMedication.duration_days} {t("appointments.days")}
              </p>
            )}
            <Button
              className="mt-5 w-full"
              onClick={() => {
                stopAlarmSound();
                setAlarmMedication(null);
              }}
            >
              {t("appointments.dismiss_alarm")}
            </Button>
          </Card>
        </div>
      )}
    </div>
  );
}
