# TIVA – installierbare App

Aus dem TIVA-Prototyp (`TIVA_Gesamtpaket/TIVA-Prototyp`) werden zwei Apps gebaut:

| Gerät | Technik | Ergebnis |
|---|---|---|
| Windows-PC | Electron | `desktop/dist/TIVA-Setup-1.0.0.exe` |
| Android-Handy | Capacitor | `mobile/android/app/build/outputs/apk/debug/app-debug.apk` |

```
web/       gemeinsame Web-App (Original-Prototyp + App-Modus fürs Handy)
server/    TIVA-WLAN-Dienst als Modul (Port 4178)
desktop/   Electron-App, startet den Dienst selbst
mobile/    Capacitor-Android-Projekt
scripts/   sync-web.cjs kopiert web/ in die Plattform-Projekte
assets/    App-Icon
```

## PC: installieren und benutzen

1. `desktop\dist\TIVA-Setup-1.0.0.exe` ausführen → Startmenü- und Desktop-Verknüpfung „TIVA“.
2. TIVA starten. Archivschlüssel und WLAN-Archiv werden beim ersten Start automatisch angelegt
   (in `%APPDATA%\TIVA\daten`). Node.js wird nicht mehr gebraucht.
3. Im Fenstertitel steht die WLAN-Adresse für das Handy, z. B. `http://10.0.0.38:4178/`.
4. Menü **TIVA**:
   - *WLAN-Adapter* – falls der Adapter nicht „WLAN“ heißt (z. B. „Ethernet“).
   - *WLAN-Archivdatei wählen …* – anderes `TIVA-WLAN-Archiv.json` verwenden.
   - *Datenordner öffnen*.
5. LBS St. Peter Teil 2: **Projekte → Archivprojekt importieren** →
   `TIVA_Gesamtpaket\output\LBS_St_Peter_Teil_2_TIVA-Import_aktualisiert.json`.

Windows-Firewall: Beim ersten Start fragt Windows, ob TIVA im privaten Netzwerk erreichbar sein darf –
mit **Zulassen** bestätigen, sonst erreicht das Handy den PC nicht.

## Handy (Android): installieren und verbinden

1. `app-debug.apk` aufs Handy kopieren und öffnen („Installation aus unbekannten Quellen“ erlauben).
2. Am PC in TIVA **Handy verbinden** → 8-stelliger Code (10 Minuten gültig).
3. Am Handy TIVA öffnen → **Archiv mit Zugangscode öffnen** → PC-Adresse (z. B. `10.0.0.38`) und Code eingeben.
   Die PC-Adresse merkt sich die App.

Danach gleicht die App **automatisch** ab: beim Start und beim Zurückkehren in die App (höchstens alle
5 Minuten) holt sie neue Daten vom PC, ohne neuen Code. Ist der PC aus oder nicht im selben WLAN, zeigt
sie den gespeicherten Stand („PC nicht erreichbar“). Ein neuer Code ist nur nötig, wenn sich die
PC-Adresse ändert oder der Archivschlüssel am PC neu angelegt wurde.

Alternativ geht wie bisher auch der Browser am Handy: WLAN-Adresse aus dem Fenstertitel öffnen.

## iPhone: als App auf den Home-Bildschirm

1. Am iPhone (im selben WLAN) in **Safari** die WLAN-Adresse aus dem Fenstertitel öffnen, z. B. `http://10.0.0.38:4178/`.
2. **Teilen → „Zum Home-Bildschirm“ → Hinzufügen.** Es erscheint das TIVA-Symbol.
3. TIVA **über das Symbol** öffnen (Vollbild, ohne Safari-Leiste) → **Archiv mit Zugangscode öffnen**
   → Code vom PC („Handy verbinden“) eingeben.

Wichtig: Die Home-Bildschirm-App hat einen eigenen Speicher, getrennt von Safari. Projekte daher erst
nach dem Öffnen über das Symbol laden. Der PC mit der TIVA-Desktop-App muss beim Öffnen laufen.

## Entwickeln

```powershell
npm run desktop          # Desktop-App starten (synchronisiert web/ vorher)
npm run build:desktop    # Installer bauen
npm run build:android    # APK bauen (braucht JDK 21 + Android SDK)
npm run open:android     # Projekt in Android Studio öffnen
npm run server           # nur den WLAN-Dienst wie früher per Node
```

Änderungen an der App immer in `web/` machen; die Plattform-Ordner bekommen eine Kopie.

### Voraussetzungen für den Android-Build

- **Android Studio** (bringt JDK 21 und Android SDK mit): https://developer.android.com/studio
- Danach `npm run open:android` oder in Android Studio *Build → Build APK(s)*.
- Für den Build in PowerShell vorher das Java von Android Studio setzen:
  `$env:JAVA_HOME='C:\Program Files\Android\Android Studio\jbr'`
- Das Projekt nutzt Gradle 9.2.1, weil Android Studio Java 25 mitbringt (Gradle 8.14 kann das nicht).
- Fertige APK zum Weitergeben: `TIVA-Android.apk` (Kopie von `app-debug.apk`).
