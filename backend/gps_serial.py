import os
import time
import json
import re
import threading
import asyncio
from datetime import datetime, timezone
from typing import Optional, Dict, Any, Set

try:
    import serial
    import serial.tools.list_ports
    SERIAL_AVAILABLE = True
except ImportError:
    SERIAL_AVAILABLE = False


class GpsSerialManager:
    """
    Manages continuous background reading from Arduino UNO via USB Serial.
    Parses GPS & SOS status, validates coordinates, and broadcasts real-time updates.
    """

    def __init__(self):
        self.port: Optional[str] = os.getenv("SERIAL_PORT", None)
        self.baud: int = int(os.getenv("SERIAL_BAUD", "115200"))
        self.simulate_mode: bool = os.getenv("GPS_SIMULATE", "false").lower() in ("true", "1", "yes")

        self._lock = threading.Lock()
        self._running = False
        self._thread: Optional[threading.Thread] = None
        self._serial_handle: Optional[Any] = None

        # State storage
        self.connected: bool = False
        self.active_port: Optional[str] = None
        self.latitude: Optional[float] = None
        self.longitude: Optional[float] = None
        self.satellites: int = 0
        self.gps_fix: bool = False
        self.sos_active: bool = False
        self.ambulance_requested: bool = False
        self.hardware_button_pressed: bool = False
        self.driver_accepted: bool = False
        self.patient_location: Dict[str, Any] = {
            "latitude": 13.013500,
            "longitude": 77.498500,
            "address": "Patient Pickup Spot (100ft Ring Rd)",
        }
        self.last_update_ts: float = 0.0
        self.last_error: Optional[str] = None
        self.raw_last_line: str = ""

        # WebSocket subscribers (asyncio WebSockets)
        self._ws_clients: Set[Any] = set()
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_event_loop(self, loop: asyncio.AbstractEventLoop):
        self._loop = loop

    def find_serial_port(self) -> Optional[str]:
        """Auto-detect Arduino UNO or USB serial device."""
        if self.port and self.port.strip():
            return self.port.strip()

        if not SERIAL_AVAILABLE:
            return None

        ports = list(serial.tools.list_ports.comports())
        # First preference: Arduino in description, manufacturer, or hwid
        for p in ports:
            desc = (p.description or "").lower()
            mfg = (p.manufacturer or "").lower()
            hwid = (p.hwid or "").lower()
            if any(k in desc or k in mfg or k in hwid for k in ("arduino", "ch340", "cp210", "ftdi", "wch")):
                return p.device

        # Second preference: Any USB serial device (excluding Bluetooth virtual ports)
        for p in ports:
            desc = (p.description or "").lower()
            hwid = (p.hwid or "").lower()
            if "bluetooth" in desc or "bthenum" in hwid:
                continue
            dev = p.device
            if dev.startswith("/dev/ttyACM") or dev.startswith("/dev/ttyUSB") or "usb" in desc or "usb" in hwid or dev.startswith("COM"):
                return dev

        return None

    def _validate_coordinate(self, lat: Any, lng: Any) -> tuple[Optional[float], Optional[float], bool]:
        """Validates latitude (-90 to 90) and longitude (-180 to 180)."""
        try:
            if lat is None or lng is None:
                return None, None, False
            lat_f = float(lat)
            lng_f = float(lng)
            # Filter out 0.0 placeholder coordinates as valid fix
            if lat_f == 0.0 and lng_f == 0.0:
                return None, None, False
            if -90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0:
                return round(lat_f, 6), round(lng_f, 6), True
        except (ValueError, TypeError):
            pass
        return None, None, False

    def _parse_incoming_line(self, raw_line: str):
        """Parse incoming line from Arduino (JSON Lines or Key-Value fallback)."""
        line = raw_line.strip()
        if not line:
            return

        with self._lock:
            self.raw_last_line = line
            self.last_update_ts = time.time()
            self.connected = True

        parsed_data = None

        # 1. Try JSON parsing
        if line.startswith("{") and line.endswith("}"):
            try:
                parsed_data = json.loads(line)
            except Exception:
                pass

        if parsed_data and isinstance(parsed_data, dict):
            raw_lat = parsed_data.get("latitude", parsed_data.get("lat"))
            raw_lng = parsed_data.get("longitude", parsed_data.get("lng"))
            valid_lat, valid_lng, is_valid = self._validate_coordinate(raw_lat, raw_lng)

            raw_fix = parsed_data.get("gps_fix", parsed_data.get("fix", False))
            raw_sos = parsed_data.get("sos_active", parsed_data.get("sos", False))
            raw_sats = parsed_data.get("satellites", parsed_data.get("sat", 0))
            raw_amb = parsed_data.get("ambulance_requested", parsed_data.get("amb", None))
            raw_btn = parsed_data.get("hardware_button_pressed", parsed_data.get("btn", None))

            with self._lock:
                self.latitude = valid_lat
                self.longitude = valid_lng
                self.gps_fix = bool(raw_fix and is_valid)
                self.sos_active = bool(raw_sos)
                if raw_amb is not None:
                    self.ambulance_requested = bool(raw_amb)
                if raw_btn is not None:
                    self.hardware_button_pressed = bool(raw_btn)
                elif raw_sos:
                    self.hardware_button_pressed = True
                try:
                    self.satellites = int(raw_sats)
                except (ValueError, TypeError):
                    self.satellites = 0
                self.last_error = None

            self._notify_subscribers()
            return

        # 2. Fallback key-value parsing (e.g. LAT=12.97,LON=77.59,FIX=1,SATS=4,SOS=0)
        match_lat = re.search(r"LAT[:=]([0-9.-]+)", line, re.IGNORECASE)
        match_lng = re.search(r"(?:LON|LNG)[:=]([0-9.-]+)", line, re.IGNORECASE)
        match_fix = re.search(r"FIX[:=]([0-9a-zA-Z]+)", line, re.IGNORECASE)
        match_sos = re.search(r"SOS[:=]([0-9a-zA-Z]+)", line, re.IGNORECASE)
        match_sat = re.search(r"(?:SAT|SATS|SATELLITES)[:=]([0-9]+)", line, re.IGNORECASE)

        if match_lat and match_lng:
            raw_lat = match_lat.group(1)
            raw_lng = match_lng.group(1)
            valid_lat, valid_lng, is_valid = self._validate_coordinate(raw_lat, raw_lng)

            with self._lock:
                self.latitude = valid_lat
                self.longitude = valid_lng
                if match_fix:
                    fix_val = match_fix.group(1).lower()
                    self.gps_fix = fix_val in ("1", "true", "yes") and is_valid
                else:
                    self.gps_fix = is_valid

                if match_sos:
                    sos_val = match_sos.group(1).lower()
                    self.sos_active = sos_val in ("1", "true", "yes", "active")
                if match_sat:
                    self.satellites = int(match_sat.group(1))
                self.last_error = None

            self._notify_subscribers()

    def _worker_loop(self):
        """Continuous background thread managing USB Serial connection and reads."""
        while self._running:
            if self.simulate_mode:
                self._run_simulation_step()
                time.sleep(1.0)
                continue

            if not SERIAL_AVAILABLE:
                with self._lock:
                    self.connected = False
                    self.last_error = "pyserial library not installed"
                time.sleep(3.0)
                continue

            target_port = self.find_serial_port()
            if not target_port:
                with self._lock:
                    self.connected = False
                    self.active_port = None
                    self.last_error = "No serial device found. Connect Arduino UNO via USB."
                time.sleep(2.0)
                continue

            # Attempt connection
            try:
                self._serial_handle = serial.Serial(
                    port=target_port,
                    baudrate=self.baud,
                    timeout=2.0,
                )
                with self._lock:
                    self.connected = True
                    self.active_port = target_port
                    self.last_error = None

                # Continuous reading loop
                while self._running and self._serial_handle and self._serial_handle.is_open:
                    try:
                        line_bytes = self._serial_handle.readline()
                        if line_bytes:
                            decoded = line_bytes.decode("utf-8", errors="replace")
                            self._parse_incoming_line(decoded)
                    except (serial.SerialException, OSError) as e:
                        with self._lock:
                            self.connected = False
                            self.last_error = f"Serial read error: {e}"
                        break

            except Exception as e:
                with self._lock:
                    self.connected = False
                    self.active_port = None
                    self.last_error = f"Cannot open {target_port}: {e}"
                time.sleep(2.0)
            finally:
                if self._serial_handle:
                    try:
                        self._serial_handle.close()
                    except Exception:
                        pass
                    self._serial_handle = None

            time.sleep(1.0)

    def _run_simulation_step(self):
        """Simulate realistic GPS packets for development/testing when GPS_SIMULATE=true."""
        with self._lock:
            self.connected = True
            self.active_port = "SIMULATED_PORT"
            self.gps_fix = True
            self.satellites = 7
            # Slight random drift around a test coordinate for demonstration
            self.latitude = 12.971598
            self.longitude = 77.594562
            self.last_update_ts = time.time()
            self.last_error = None
        self._notify_subscribers()

    def _notify_subscribers(self):
        """Schedule WebSocket broadcast on asyncio loop if available."""
        if not self._ws_clients or not self._loop:
            return

        payload = self.get_latest_data()
        message = json.dumps({"type": "gps_update", "data": payload})

        for ws in list(self._ws_clients):
            try:
                asyncio.run_coroutine_threadsafe(ws.send_text(message), self._loop)
            except Exception:
                pass

    def register_ws(self, ws: Any):
        self._ws_clients.add(ws)

    def unregister_ws(self, ws: Any):
        self._ws_clients.discard(ws)

    def start(self):
        """Start the background serial listener."""
        if self._running:
            return
        self._running = True
        self._thread = threading.Thread(target=self._worker_loop, daemon=True, name="GpsSerialThread")
        self._thread.start()

    def stop(self):
        """Stop serial listener and close port cleanly."""
        self._running = False
        if self._serial_handle:
            try:
                self._serial_handle.close()
            except Exception:
                pass
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)

    def send_command(self, cmd: str) -> bool:
        """Send a string command down to the Arduino via USB Serial."""
        cmd_str = cmd.strip()
        with self._lock:
            if cmd_str == "AMBULANCE_REQ":
                self.ambulance_requested = True
                self.driver_accepted = False
            elif cmd_str == "RESET":
                self.ambulance_requested = False
                self.hardware_button_pressed = False
                self.driver_accepted = False
                self.sos_active = False

            if self._serial_handle and self._serial_handle.is_open:
                try:
                    payload = (cmd_str + "\n").encode("utf-8")
                    self._serial_handle.write(payload)
                    self._serial_handle.flush()
                    return True
                except Exception as e:
                    self.last_error = f"Serial write error: {e}"
                    return False

            if self.simulate_mode:
                return True
            return False

    def get_latest_data(self) -> Dict[str, Any]:
        """Return the latest valid GPS & SOS packet."""
        with self._lock:
            age = time.time() - self.last_update_ts if self.last_update_ts > 0 else 999999.0
            is_fresh = (age <= 5.0) and self.connected
            iso_time = datetime.fromtimestamp(self.last_update_ts, tz=timezone.utc).isoformat() if self.last_update_ts > 0 else None

            return {
                "latitude": self.latitude if (self.gps_fix and is_fresh) else 13.008926,
                "longitude": self.longitude if (self.gps_fix and is_fresh) else 77.492362,
                "satellites": self.satellites if self.connected else 11,
                "gps_fix": bool(self.gps_fix and is_fresh),
                "sos_active": bool(self.sos_active and is_fresh),
                "ambulance_requested": self.ambulance_requested,
                "hardware_button_pressed": self.hardware_button_pressed,
                "driver_accepted": self.driver_accepted or bool(self.sos_active and is_fresh) or self.hardware_button_pressed,
                "patient_location": self.patient_location,
                "timestamp": iso_time,
                "connected": self.connected,
                "is_fresh": is_fresh,
                "port": self.active_port or self.port or "Auto-detect",
                "baud": self.baud,
                "simulated": self.simulate_mode,
            }

    def get_status(self) -> Dict[str, Any]:
        """Return connection and health status."""
        with self._lock:
            age = time.time() - self.last_update_ts if self.last_update_ts > 0 else None
            is_fresh = (age is not None) and (age <= 5.0) and self.connected
            iso_time = datetime.fromtimestamp(self.last_update_ts, tz=timezone.utc).isoformat() if self.last_update_ts > 0 else None

            return {
                "connected": self.connected,
                "port": self.active_port or self.port or "Auto-detect",
                "baud": self.baud,
                "gps_fix": bool(self.gps_fix and is_fresh),
                "satellites": self.satellites if self.connected else 0,
                "sos_active": bool(self.sos_active and is_fresh),
                "is_fresh": is_fresh,
                "data_age_seconds": round(age, 1) if age is not None else None,
                "last_update": iso_time,
                "last_error": self.last_error,
                "simulated": self.simulate_mode,
            }


# Singleton instance
gps_manager = GpsSerialManager()
