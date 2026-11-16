# WattWise PZEM hardware setup

The WattWise sketch is `hardware/WattWiseDemo/WattWiseDemo.ino`. It uses the installed `PZEM004Tv30` library and posts only validated `source: "hardware"` samples to the WattWise backend. It does not generate substitute readings.

## Configure Wi-Fi and API address

In `hardware/WattWiseDemo`, copy `secrets.example.h` to `secrets.h` (or edit the local placeholder `secrets.h`). Set:

- `WATTWISE_WIFI_SSID` and `WATTWISE_WIFI_PASSWORD` to the ESP32's 2.4 GHz Wi-Fi network.
- Keep the configured API URL as a fallback. The firmware discovers the WattWise API on the local network with mDNS, so it can follow a changed computer IP without editing or re-uploading the sketch.

`secrets.h` is ignored by Git. Keep real credentials in that local file only.

The phone, ESP32, and backend computer must be on the same LAN, with multicast/mDNS allowed and client isolation disabled. Allow inbound TCP port 5000 on the backend computer if its firewall blocks the ESP32. mDNS does not cross routers/VLANs; if you change to another Wi-Fi network, update the ESP32's Wi-Fi credentials.

## Start the services

Backend PowerShell:

```powershell
cd D:\3.2\iot\singlepoint\WattWise\backend
npm start
```

Mobile app PowerShell:

```powershell
cd D:\3.2\iot\singlepoint\WattWise\mobile
npm start
```

In Expo development, the app uses the current Metro host address automatically. If you set `EXPO_PUBLIC_API_URL` explicitly, remove it when changing LANs or set it to the backend URL. Restart Expo after switching networks.

## Arduino IDE setup and upload

1. Open `hardware/WattWiseDemo/WattWiseDemo.ino` in Arduino IDE.
2. In **Boards Manager**, install **esp32 by Espressif Systems** if it is not already installed.
3. In **Library Manager**, search for and install **PZEM004Tv30** (the `mandulaj` library).
4. Confirm `hardware/WattWiseDemo/secrets.h` exists beside the sketch and has your Wi-Fi and backend URL values.
5. Connect the ESP32 by USB. In **Tools → Board**, select **ESP32 Dev Module** (or the matching DevKit V1 entry). In **Tools → Port**, select the ESP32 COM port.
6. Click **Verify** to compile, then **Upload** to flash the board.
7. Open **Tools → Serial Monitor**, set baud to **115200**, and press the ESP32 reset button.

If compilation still reports `secrets.h: No such file`, ensure the IDE opened the sketch from `D:\3.2\iot\singlepoint\WattWise\hardware\WattWiseDemo` and that `secrets.h` is physically in that same folder. The checked-in `secrets.example.h` is only a template; the sketch includes `secrets.h`.

## Verify real readings

Check Serial Monitor for Wi-Fi state, mDNS discovery (`Discovered WattWise backend at ...`), PZEM voltage/current/active power/meter energy/power factor/frequency, and HTTP response codes. HTTP 201 means MongoDB stored a new sample. PZEM errors are printed and no reading is posted.

Check `GET /api/health`, `GET /api/device/status`, `GET /api/readings/latest?deviceId=wattwise-esp32&source=hardware`, and `GET /api/readings/history?deviceId=wattwise-esp32&source=hardware`. The dashboard shows ESP32, PZEM, and backend states separately and uses only hardware-source records.

For accurate daily/month-to-date consumption, the backend needs a hardware reading before the period boundary as the PZEM cumulative-energy baseline. A period total is withheld when the baseline is missing or the PZEM counter reset.

## Electrical safety

Keep the UART pin mapping as wired: PZEM TX to ESP32 GPIO16 (UART2 RX), and PZEM RX to ESP32 GPIO17 (UART2 TX). Use a suitable logic-level shifter for the PZEM UART and do not connect a 5 V signal directly to ESP32 GPIO. The PZEM also needs its specified AC measurement connection. Mains wiring must be installed and checked by a qualified person or lab supervisor with power disconnected and proper enclosure/isolation in place.
