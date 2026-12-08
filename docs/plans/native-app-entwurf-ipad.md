---
status: in-progress
verified: 2026-12-08
issue: kumiko-framework#4480
next: "Navigation, Seitenleiste und Startziel mit M3 bauen; Formblatt, Popover-Nachfrage und Suche oben danach."
---

# iPad-Entwurf für die native Kumiko-Hülle

Die Bildnamen in der Spalte „Bild“ beziehen sich auf die Aufnahmen vom 2026-12-08. Sie liegen bewusst nicht im Repo; wer den Entwurf prüft, nimmt sie mit denselben Abläufen neu auf. Hauptplan: [Native App aus dem Schema](native-app-aus-dem-schema.md).

Gemessen am Simulator "iPad Air 11-inch (M4)", iOS 27.2, Systemsprache Englisch, Apps: Einstellungen, Kontakte, Erinnerungen, Kalender. iPhone-Spalte nach dem bekannten Stand der Hülle.

Nicht gemessen: Slide Over und Split View (im Simulator per Maestro/simctl nicht bedienbar, daher offen). Nicht belegt: Detailseiten-Wischen und Suche mit Treffern auf dem iPad. Nicht brauchbar sind c05, c07, c08, c10, c14 und r12 (Flow traf nicht, nur Zwischenstände).

## Tabelle

| Element | iPhone (Kumiko heute) | iPad-System | Vorschlag Kumiko iPad | Bild |
|---|---|---|---|---|
| Menü/Navigation | Menü als Liste der Masken mit Gruppen, eine Spalte, Push | Einstellungen: feste Seitenleiste links (ca. 39 % Breite quer, 39 % hoch) mit Gruppen, Detail rechts, auch im Hochformat. Kontakte: Listenspalte plus Detail, dritte Spalte (Listen/Gruppen) als Overlay über den Knopf links oben. Erinnerungen: Seitenleiste mit Kacheln und Listen, per Knopf links oben ein-/ausblendbar | Menü wird die Seitenleiste (Gruppen wie heute), Detail rechts. Seitenleiste auch hochkant sichtbar, per Knopf links oben ausblendbar | s01-hoch-start, s02-hoch-bedienungshilfen, c02-quer-start, c13-quer-liste-eingeklappt, r02-quer-start, r09-quer-seitenleiste-aus, r11-hoch-seitenleiste-ein |
| Liste | Zeile mit Statuskachel, Titel, Untertitel, Zeit | Kontakte: gleiche Zeile in schmaler Spalte (ca. 50 % quer, 50 % hoch), Auswahl blau hervorgehoben, Alphabet-Index rechts. Erinnerungen: Liste füllt die ganze Breite, wenn Seitenleiste aus ist | Listenspalte mit fester Breite neben dem Detail (Master-Detail), Auswahl bleibt markiert. Ohne Detail (z. B. Aufgabenliste) volle Breite | c02-quer-start, c01-hoch-start, r06-quer-liste-eins, r09-quer-seitenleiste-aus |
| Detail | Seite mit gruppierten Zeilen, "Bearbeiten" in der Leiste | Kontakte: Detail steht rechts neben der Liste, "Edit" oben rechts. Einstellungen: Detail rechts mit Titel zentriert, Zurückpfeil nur bei Unterseiten. Beim ersten Öffnen ist der erste Eintrag schon gewählt (kein leeres Detail) | Detail rechts, erster Eintrag vorgewählt. Gruppen als abgesetzte Karten wie heute, mit mehr Rand. "Bearbeiten" oben rechts im Detail | c02-quer-start, c03-quer-detail, s01-hoch-start, s06-hoch-schalter |
| Formular-Seite | Seite mit Haken in der Leiste | Kontakte-Bearbeiten: bleibt im Detailbereich, Liste links bleibt sichtbar. X links und Haken rechts im Detailbereich, Haken grau bis etwas geändert wurde | Bearbeiten ersetzt nur den Detailbereich, Liste bleibt. X und Haken wie auf dem iPhone, aber im Detail statt der ganzen Leiste | c04-quer-bearbeiten, c21-hoch-bearbeiten |
| Blatt | Blatt mit X/Haken | Kontakte "Neu": zentriertes Formblatt (ca. 50 % Breite quer, ca. 70 % hochkant), Rest abgedunkelt, X links, Haken rechts, Haken wird blau bei Eingabe. Kalender "Neu": Popover am Plus-Knopf, schmal (ca. 33 % Breite), mit X und rotem Haken | Neu-Maske als zentriertes Formblatt statt Vollbild-Blatt. Kein Popover als Standard, weil nur der Kalender es nutzt | c06-quer-neu-blatt, c22-hoch-neu-blatt, k03-quer-neu-titel, k04-hoch-neu |
| Nachfrage | Nachfrage beim Verwerfen | Kontakte: kleines Popover am X mit einer Schaltfläche "Discard Changes" und Fragetext, kein Abbrechen-Knopf (Tippen daneben bricht ab). Gilt für Blatt und Bearbeiten im Detail | Popover am X-Knopf mit einer Verwerfen-Aktion, Text wie heute. Kein Dialog mittig | c11-quer-neu-x-nachfrage, c12-quer-edit-x-nachfrage, c23-hoch-neu-nachfrage |
| Auswahl | Auswahlliste (Seite) | Einstellungen: Auswahl ersetzt den Detailbereich, Seitenleiste bleibt, Haken am Eintrag, Zurückpfeil links im Detail. Kalender: Auswahlfelder (Wiederholen, Kalender) als Menü am Feld, nicht gemessen als eigene Seite | Auswahl bleibt eine Seite im Detailbereich mit Zurückpfeil, Seitenleiste bleibt stehen | s04-hoch-auswahl, s05-quer-auswahl, k03-quer-neu-titel |
| Kontextmenü | Kontextmenü beim langen Drücken | Kontakte und Erinnerungen: Menü als Karte neben der Zeile, Zeile hervorgehoben, Löschen rot am Ende (Erinnerungen oben als Icons Details/Löschen). Gleich hoch- und quer | Gleiche Menüinhalte wie heute, Darstellung übernimmt das System. Kein eigener Bau nötig, sofern das iPhone-Menü die System-API nutzt | c20-hoch-kontextmenue, r08-quer-kontextmenue |
| Wischen | Wischen auf Zeile | Erinnerungen: Wischen links zeigt "Details" und "Delete" rechts an der Zeile, unverändert | Keine Änderung | r07-quer-wischen |
| Suche | Suche unten | Kontakte: Suchfeld oben in der Listenspalte, unter Titel und Plus. Erinnerungen: Suchfeld oben rechts in der Leiste. Kalender: oben rechts in der Leiste. Einstellungen: oben in der Seitenleiste | Auf dem iPad Suche oben statt unten: in der Listenspalte (Master-Detail) oder oben rechts in der Leiste | c02-quer-start, r02-quer-start, k01-quer-start, s01-hoch-start |
| Startseite | kommt erst (M3) | Erinnerungen: Kachelraster oben in der Seitenleiste (Heute, Geplant, Alle, Erledigt) über den Listen. Kalender: Ansichten per Schalter Tag, Woche, Monat, Jahr oben in der Leiste. Einstellungen: Seitenleiste mit erstem Eintrag als Start | Startseite als Kachelraster oben in der Seitenleiste und/oder als Startziel im Detailbereich, nicht als eigener Vollbildweg | r11-hoch-seitenleiste-ein, k01-quer-start, s01-hoch-start |
| Querformat | wie Hochformat gedreht | Einstellungen, Kontakte, Erinnerungen: gleiche Spalten wie hochkant, nur breiter. Seitenleiste bleibt hochkant sichtbar, ist also nicht mehr "ein Zustand je Orientierung". Erinnerungen hochkant ohne Seitenleiste ist Ausgangszustand, nicht quer | Spaltenanzahl nicht von der Orientierung abhängig machen, sondern von der Breite und vom Knopf. Gleiche Maske, nur breiterer Detailbereich | s01-hoch-start, s05-quer-auswahl, c01-hoch-start, c02-quer-start, r10-hoch-ohne-seitenleiste, r11-hoch-seitenleiste-ein |

## Was das in der Hülle berührt

- Navigation: heute Stapel (Push). Auf dem iPad wird es eine Split-Navigation mit Seitenleiste, ggf. Listenspalte und Detail. Das ist die größte Änderung. Auswahl wird Zustand statt Route.
- Menü: wird zur Seitenleiste (feste Spalte, einblendbar), das Maskenverzeichnis aus dem Schema bleibt dieselbe Quelle.
- Blatt-Darstellung: Neu-Masken auf dem iPad als zentriertes Formblatt, Nachfrage als Popover am X. Formulare zum Bearbeiten ersetzen den Detailbereich statt eine Seite zu pushen.
- Startseite: braucht auf dem iPad einen Platz in der Seitenleiste und ein Ziel im Detailbereich. Der Kachelblock der Erinnerungen ist das belegte Muster.
- Suche: Position wechselt von unten (iPhone) nach oben (Liste oder Leiste), betrifft den Listenbaustein.
- Unverändert: Zeilen, Gruppen, Wischen, Kontextmenü, Auswahlliste (nur Ort).

## Mit M3 (Startseite) zusammen bauen

- Seitenleiste und Startziel: die Startseite entscheidet, was beim Öffnen im Detailbereich steht (vorgewählter erster Eintrag wie bei Einstellungen oder Kachelraster). Das sollte mit dem Navigationsmodell zusammen entstehen, sonst wird die Startseite zweimal gebaut.
- Platz der Kacheln: Kachelraster oben in der Seitenleiste (Erinnerungen) oder im Detailbereich ist dieselbe Entscheidung wie die Navigation.
- Weitere Teile können getrennt folgen: Formblatt statt Vollbild-Blatt, Nachfrage als Popover am X, Suchposition oben. Sie hängen nicht an M3.
