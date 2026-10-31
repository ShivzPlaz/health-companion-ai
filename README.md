# GPS-Based SOS Emergency Tracking System

A complete hardware-integrated GPS Emergency Tracking and SOS Monitoring system combining an **Arduino UNO** with a modern **React + FastAPI Web Command Center**.

The system reads live GPS coordinates and physical SOS push button activations from an Arduino UNO over USB Serial (115200 baud) and visualizes the emergency beacon on an interactive OpenStreetMap Leaflet map in real time.

---

## 1. Hardware Architecture & Wiring

### Hardware Components
* **Microcontroller:** Arduino UNO
* **GPS Receiver:** u-blox NEO-6M GPS Module
* **Display:** 16×2 I2C Character LCD (HD44780 with PCF8574 I2C Backpack)
* **Emergency Input:** Physical Momentary Push Button (SOS trigger)
* **Connection:** Standard USB Type-A to Type-B Cable (No SIM card, SMS, or cellular dependency required)

### Pin Connections

| Component | Pin | Arduino UNO Pin | Notes |
| :--- | :--- | :--- | :--- |
| **NEO-6M GPS** | VCC | 5V | Power supply |
| **NEO-6M GPS** | GND | GND | Ground |
| **NEO-6M GPS** | TX | **Pin D4** | Arduino SoftwareSerial RX |
| **NEO-6M GPS** | RX | **Pin D5** | Arduino SoftwareSerial TX |
| **16×2 I2C LCD** | VCC | 5V | Display Power |
| **16×2 I2C LCD** | GND | GND | Display Ground |
| **16×2 I2C LCD** | SDA | **Pin A4** | I2C Data line |
| **16×2 I2C LCD** | SCL | **Pin A5** | I2C Clock line |
| **SOS Push Button**| Terminal 1 | **Pin D2** | Configured with `INPUT_PULLUP` |
| **SOS Push Button**| Terminal 2 | **GND** | Pressed connects D2 to GND (Active LOW) |

---

## 2. Software Prerequisites

* **Operating System:** Linux, macOS, or Windows
* **Node.js:** v18.0.0 or newer (v20+ recommended)
* **Python:** 3.10, 3.11, 3.12, 3.13, or 3.14
* **Arduino IDE:** v2.0 or newer (or Arduino CLI)

---

## 3. Arduino Sketch Upload Instructions

1. Open the Arduino IDE.
2. In Arduino IDE Library Manager (**Sketch** → **Include Library** → **Manage Libraries...**):
   * Install **LiquidCrystal I2C** (by Frank de Brabander or Marco Schwartz).
   * *Note: No TinyGPS library is required!* The sketch parses standard NMEA `$GPRMC` and `$GPGGA` sentences natively to eliminate third-party dependency issues.
3. Open the sketch located in this repository:
   ```
   arduino/gps_sos_tracker/gps_sos_tracker.ino
   ```
4. In the Arduino IDE menu:
   * Select **Tools** → **Board** → **Arduino Uno**
   * Select **Tools** → **Port** → Choose your Arduino port (e.g., `/dev/ttyACM0` or `/dev/ttyUSB0` on Linux, `COM3`/`COM4` on Windows).
5. Click **Upload** (Ctrl + U / Cmd + U).
6. **IMPORTANT:** Once uploaded, **close the Arduino IDE Serial Monitor**. The Python backend needs exclusive access to the USB serial port.

---

## 4. Setup & Running the Project

### Step 1: Backend Installation & Configuration

1. Open a terminal and navigate to the project directory:
   ```bash
   cd /home/shivashankar/Downloads/health-companion-ai/backend
   ```

2. Activate the Python virtual environment:
   * **Linux / macOS:**
     ```bash
     source .venv/bin/activate
     ```
   * **Windows:**
     ```cmd
     .venv\Scripts\activate
     ```

3. Ensure dependencies are installed:
   ```bash
   pip install -r requirements.txt
   ```

4. *(Optional)* Configure Serial Port & Baud Rate:
   By default, the backend automatically detects your Arduino on Linux (`/dev/ttyACM0`, `/dev/ttyUSB0`) and Windows (`COM3`–`COM10`) at **115200 baud**.
   To override manually, specify environment variables:
   * Linux: `export SERIAL_PORT=/dev/ttyACM0`
   * Windows: `set SERIAL_PORT=COM3`

5. Start the FastAPI backend:
   ```bash
   uvicorn main:app --host 0.0.0.0 --port 8000 --reload
   ```
   * The API and WebSocket server will run on `http://localhost:8000`.
   * Swagger Documentation is accessible at `http://localhost:8000/docs`.

---

### Step 2: Frontend Installation & Launch

1. In a second terminal, navigate to the project root:
   ```bash
   cd /home/shivashankar/Downloads/health-companion-ai
   ```

2. Start the Vite development server:
   ```bash
   npm run dev
   ```

3. Open your browser and navigate to:
   * **GPS SOS Dashboard:** [http://localhost:8080/gps-tracker](http://localhost:8080/gps-tracker)
   * **Emergency Command Center:** [http://localhost:8080/emergency](http://localhost:8080/emergency)
   * **Home / Health Companion:** [http://localhost:8080/](http://localhost:8080/)

---

### Quick Launch (Both Services in One Command)

You can launch both services together using the included startup script:
```bash
cd /home/shivashankar/Downloads/health-companion-ai
./start.sh
```

---

## 5. API Endpoints

The backend provides real-time REST and streaming endpoints:

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/health` | `GET` | Health check and GPS serial status |
| `/api/gps` | `GET` | Latest validated latitude, longitude, satellites, fix status, and SOS state |
| `/api/status` | `GET` | Hardware connection status, active port, baud rate, and data freshness |
| `/api/stream` | `GET` | Server-Sent Events (SSE) live data stream |
| `/ws/gps` | `WebSocket` | Real-time bi-directional streaming channel for frontend map |

---

## 6. How to Test the Complete System

### 1. Hardware Connection Check
* When you plug in the Arduino via USB, the 16×2 LCD will display:
  * Line 1: `GPS: Searching..`
  * Line 2: `Sats: 0 Fix: No`
* The web dashboard at `http://localhost:8080/gps-tracker` will immediately switch from `Arduino Disconnected` (Red) to `Connected (No GPS Fix)` (Amber) with USB Serial connected at 115200 baud.

### 2. Testing GPS Reception (Fix Acquisition)
* Satellite GPS signals cannot penetrate dense concrete roofs.
* Place the NEO-6M ceramic patch antenna near an open window or outdoors with the metal antenna face pointing directly toward the open sky.
* The tiny green LED on the NEO-6M board will begin **blinking once per second** when a valid 1PPS fix is locked (typically takes 60–180 seconds on first cold boot).
* Once fixed:
  * The LCD displays live coordinates: `Lat: 13.0144` and `Lng: 77.4627`.
  * The web dashboard map automatically centers onto your actual GPS location with a live marker.
  * Satellites count updates (typically 4–9 satellites).

### 3. Testing the Physical SOS Button
* Press and hold the push button connected to Arduino pin **D2**.
* The Arduino LCD immediately updates to display: `!! SOS ACTIVE !!`.
* The web dashboard displays a **pulsing red Emergency Banner**, activates an audio warning alarm, marks the map pin with a pulsing red emergency indicator, and logs the trigger into the **SOS Event History** with coordinates and timestamp.
* Clicking **"Acknowledge Alert"** silences the visual notification on screen while respecting the physical button as the source of truth.

---

## 7. Troubleshooting Guide

### Issue: `Permission denied: '/dev/ttyACM0'` (Linux)
* **Cause:** Your user account does not have read/write access to dialout serial devices.
* **Fix:** Add your user to the `dialout` group and re-login:
  ```bash
  sudo usermod -a -G dialout $USER
  ```
  Then log out and log back in, or run `sudo chmod 666 /dev/ttyACM0`.

### Issue: `Device or resource busy` / Serial port conflict
* **Cause:** Another program is holding the serial port open (e.g. Arduino IDE Serial Monitor or an old Python instance).
* **Fix:** Close the Arduino IDE Serial Monitor window. Kill any orphaned python serial listeners:
  ```bash
  fuser -k /dev/ttyACM0 /dev/ttyUSB0
  ```

### Issue: "Waiting for GPS Satellite Lock" remains on screen
* **Cause:** The NEO-6M GPS receiver requires direct line-of-sight to at least 4 GPS satellites.
* **Fix:**
  1. Move the antenna outdoors or onto a window ledge.
  2. Verify wiring: GPS TX connects to Arduino **Pin 4**, GPS RX connects to Arduino **Pin 5**.
  3. Ensure the green fix LED on the NEO-6M module begins blinking.

### Issue: Map tiles not loading
* **Cause:** OpenStreetMap raster tiles require active internet access.
* **Fix:** Ensure your computer has internet access. Note: GPS location tracking itself operates 100% locally from the Arduino hardware through USB without internet or SIM cards.

