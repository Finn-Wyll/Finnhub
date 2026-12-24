# Finnhub on a Samsung TV

Samsung TVs run Tizen, not Android, so there is no APK. This folder is a Tizen web app
(`.wgt`) that opens the live site full screen, with its own icon in the TV's apps. It loads
`https://finnhub.finnleyzenzo.workers.dev/?app=tizen`, so every deploy reaches the TV without
reinstalling. Inside the app the site handles the remote's Back key itself (`isTizenApp()` in
`src/lib/input.ts`).

Samsung only installs apps signed with a certificate made for your Samsung account and your TV,
so the signing has to happen on your computer. It takes about half an hour the first time.

## 1. Turn on Developer Mode on the TV

1. Find your computer's local IP address (on a Mac: System Settings > Wi-Fi > Details).
2. On the TV open **Apps**, then type **1 2 3 4 5** with the remote's number keys (or the
   on-screen number pad).
3. Switch **Developer mode** On, enter your computer's IP, choose OK, and restart the TV
   (hold the power button until it turns off and on again).
4. Note the TV's IP: Settings > General > Network > Network Status > IP Settings.

## 2. Install Tizen Studio on your computer

1. Download **Tizen Studio with CLI** from developer.tizen.org and install it.
2. Open the **Package Manager** and install from *Extension SDK*: **Samsung Certificate
   Extension** and **TV Extensions** (7.0 suits a 2023 CU7000).
3. Put the CLI on your path (macOS default):

```bash
export PATH="$HOME/tizen-studio/tools/ide/bin:$HOME/tizen-studio/tools:$PATH"
```

## 3. Connect to the TV

```bash
sdb connect 192.168.1.50
```

(Use your TV's IP.) `sdb devices` should list it. Note the device name in that list.

## 4. Make a Samsung certificate

1. Open **Certificate Manager** (Tizen Studio > Tools), press **+**, choose **Samsung**, then
   **TV**.
2. Name the profile `Finnhub`, create a new author certificate, and sign in with a Samsung
   account when asked.
3. For the distributor certificate, keep the TV's DUID that it fills in (the TV must be
   connected from step 3), then finish.

## 5. Build, sign and install

From the repository root:

```bash
tizen package -t wgt -s Finnhub -- tizen -o dist-tizen
```

```bash
tizen install -n dist-tizen/Finnhub.wgt -t <device-name-from-sdb-devices>
```

Finnhub now appears in the TV's apps. To update the app itself (icon, name), bump `version` in
`config.xml` and repeat step 5. Site changes need nothing: push to
`main`, and once Cloudflare has deployed, the app reloads itself within about 10 minutes when nothing
is playing (or at once from Settings > Check for Updates).

`npm run tizen` builds an unsigned `dist-tizen/Finnhub.wgt` for checking the package contents;
the TV refuses unsigned packages, so install the one from step 5.

## Using it

- Arrows move, OK opens, Back closes menus and goes back a page. On the first page Back
  returns to the top; leave with Home.
- In the player, Turn On Sound then Up unmutes (the embed starts muted on TVs); the remote then
  returns to Finnhub's controls.
- No setup at all: the site also works in the TV's own Internet browser.
