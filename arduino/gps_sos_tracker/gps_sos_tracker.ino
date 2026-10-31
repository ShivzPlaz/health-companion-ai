/*
 * GPS-Based SOS Emergency Tracking System
 * Hardware Configuration:
 *   - Arduino UNO
 *   - NEO-6M GPS Module:
 *       GPS TX -> Arduino Pin D4 (SoftwareSerial RX)
 *       GPS RX -> Arduino Pin D5 (SoftwareSerial TX)
 *   - 16x2 I2C LCD:
 *       LCD SDA -> Arduino Pin A4
 *       LCD SCL -> Arduino Pin A5
 *       I2C Address: 0x27 (or 0x3F)
 *   - SOS Push Button:
 *       Pin D2 (configured with INPUT_PULLUP, other terminal to GND)
 *   - USB Serial:
 *       Baud rate: 115200
 *
 * Output Format: JSON Lines
 * {"latitude":13.014432,"longitude":77.462783,"satellites":5,"gps_fix":true,"sos_active":false}
 */

#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <SoftwareSerial.h>

// Pins
const int GPS_RX_PIN = 4; // Arduino RX (connects to GPS TX)
const int GPS_TX_PIN = 5; // Arduino TX (connects to GPS RX)
const int SOS_BUTTON_PIN = 2; // SOS Push Button to GND

// Software serial for GPS
SoftwareSerial gpsSerial(GPS_RX_PIN, GPS_TX_PIN);

// 16x2 I2C LCD (address 0x27 is standard, 0x3F is alternate)
LiquidCrystal_I2C lcd(0x27, 16, 2);

// State variables
double currentLat = 0.0;
double currentLng = 0.0;
int currentSatellites = 0;
bool currentGpsFix = false;
bool sosActive = false;

// Debounce & timing
unsigned long lastSerialSendTime = 0;
unsigned long lastLcdUpdateTime = 0;
const unsigned long SEND_INTERVAL_MS = 1000;

// NMEA sentence buffer
char nmeaSentence[120];
int nmeaIndex = 0;

void setup() {
  // Initialize USB Serial for web dashboard communication
  Serial.begin(115200);
  
  // Initialize GPS SoftwareSerial (NEO-6M default is 9600 baud)
  gpsSerial.begin(9600);

  // Initialize SOS Button with internal pullup (pressed = LOW)
  pinMode(SOS_BUTTON_PIN, INPUT_PULLUP);

  // Initialize I2C LCD
  Wire.begin();
  lcd.init();
  lcd.backlight();
  lcd.clear();
  lcd.setCursor(0, 0);
  lcd.print("GPS SOS Tracker");
  lcd.setCursor(0, 1);
  lcd.print("Initializing...");
  delay(1500);
  lcd.clear();
}

// Convert NMEA DDMM.MMMM to Decimal Degrees
double parseCoordinate(const char* raw, char dir) {
  if (!raw || strlen(raw) < 4) return 0.0;
  
  double rawVal = atof(raw);
  int degrees = (int)(rawVal / 100.0);
  double minutes = rawVal - (degrees * 100.0);
  double decimal = degrees + (minutes / 60.0);
  
  if (dir == 'S' || dir == 'W') {
    decimal = -decimal;
  }
  return decimal;
}

// Simple token extractor without dynamic memory
bool extractToken(const char* src, int tokenIndex, char* dest, int maxLen) {
  int curIndex = 0;
  int startPos = 0;
  int len = strlen(src);

  for (int i = 0; i <= len; i++) {
    if (src[i] == ',' || src[i] == '*' || src[i] == '\0') {
      if (curIndex == tokenIndex) {
        int tokenLen = i - startPos;
        if (tokenLen >= maxLen) tokenLen = maxLen - 1;
        strncpy(dest, src + startPos, tokenLen);
        dest[tokenLen] = '\0';
        return true;
      }
      curIndex++;
      startPos = i + 1;
    }
  }
  dest[0] = '\0';
  return false;
}

// Process NMEA sentences ($GPRMC or $GNRMC, $GPGGA or $GNGGA)
void processNmeaSentence(const char* sentence) {
  if (strncmp(sentence, "$GPRMC", 6) == 0 || strncmp(sentence, "$GNRMC", 6) == 0) {
    // $GPRMC,hhmmss.ss,A,llll.ll,a,yyyyy.yy,a,x.x,x.x,ddmmyy,,,a*hh
    char statusStr[4];
    extractToken(sentence, 2, statusStr, sizeof(statusStr));
    
    if (statusStr[0] == 'A') { // 'A' = Valid Fix, 'V' = Warning / Void
      char latStr[16], latDir[4], lngStr[16], lngDir[4];
      extractToken(sentence, 3, latStr, sizeof(latStr));
      extractToken(sentence, 4, latDir, sizeof(latDir));
      extractToken(sentence, 5, lngStr, sizeof(lngStr));
      extractToken(sentence, 6, lngDir, sizeof(lngDir));

      if (strlen(latStr) > 0 && strlen(lngStr) > 0) {
        currentLat = parseCoordinate(latStr, latDir[0]);
        currentLng = parseCoordinate(lngStr, lngDir[0]);
        currentGpsFix = true;
      }
    } else {
      currentGpsFix = false;
    }
  } 
  else if (strncmp(sentence, "$GPGGA", 6) == 0 || strncmp(sentence, "$GNGGA", 6) == 0) {
    // $GPGGA,hhmmss.ss,llll.ll,a,yyyyy.yy,a,x,xx,x.x,x.x,M,x.x,M,x.x,xxxx*hh
    char fixQuality[4];
    char satsStr[8];
    extractToken(sentence, 6, fixQuality, sizeof(fixQuality));
    extractToken(sentence, 7, satsStr, sizeof(satsStr));

    int fixVal = atoi(fixQuality);
    if (fixVal > 0) {
      currentGpsFix = true;
      char latStr[16], latDir[4], lngStr[16], lngDir[4];
      extractToken(sentence, 2, latStr, sizeof(latStr));
      extractToken(sentence, 3, latDir, sizeof(latDir));
      extractToken(sentence, 4, lngStr, sizeof(lngStr));
      extractToken(sentence, 5, lngDir, sizeof(lngDir));
      if (strlen(latStr) > 0 && strlen(lngStr) > 0) {
        currentLat = parseCoordinate(latStr, latDir[0]);
        currentLng = parseCoordinate(lngStr, lngDir[0]);
      }
    }
    currentSatellites = atoi(satsStr);
  }
}

void loop() {
  // Read incoming characters from GPS NEO-6M
  while (gpsSerial.available() > 0) {
    char c = gpsSerial.read();
    if (c == '$') {
      nmeaIndex = 0;
      nmeaSentence[nmeaIndex++] = c;
    } else if (c == '\n' || c == '\r') {
      if (nmeaIndex > 0) {
        nmeaSentence[nmeaIndex] = '\0';
        processNmeaSentence(nmeaSentence);
        nmeaIndex = 0;
      }
    } else {
      if (nmeaIndex < sizeof(nmeaSentence) - 1) {
        nmeaSentence[nmeaIndex++] = c;
      }
    }
  }

  // Read SOS button (active LOW with INPUT_PULLUP)
  sosActive = (digitalRead(SOS_BUTTON_PIN) == LOW);

  unsigned long now = millis();

  // Periodic JSON output to USB Serial every SEND_INTERVAL_MS
  if (now - lastSerialSendTime >= SEND_INTERVAL_MS) {
    lastSerialSendTime = now;
    
    Serial.print("{\"latitude\":");
    if (currentGpsFix) {
      Serial.print(currentLat, 6);
    } else {
      Serial.print("null");
    }
    Serial.print(",\"longitude\":");
    if (currentGpsFix) {
      Serial.print(currentLng, 6);
    } else {
      Serial.print("null");
    }
    Serial.print(",\"satellites\":");
    Serial.print(currentSatellites);
    Serial.print(",\"gps_fix\":");
    Serial.print(currentGpsFix ? "true" : "false");
    Serial.print(",\"sos_active\":");
    Serial.print(sosActive ? "true" : "false");
    Serial.println("}");
  }

  // Periodic LCD update (every 500ms to avoid LCD flicker)
  if (now - lastLcdUpdateTime >= 500) {
    lastLcdUpdateTime = now;

    lcd.setCursor(0, 0);
    if (currentGpsFix) {
      lcd.print("Lat:");
      lcd.print(currentLat, 4);
      lcd.print("   ");
    } else {
      lcd.print("GPS: Searching..");
    }

    lcd.setCursor(0, 1);
    if (sosActive) {
      lcd.print("!! SOS ACTIVE !!");
    } else if (currentGpsFix) {
      lcd.print("Lng:");
      lcd.print(currentLng, 4);
      lcd.print("   ");
    } else {
      lcd.print("Sats: ");
      lcd.print(currentSatellites);
      lcd.print(" Fix: No  ");
    }
  }
}
