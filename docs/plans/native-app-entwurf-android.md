---
status: in-progress
verified: 2026-12-08
issue: kumiko-framework#4480
next: "F4: Android-Bindung native-android nach dieser Tabelle, erst die Platform.OS-Weichen lesen."
---

# Android-Entwurf für die native Kumiko-Hülle (Plan P5)

Die Bildnamen in der Spalte „Bild“ beziehen sich auf die Aufnahmen vom 2026-12-08. Sie liegen bewusst nicht im Repo; wer den Entwurf prüft, nimmt sie mit denselben Abläufen neu auf. Hauptplan: [Native App aus dem Schema](native-app-aus-dem-schema.md).

Gemessen am Emulator AVD "Pixel_9", Android 16, 1080x2424, Systemsprache Englisch (Umstellen auf Deutsch ging nicht: kein Root, `cmd locale set-system-locales` gibt es nicht, `persist.sys.locale` ist gesperrt). iOS-Spalte nach dem bekannten Stand der Hülle, nicht neu gemessen.

Aufgenommene Apps: Kontakte (Google, Material 3 Expressive), Einstellungen (Systemversion, Pixel-Stil), Uhr (Alarme), Dateien/Downloads (DocumentsUI). Zeitraum der Aufnahme: 08.12.2026.

Nicht gemessen oder nicht belegt:
- Kalender: verlangt Google-Konto (Anmeldeseite), kein Neu-Eintrag aufnehmbar. Gmail/Nachrichten nicht aufgenommen (Konto nötig). Damit gibt es kein Bild für "Neu-Eintrag als Blatt" im Kalender; ersatzweise Kontakte "Create contact" und die Zeit-/Datumsdialoge.
- Snackbar mit Rückgängig nur in der Uhr (u04). Kontakte zeigt nach Löschen eine Toast-Pille ohne Rückgängig (k13).
- Wischen auf Zeilen: nur in der Uhr belegt. In Kontakten, Dateien und Einstellungen gibt es kein Wischen. Die Wisch-Animation selbst (Hintergrundfarbe, Symbol) ist nicht aufgenommen, nur das Ergebnis.
- Predictive Back: der Rand-Wisch ist in der Detailphase aufgenommen (k07, e05). Die Animation zurück zu einer vorherigen App-Seite (statt zum Homescreen) ist nicht aufgenommen.
- Tastatur-Verhalten bei Formularen (Fokus, Weiter-Taste), Dunkelmodus der Hülle, Tablet/Faltgeräte: nicht gemessen.
- Dateien/Downloads ist die ältere Systemoptik (eckiger Dialog mit großgeschriebenen Knöpfen CANCEL/OK, Rasterliste), kein M3 Expressive. Nur als Beleg für Mehrfachauswahl zu gebrauchen, nicht als Optik-Vorbild.
- Nicht brauchbar: k05 (nur Zwischenstand, Tastatur gerade geschlossen, zeigt aber das Formular mit Änderung), k15 (zeigt nur die Liste nach X ohne Änderung, Beleg "kein Dialog"), k16 (Zwischenstand beim Scrollen, nutzbar nur für "Add more info").

## Tabelle

| Element | iOS (Kumiko heute) | Android-System | Vorschlag Kumiko Android | Bild |
|---|---|---|---|---|
| Menü/Navigation | Menü als gruppierte Liste der Masken, Push | Einstellungen: Startseite mit Suchfeld oben (Pille), darunter Karten-Gruppen aus Zeilen mit Symbol links, Titel, Untertitel; Gruppen durch Abstand getrennt, erste und letzte Zeile der Gruppe stärker gerundet. Unterseite mit großem Titel unter dem Zurückpfeil, der beim Scrollen einklappt. Kontakte/Uhr: untere Navigationsleiste (2 bis 5 Ziele) statt Menüliste | Menü als gruppierte Kartenliste wie Einstellungen (Symbol, Titel, Untertitel), Suchpille oben. Zweig-Wechsel nur bei wenigen Top-Zielen als untere Leiste, sonst Liste. Unterseiten mit großem, einklappendem Titel | e01-start, e02-unterseite, k01-start, u01-start |
| Liste | Zeile mit Statuskachel, Titel, Untertitel, Zeit | Kontakte: Zeilen als gerundete Karten, runder Avatar links (Buchstabe), nur Titel, Abschnittskopf je Anfangsbuchstabe. Dateien: Symbol links, Titel, Untertitel (Zeit, Größe, Typ), eingerückter Trenner. Uhr: große Karten mit Zeit und Schalter | Statuskachel wird runder Avatar/Symbol links, Titel, Untertitel mit Zeit; Zeilen als gerundete Karten auf getöntem Grund, Abschnittsköpfe wo die Liste gruppiert ist | k01-start, d02-liste, u01-start |
| Suche | Suchfeld im System (iOS: systemSearch in der Auswahl) | Kontakte: Suchpille oben ständig sichtbar. Tippen öffnet Vollbild-Suche mit Zurückpfeil links, Eingabe, X und Mikrofon rechts; Treffer als Zeilen mit hervorgehobenem Treffer-Text (fett, farbig). Einstellungen: ebenso Pille oben. Dateien: Lupe in der Kopfleiste | Suchpille über der Liste, bei Fokus Vollbild-Suche mit Pfeil, X, Treffer-Hervorhebung. Nicht als Pille in der Leiste verstecken | k01-start, k02-suche, d01-start |
| Wischen | Wischen nach links zeigt Aktionen | Nur Uhr belegt: Wischen löscht den Alarm sofort ohne Nachfrage, danach Snackbar "Alarm deleted" mit Rückgängig. Kontakte, Dateien, Einstellungen: kein Wischen | Wischen nur für Löschen mit Snackbar-Rückgängig statt der iOS-Aktionsleiste. Weitere Aktionen gehören ins lange Drücken/Menü, nicht ins Wischen. Lücke: Aussehen mitten im Wischen nicht aufgenommen | u04 |
| Kontextmenü / langes Drücken | Kontextmenü auf der Zeile | Langes Drücken auf eine Zeile startet Mehrfachauswahl (Kontakte, Dateien), kein Kontextmenü. Aktionen stehen in der Kopfleiste der Auswahl (Teilen, Löschen, Überlauf mit drei Punkten) | Langes Drücken startet Mehrfachauswahl mit Aktionsleiste statt eines Menüs an der Zeile. Das Drei-Punkte-Menü der Detailseite hält die Restaktionen | k10-lang-druecken, k11-mehrfach, d03-mehrfach |
| Detail | Seite mit gruppierten Zeilen, "Bearbeiten" in der Leiste | Kontakte: große Kopfzone (Avatar, Name, runde Schnellaktions-Knöpfe), darunter Karten mit Zeilen (Telefon mit Zweitaktion rechts). Kopfleiste: Zurückpfeil links, Stern, Stift (Bearbeiten als Symbol, nicht Text), Einstellungs-Symbol rechts. Weitere Aktionen (Teilen, Löschen) auf einer eigenen Unterseite hinter dem Einstellungs-Symbol | Detail mit Kopfzone und Kartengruppen. Bearbeiten als Stift-Symbol in der Leiste (Accessibility-Label "Bearbeiten"), nicht als Text. Löschen und Seltenes auf der Detailseite als Zeile weiter unten oder im Überlauf | k03-detail, k08-menue |
| Formular-Seite (wo Speichern steht) | Seite, Haken in der Leiste | Kontakte "Edit contact": Vollbild. X links, Titel, Stern, gefüllter Knopf "Save" rechts in der Leiste (Text, nicht Haken), Überlauf. Felder als Outlined-Textfelder mit schwebendem Label, Minus-Symbol rechts zum Entfernen einer Zeile, Textlink "Add phone" zum Hinzufügen, Zusatzfelder als Chips ("Add more info"). Save ist immer aktiv, auch ohne Änderung | Speichern als gefüllter Text-Knopf "Speichern" oben rechts, X links, keine Fußleiste. Felder als Outlined-Textfelder. Damit entfällt die heutige Fußleiste mit Speichern/Abbrechen | k04-bearbeiten, k14-neu, k16-mehr-info |
| Blatt / Neu | Blatt mit X/Haken | Kontakte "Create contact": gleiche Vollbildseite wie Bearbeiten, kein Blatt. Uhr "Neuer Alarm": zentraler Dialog mit Zeitwahl, OK legt sofort an, kein Speichern-Schritt | Neu und Bearbeiten teilen eine Vollbildseite (Titel wechselt "Neu"/"Bearbeiten"). Blatt/Dialog nur für Ein-Feld-Aufgaben (Zeit, Datum, Auswahl). Ein-Feld-Neu darf wie der Wecker direkt anlegen | k14-neu, u02-zeit, u03-neuer-wecker |
| Nachfrage beim Verwerfen | Aktionsblatt | Zurück/X mit Änderungen: zentraler Dialog ohne Titel "Your changes have not been saved" mit zwei Textknöpfen "Discard" und "Save". Ohne Änderungen schließt X sofort ohne Dialog. Erster Zurück-Druck schließt nur die Tastatur | Dialog statt Aktionsblatt: Text "Änderungen nicht gespeichert", Knöpfe "Verwerfen" und "Speichern". Kein Abbrechen-Knopf, Tippen daneben bleibt im Formular. Dialog nur bei echten Änderungen. Tastatur-Zurück zuerst | k05-aenderung, k06-verwerfen, k07b-nach-geste, k15-neu-x-ohne-aenderung |
| Löschen + Bestätigung | Rote Zeile am Ende, Nachfrage | Kontakte: rote Zeile "Delete" (Symbol, rote Schrift) am Ende einer Gruppe auf der Aktionsseite. Bestätigung als Dialog mit Titel "Delete contact?", Satz "will be permanently deleted", Knöpfe "Cancel" und "Delete" rechts. Mehrfach: gleicher Dialog im Plural, Auswahl bleibt im Hintergrund sichtbar. Dateien: älterer eckiger Dialog "Delete 2 files?" CANCEL/OK. Uhr: kein Dialog, Löschen per Wischen | Rote Zeile am Ende bleibt (passt zu Android), Dialog mit Titel, Erklärsatz, "Abbrechen"/"Löschen" statt Aktionsblatt. Bei Wischen-Löschen kein Dialog, dafür Rückgängig | k08-menue, k09-loeschen, k12-mehrfach-loeschen, d04-loeschen |
| Rückmeldung (Snackbar) | Toast/Meldung | Uhr: Snackbar unten über der Navigationsleiste mit Text links und Aktion "Undo" rechts. Kontakte nach Löschen: Toast-Pille mit Symbol, Text, ohne Aktion, unten über der Leiste | Snackbar unten, Text links, Aktion rechts (Rückgängig) für löschende Aktionen. Reine Hinweise als Pille ohne Aktion | u04, k13-nach-loeschen |
| Schalter / Mehrfachauswahl | Mehrfachauswahl als Schalterzeilen | Einstellungen: Schalter rechts in der Zeile, bei Zeilen mit eigener Aktion durch senkrechten Trennstrich abgesetzt (Dark theme). Uhr: Schalter in der Karte. Mehrfachauswahl in Listen per Haken-Avatar (Kontakte: Avatar wird Haken, Zeile getönt, Leiste "n selected") oder Haken-Symbol (Dateien) | Auswahlfeld mit mehreren Werten: Zeilen mit Haken-Avatar/Kästchen, nicht Schalterzeilen. Ein/Aus-Felder als Schalter rechts, Zeile tippbar. Mehrfachauswahl-Liste in der Leiste mit "n ausgewählt" | e02-unterseite, e04-schalter, k11-mehrfach, d03-mehrfach |
| Auswahl | Auswahlblatt (bis zu einer Maximalzahl Optionen) | Einstellungen "Screen timeout": eigene Seite mit großem Titel und Radio-Zeilen, Auswahl wirkt sofort, kein Speichern, Hinweis-Symbol mit Fußtext. Kein Dialog in dieser Systemversion belegt | Einfachauswahl als Seite mit Radio-Zeilen, sofortige Wirkung, Zurück schließt. Lücke: Auswahldialog für wenige Werte (M3-Standard) nicht aufgenommen, nur Seite | e02-unterseite, e03-auswahl |
| Datum/Zeit | Inline-Systemwahl | Zeit (Uhr): zentraler Dialog mit Zifferblatt, Stunden/Minuten-Kästchen, AM/PM, Tastatur-Umschalter links unten, Cancel/OK. Datum (Kontakte Geburtstag): Dialog mit Überschrift (Dec 8, 2026) und drei Rädern Monat/Tag/Jahr, Schalter "Include year", Cancel/OK | Datum und Zeit als System-Dialog (Material Zifferblatt und Datum), vom Feld aus geöffnet; kein Inline-Rad. `DateTimePicker` der Bindung muss eine Dialog-Variante liefern | u02-zeit, k17-geburtstag |
| Zurück-Geste | Zurück fragt bei ungespeichertem Blatt | Rand-Wisch zeigt Pfeil-Blase am Rand (k07). Bei Änderungen löst er denselben Verwerfen-Dialog aus (k07b). In Einstellungen läuft die vorhersagende Animation: die Seite schrumpft mit runden Ecken und gibt den darunterliegenden Bildschirm frei (hier Homescreen) | Hülle muss Predictive Back unterstützen (Zurück-Handler registrieren statt Beforeremove-Abfangen, sonst keine Animation) und bei Änderungen den Verwerfen-Dialog zeigen. Lücke: ob react-navigation Predictive Back auf Seiten innerhalb der App zeigt, nicht gemessen | k07-zurueck-geste, k07b-nach-geste, e05-predictive-back |

## Was das an der Hülle berührt

Nur benannt, nichts geändert. Stand 2026-12-08, `packages/renderer/src/native`.

Heutige `Platform.OS`-Weichen (iOS-Zweig, Android fällt auf den Kern-Fallback):
- `form-bar-placement.ts` (Zeilen 88, 99, 106): Speichern in der Leiste, Zurück fragt nur auf iOS. Android bleibt Fußleiste. Entwurf verlangt dort Speichern oben rechts als Text-Knopf plus X links.
- `discard-question.ts` (Z. 17): Aktionsblatt nur auf iOS, Android hat vermutlich `Alert`. Der Entwurf verlangt Dialog mit Verwerfen/Speichern, also die Textfassung prüfen.
- `native-shell.tsx` (Z. 89): `SheetChromeContext` mit `SystemHeaderSheet` nur auf iOS. Android: Neu als Vollbildseite statt Blatt.
- `row-menu.tsx` (Z. 60): Kontextmenü nur auf iOS. Android: langes Drücken startet Mehrfachauswahl.
- `select-input.tsx` (Z. 36): `SYSTEM_SHEET_MAX_OPTIONS` und iOS-Systemblatt. Android: Radio-Seite.
- `combobox-input.tsx` (Z. 211): `systemSearch` nur auf iOS. Android: Vollbild-Suche.
- `input.tsx` (Z. 261): Zahlentastatur-Typ, hier schon sauber getrennt.

Kandidaten für `native-android` neben `native-ios` (`packages/renderer/src/native-ios/`, Export `./native-ios`, Typen in `native/system-controls.ts` als `NativeSystemControls`):
- `Menu`: auf Android langes Drücken nicht als Menü, sondern Auswahlstart. Neu: Überlauf-Menü (Drei-Punkte-Popup) aus `action-overflow-menu.tsx`.
- `SwipeRow`: Wischen löscht mit Rückgängig, nur eine Aktion.
- `DateTimePicker`: Dialog-Variante (Zifferblatt, Datumsräder) statt Inline-Knopf.
- `Symbol`: Material Symbols statt SF Symbols (`native-ios/symbols.ts` hat die Schlüsselliste).
- `SegmentedControl`: Material-Segmentknopf.
- `haptic`, `copyText`, `pickDocuments`, `pickImage`: unverändert nutzbar, aber `NativeDeviceToken.platform` kennt `"android"` schon.
- Neu im Typ nötig (Lücke, nicht in `NativeSystemControls`): Snackbar mit Aktion (heute `toast.tsx`), Predictive-Back-Anbindung, Mehrfachauswahl-Leiste "n ausgewählt" im Listenkopf (`list-header.tsx`), Dialog statt Aktionsblatt (`dialog.tsx`, `dialog-sheet.tsx`).

Ungeprüft: ob die Hülle das Zurück-Verhalten über react-navigation, Expo Router oder `app-initiated-leave.ts` steuert, und was Android dort heute tut. Die Zeilen oben sind nur das Ergebnis eines Greps nach `Platform.OS`, kein Durchlesen der Flüsse.
