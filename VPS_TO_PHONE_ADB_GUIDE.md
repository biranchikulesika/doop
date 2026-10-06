# ADB over Tailscale Setup

## 1. Connect phone via USB

Enable **USB Debugging** from:

Developer Options → USB Debugging

Verify the device:

```bash
adb devices
```

## 2. Enable ADB over TCP/IP

Run:

```bash
adb tcpip 5555
```

Expected:

```text
restarting in TCP mode port: 5555
```

## 3. Get the phone's Tailscale IP

On the phone, open Tailscale and note its IP:

```text
100.x.x.x
```

## 4. Connect from the VPS

On the VPS:

```bash
adb connect 100.x.x.x:5555
```

Then verify:

```bash
adb devices
```

Expected:

```text
100.x.x.x:5555    device
```

## 5. USB can now be disconnected

Once ADB is connected through Tailscale:

```text
VPS ── Tailscale ──> Android Phone
```

Useful commands:

```bash
adb shell
adb install app.apk
adb logcat
adb devices
```

> Note: ADB over TCP/IP may stop after the phone reboots or depending on Android's debugging settings. If that happens, reconnect via USB and run `adb tcpip 5555` again.
