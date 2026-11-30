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
5 Minuten) holt sie neue Daten vom PC, ohne neuen Code. Dazu gehört auch der Bearbeitungsstand am PC
(geprüfte Aufmaße, korrigierte Abschottungsarten, Freigabe und Versand der Archivprojekte); der PC legt
ihn bei jeder Änderung in `TIVA-Stand.json` im Datenordner ab. Der PC (Büro) ist dabei maßgeblich.
Projekte, die am PC selbst importiert oder angelegt wurden (z. B. LBS St. Peter), legt der PC samt Fotos
und PDFs im Datenordner unter `projekte/` ab; das Handy übernimmt sie beim Abgleich. Am Handy erfasste
Aufmaße bleiben dabei erhalten. Ist der PC aus oder nicht im selben WLAN, zeigt
sie den gespeicherten Stand („PC nicht erreichbar“). Ein neuer Code ist nur nötig, wenn sich die
PC-Adresse ändert oder der Archivschlüssel am PC neu angelegt wurde.

Alternativ geht wie bisher auch der Browser am Handy: WLAN-Adresse aus dem Fenstertitel öffnen.

## iPhone-App (TestFlight, gebaut mit Codemagic)

Das iOS-Projekt liegt in `mobile/ios` (Capacitor, Swift Package Manager). Gebaut wird auf einem
Cloud-Mac bei Codemagic nach `codemagic.yaml`; jeder Build lädt eine neue Version zu TestFlight.

Einmalig einrichten:
1. **GitHub:** privates Repository anlegen, dieses Projekt hochladen (`git push`).
2. **App Store Connect** (appstoreconnect.apple.com):
   - *Apps → +  → Neue App*: Plattform iOS, Name „TIVA“, Sprache Deutsch, Bundle-ID `at.tiva.app`
     (vorher unter developer.apple.com → Identifiers registrieren), SKU z. B. `tiva`.
   - Die **Apple-ID** der App (Ziffern, unter App-Informationen) in `codemagic.yaml` bei
     `APP_STORE_APPLE_ID` eintragen.
   - *Benutzer und Zugriff → Integrationen → App Store Connect API*: Schlüssel mit Rolle
     „App Manager“ anlegen, `.p8`-Datei herunterladen, Issuer-ID und Key-ID notieren.
3. **Codemagic** (codemagic.io, mit GitHub anmelden):
   - Repository hinzufügen.
   - *Settings → Integrations → Developer Portal*: API-Schlüssel hochladen, Name genau
     `TIVA App Store Connect`.
   - *Settings → Code signing identities → iOS certificates*: „Generate certificate“ (Apple Distribution).
   - Bei Apple (developer.apple.com → Profiles) ein Profil „App Store Connect“ für `at.tiva.app` mit
     diesem Zertifikat anlegen, dann in Codemagic unter *iOS provisioning profiles → Fetch profiles* holen.
   - Build starten (Applications → tiva-app → *Start new build*, Workflow „TIVA iPhone → TestFlight“).
     Ein Push startet nicht automatisch, solange in GitHub kein Codemagic-Webhook eingerichtet ist.
4. **TestFlight:** in App Store Connect unter TestFlight interne Tester (bis 100) hinzufügen.
   Mitarbeiter installieren die App „TestFlight“ und nehmen die Einladung an.

Am iPhone fragt TIVA beim ersten Verbinden, ob es Geräte im lokalen Netzwerk suchen darf – mit
**Erlauben** bestätigen, sonst erreicht die App den PC nicht.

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
