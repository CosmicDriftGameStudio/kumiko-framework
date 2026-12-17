---
status: in-progress
verified: 2026-12-17
issue: kumiko-framework#4480
next: "Offen sind nur noch V (erste Veridom-App, im Bau seit 2026-12-16) mit ihrer Gegenprobe G1 und der Eintrag bei Google Play (A2). Mitteilungen für angemeldete Nutzer laufen in Produktion, 0.429.0 ist veröffentlicht."
---

# Native App aus dem Schema

Jede Kumiko-App soll ihre native App aus dem eigenen Code bauen können, ohne eine zweite App zu schreiben. Der Server liefert die Beschreibung der Masken als Schema, eine Hülle im Framework zeichnet daraus die App mit den Elementen des Systems. Dieser Plan hält fest, was dafür entschieden ist, was gemessen wurde und in welcher Reihenfolge gebaut wird.

Gebaut sind das Fundament (F1 bis F3) und die Hülle (F6), der Stand je Paket steht in Abschnitt 8.2. Daneben gibt es einen lokalen Spike (Worktree `native-spike` im Workspace-Root, Branch `spike/native-button`) mit drei Probe-Apps: `samples/native-probe` für einzelne Bausteine, `samples/native-shell` als generische Hülle und `samples/native-draft` als Gestaltungs-Entwurf. Der Spike wird nicht gemergt.

Auslöser ist Veridom. Dessen eigenes Bedienkonzept für iPhone und iPad steht in `solon/docs/plans/native-app-bedienkonzept.md` und heißt hier „Veridom-Plan“. Die Liste der Renderer-Bausteine steht in `native-app-bausteine.md`.

## 1. Festlegungen

| Nr. | Thema | Festlegung | Stand |
|---|---|---|---|
| 1 | Framework ohne Expo | Der native Layer im Framework bindet nur React Native und React Navigation ein, kein Expo-Paket. Für jede Gerätefunktion (Tonaufnahme als Stream und als Datei, sicherer Speicher für das Anmelde-Token, Kamera, Datei wählen und teilen, Push, Symbole) legt das Framework eine kleine Schnittstelle fest, die Vorlage liefert die Umsetzung. Zuerst gibt es eine Expo-Vorlage, voll getestet. Der Weg ohne Expo ist dokumentiert, eine zweite getestete Umsetzung kommt erst bei Bedarf. Ein Guard verhindert Expo-Importe im nativen Layer. | entschieden 2026-12-05 |
| 2 | Standard-Design für jede App | Jede Kumiko-App soll ihre native App aus dem eigenen Code bauen können. Das Aussehen des nativen Layers kommt deshalb aus den Theme-Werten der App, nicht aus handgebautem App-Code wie in der Probe-App. Dazu gehört eine Anleitung „Kumiko mobile version“ in der Framework-Doku. | Vorgabe 2026-12-05, Entwurf in Abschnitt 3, Form der Anleitung offen |
| 3 | Gleichstand mit dem Web | Im Framework läuft jeder Standard-Baustein nativ oder steht ausdrücklich als „nur Web“ in einer Liste, die nur kleiner werden darf. Ein Guard prüft das gegen den gemeinsamen Vertrag `CorePrimitives`, Vertragstests laufen gegen beide Bindungen. Welche Masken eine App aufs Gerät bringt, entscheidet ihr Bedienkonzept (für Veridom dessen eigener Plan). | entschieden 2026-12-05 |
| 4 | Gerätetests | Die Bildfolgen für die Abnahme entstehen auch für iPhone und iPad. Web und Gerät brauchen dafür dieselben Test-Kennungen. Die App startet nicht für jeden Ablauf neu, der Zustand wird über den Server zurückgesetzt. Gerätetests bleiben der Beleg für echtes Rendern. Das Werkzeug bleibt Maestro. | entschieden 2026-12-05 |
| 5 | Keine zweite App | Jede deklarative Maske läuft nativ aus dem Schema des Servers, ohne App-Code: Listen, Formulare, Einstellungen und Dashboards. Eine handgebaute Maske bekommt nativ entweder eine eigene Umsetzung im App-Code mit dem nativen Renderer oder eine Platzhalter-Seite mit dem Knopf „Im Browser öffnen“. Ihr Menüeintrag trägt dann den Zusatz „Im Web“. Das Framework muss die Web-Bausteine der handgebauten Masken dafür nicht alle nativ anbieten. Es warnt bei jeder handgebauten Maske ohne native Umsetzung, damit das beim Bauen auffällt (Abschnitt 4.3). | entschieden 2026-12-05 |
| 6 | Standard-Rahmen je Plattform | Eine App ohne eigenes Bedienkonzept bekommt auf iOS die Startseite aus Abschnitt 3.2: Status-Karte, Kennzahlen, offene Einträge, Menügruppen, Suche unten. Das entspricht Apples Einstellungen und Mail. Auf Android liegt die untere Navigationsleiste näher. | iOS entschieden 2026-12-05, Android gebunden (#4509) und am 2026-12-09 abgenommen |
| 7 | Bedien-Elemente über einen Vertrag | Die Regeln aus Abschnitt 3.1 legen die Bedeutung fest: alle Aktionen einer Zeile, die häufigsten Aktionen, Aktionsformular, Wechsel zwischen Listen, Datum, Suche. Jede Plattform bindet dafür ihr eigenes Element. Vertragstests laufen gegen jede Bindung, ein Guard meldet fehlende Einträge, wie bei Festlegung 3. Pakete für Systemelemente hängen an der Bindung der Plattform. Für den Kern gilt Festlegung 1 weiter. | entschieden 2026-12-05 |

Dieselben Festlegungen stehen als Entscheidungen vom 2026-12-05 in `docs/reference/decisions.md`.

## 2. Messpunkte vom 2026-12-05

| Messpunkt | Ergebnis |
|---|---|
| Detox gegen Maestro | Detox 20.51 läuft auf React Native 0.88 ohne Patch, obwohl es offiziell nur 0.77 bis 0.84 abdeckt. Derselbe Ablauf mit 18 Bildern brauchte mit Detox 44 bis 46 Sekunden, mit Maestro 64 bis 93 Sekunden. Detox verlangt einen nativen Build je Code-Änderung (rund 100 Sekunden), bringt Jest als weitere Testwelt mit und braucht bei offenen Anfragen und Live-Mitschrift Hilfsgriffe von Hand. Entschieden am 2026-12-05: Es bleibt bei Maestro. Detox käme erst bei einer großen Suite auf einem festen Build in Frage. |
| Fremde App in der generischen Hülle (publicstatus) | Die Hülle kennt keinen Begriff der App. Sie bekommt die Server-Adresse und die Token-Datei, meldet sich an, holt das Schema über `GET /api/schema` und baut Menü und Masken daraus. Gegen einen lokalen publicstatus-Server lief das im Simulator nach einem behobenen Fehler (Listentitel stand roh in einer `View`). Menü, vier Listen mit den richtigen Daten, Zeilenmenüs und Blättern sind echt. Die Zeilenaktion „Starten“ einer Wartung kam am Server an, die Wartung stand danach unter „Laufende Wartung“. |
| Lücken je Maske in diesem Lauf | Acht Masken geöffnet. Es fehlten: Eingabefeld (`Input`) in 7, `Banner` in 4, die Formular-Bausteine `Form`, `Section`, `Grid`, `GridCell` und `Field` in 2, `Dialog` in 2, der Dashboard-Inhalt in 1. Listen sind damit bis auf Suche und Hinweisband benutzbar, Formulare und das Dashboard zeigen nur Platzhalter. Von den 36 Masken der App sind 29 Listen, Formulare und Einstellungen, 3 Dashboards und 4 handgebaut. |
| Aussehen aus der Token-Datei | Hintergrund, Flächen, Text- und Hauptfarbe und Linien kommen an. Schriftarten, Radien, Statusfarben, Verläufe und der Dunkelmodus noch nicht. |

## 3. Gestaltungs-Entwurf am Beispiel publicstatus (2026-12-05)

Die generische Hülle aus Abschnitt 2 lief, sah aber aus wie eine eingepackte Webseite. Der Entwurf zeigt dieselbe App so, wie sie aussieht, wenn jedes Element des Schemas auf das passende iOS-Element fällt. Er ist die Vorlage für das Standard-Aussehen aus Festlegung 2. Für Veridom gilt weiter das eigene Bedienkonzept aus dem Veridom-Plan.

Der Entwurf ist von Hand gebaut, mit festen Demodaten (`samples/native-draft` im Framework-Spike, nur lokal, eigener Debug-Build). Aus dem echten Schema entsteht davon noch nichts. Als Maßstab dienten Apples Einstellungen und Mail auf dem aktuellen System.

### 3.1 Regeln: vom Schema zum iPhone

| Aus dem Schema | Wird auf dem iPhone | Herkunft im Entwurf |
|---|---|---|
| Menügruppen und Kennzahlen | Startseite: Status-Karte in der Farbe des schlimmsten Zustands, Kennzahl-Kacheln, offene Einträge direkt als Zeilen, je Menügruppe eine Gruppe mit farbiger Symbol-Kachel und der Anzahl je Liste | nachgebaut |
| Liste | Großer Titel, je Zeile eine Statuskachel mit eigenem Symbol je Zustandswert, Titel fett, Zeit rechts, übrige Spalten als graue Zeilen | Kopfzeile vom System, Zeile nachgebaut |
| Zeilenaktionen | Drei Wege zu jeder Aktion: Tippen öffnet eine Detailseite aus Spalten und Aktionen, Wischen zeigt die häufigsten, Halten zeigt alle im Kontextmenü. Abschließende Aktionen sind grün, zerstörende rot und auf der Detailseite abgesetzt, alle anderen grau | Kontextmenü vom System, Wischen und Detailseite nachgebaut |
| Aktion mit Bestätigung | Abfrage des Systems mit dem Bestätigungstext der Aktion | System |
| Aktionsformular | Blatt mit „Abbrechen“ links und der Aktion rechts, Felder als gruppierte Zeilen, Auswahl, Datum, Schalter und Kennwort-Felder vom System | System |
| Einstellungs-Formular | Gruppierte Zeilen, „Sichern“ wird erst nach einer Änderung aktiv | System und nachgebaute Gruppen |
| Formulare zum Anlegen | Plus oben rechts: in einer Liste das Formular dieser Liste, auf der Startseite ein Menü mit allen | System |
| Durchsuchbare Listen | Suchfeld des Systems am unteren Rand. Auf der Startseite sucht es in allen Listen und gruppiert die Treffer nach Liste | System |
| Handgebaute Maske ohne native Umsetzung | Eintrag mit dem Zusatz „Im Web“, dahinter eine Seite mit „Im Browser öffnen“ | nachgebaut |
| Ergebnis einer Aktion | Kurze Rückmeldung als Kapsel mit Haptik, die Seite zeigt sofort den neuen Zustand | nachgebaut |
| Farb-Token | Akzentfarbe, Statusfarben und Dunkelmodus | Token-Datei der App |

Wischen und Halten sind Abkürzungen. Jede Aktion muss zusätzlich sichtbar erreichbar sein, deshalb hat jede Liste mit Zeilenaktionen eine Detailseite. Ohne sie fanden die Prüfer „Vergessen“ bei Abonnenten und „Starten“ bei einer Wartung nicht.

### 3.2 Rahmen

Der Entwurf hat zwei Rahmen, die Masken dahinter sind dieselben.

| Rahmen | Aufbau | Grenze |
|---|---|---|
| Startseite | Keine Tab-Leiste. Eine Startseite wie in Regel 1, Listen werden eingeschoben | Ein Tipp mehr bis in eine Liste, Gruppen weiter unten liegen unter dem Falz |
| Tab-Leiste | Tab-Leiste des Systems mit höchstens vier Menügruppen und „Mehr“. Eine Gruppe mit mehreren Listen bekommt einen Segment-Schalter | Bei acht Menügruppen liegen fünf hinter „Mehr“. Das System legt die Suche mit Tab-Leiste nicht unten ab, sie steht dann unter dem Titel |

Entschieden am 2026-12-05: iOS bekommt die Startseite (Festlegung 6). Für Android liegt die untere Navigationsleiste näher, also der zweite Rahmen.

### 3.3 Prüfung

Zwei Prüfer in der Rolle „Bereitschaft unterwegs“ (eine Technikerin, ein Mitgründer ohne technischen Hintergrund) und eine iOS-Fachprüferin haben die Bildfolgen bewertet, ohne Erklärung der App.

| Prüfer | Erster Entwurf | Zweiter Durchgang | Dritter Durchgang |
|---|---|---|---|
| Bereitschaft, Technikerin | 3− bis 3 | 2 | 1− |
| Bereitschaft, Mitgründer | 3− | 2 | 1− bis 2+ |
| iOS-Fachprüferin | 2− bis 3+ | Startseite 2, Tab-Leiste 2− | nicht neu geprüft |

Im zweiten Durchgang zogen beide Bereitschafts-Prüfer die Tab-Leiste vor, weil deren Übersicht die offenen Vorfälle direkt zeigte. Seit die Startseite das auch tut, ziehen beide die Startseite vor, der Mitgründer nur knapp. Die Fachprüferin hat im zweiten Durchgang etwa die Hälfte der Bilder geöffnet.

Offen geblieben sind: Das Suchfeld liegt über der Liste (Systemverhalten, in Apples Einstellungen genauso). Wischen ist ohne Hinweis nicht zu entdecken, die Detailseite fängt das ab. Auf der Detailseite haben die Aktionen kein Gewicht, „Beheben“ sieht aus wie „Bearbeiten“. Zwei Texte von publicstatus verstanden die Prüfer nicht („Komponente + Monitor“, die Herkunft der Webhook-Adresse).

### 3.4 Was der Entwurf für den Bau zeigt

- Die Elemente des Systems brauchen native Module und damit einen eigenen Debug-Build. Expo Go reicht nicht.
- Tab-Leiste, große Titel, Suchfeld, Plus-Menü und Blätter liefern React Navigation und `react-native-screens`. Kontextmenü, Segment-Schalter, Datumsauswahl, Unschärfe und Haptik kamen im Entwurf aus fünf weiteren Paketen. Sie hängen an der iOS-Bindung des Vertrags aus Festlegung 7, nicht am Kern.
- Wisch-Aktionen und SF Symbols außerhalb der Kopfzeile gibt es in diesen Paketen nicht. Der Entwurf baut das Wischen nach und rendert die Symbole vorab als Bilder. Die Probe in Abschnitt 4.5 zeigt, dass beides aus fertigen Paketen kommt und kein eigenes natives Modul nötig ist.
- Eine Stand-Zeile unter dem großen Titel und Knöpfe neben dem Suchfeld in der unteren Leiste bieten `react-native-screens` 4.30.1 und native-stack 7.21.1 nicht an.
- Status-Karte, Kacheln, Gruppen und die Rückmelde-Kapsel sind eigene Bausteine des Standard-Aussehens. Sie kommen zur Liste in `native-app-bausteine.md` dazu.

## 4. Umsetzung (Stand 2026-12-05)

### 4.1 Reihenfolge

Die Reihenfolge soll verhindern, dass Bausteine zweimal angefasst werden. Erst wird festgelegt, was viele Bausteine gleichzeitig trifft, dann kommt das Fundament, dann die Breite. Die Maestro-Abläufe des Entwurfs aus Abschnitt 3 sind das Soll: Ein Masken-Typ ist fertig, wenn dieselben Abläufe gegen den echten publicstatus-Server dieselben Bilder liefern.

1. Festlegen, nichts bauen: Schema-Angaben gegen alle Apps messen (4.2), die Technik-Probe für Symbole und Wischen, der Android-Entwurf von Hand, der Ort der Warnung für handgebaute Masken.
2. Fundament im Framework: Logik aus der Web-Bindung in den neutralen Teil ziehen, Vertrag der Bedien-Elemente mit Guard und Vertragstests (Festlegung 7), Farb- und Schrift-Token, Geräte-Schnittstellen (Festlegung 1), Anmeldung, Live-Kanal, Test-Gerüst.
3. iOS nach Masken-Typ gegen publicstatus: erst Listen, dann Formulare, dann Startseite und Dashboard. Die KI-Abläufe von Veridom (Abschnitt 2 des Veridom-Plans) laufen im selben Vorhaben mit und nicht danach. Ihre Anforderungen an Tonaufnahme, Live-Kanal, Plan-Karte, Push und Erfassen ohne Netz gehen deshalb schon in Schritt 1 in die Vertragsliste ein.
4. Gegenprobe vor dem Release: Veridom und eine weitere App durch die Hülle, alle Lücken sammeln, im Framework beheben, dann ein Release des Frameworks.
5. Android-Bindung, iPad, Store.

Der Spike wird nicht gemergt. Er liegt als lokaler Worktree des Frameworks unter `native-spike` im Workspace-Root und bleibt dort, solange er als Vorlage gebraucht wird.

### 4.2 Was das Schema trägt und was fehlt

Gemessen am Stand der Haupt-Checkouts, nur gelesen. Masken und Menüeinträge gehen unverändert in `GET /api/schema`, Felder der Entities über eine feste Liste.

Vorhanden und nutzbar:

- Für schmale Bildschirme im Web gibt es schon eine Karten-Darstellung der Liste mit einer Rolle je Spalte: Bild, Titel, Zustand, Zusatz (`cardColumnRoles`). Die native Zeile nutzt dieselbe Funktion, damit Web und Gerät gleich entscheiden.
- Zeilenaktionen tragen Bestätigungstext, Symbol und die Kennzeichnung „zerstörend“ (`style: "danger"`).
- Menüeinträge tragen Symbol, Gruppe und Reihenfolge.
- Die Feldoptionen der Formulare sind vollständig: Auswahl, Verweis, Zeitpunkt, Kennwort, mehrzeilig, bedingte Sichtbarkeit.
- Der Web-Pfad einer Maske ist `/[Workspace/]Kurz-ID[/Eintrag]` (`formatPath` im Renderer). „Im Browser öffnen“ braucht also keine neue Angabe.

Fehlt und wird einmal festgelegt, bevor Bausteine entstehen. Stand 2026-12-06: Mit F3 (#4483) trägt das Schema das Symbol je Zustandswert, die Zeit-Spalte, die Art der Aktion samt „anlegen“, die Startseite, den Symbol-Namen der Kennzahl-Kachel und eine Abbildung der Farbtöne. Offen sind die Anzahl je Liste im Menü, die Status-Karte und die Suche über mehrere Listen.

| Angabe | Stand | Vorschlag |
|---|---|---|
| Symbol je Zustandswert | nur die Farbe je Wert ist vorgesehen (`optionTones`) | ein Symbol je Wert daneben |
| Zeit-Spalte der Liste | die Karten-Rollen kennen keine Zeit | Rolle „Zeit“ ergänzen |
| Aktion „abschließend“ | nur „zerstörend“ ist ausgewiesen | Art der Aktion als eigenes Feld |
| Anlegen über die Werkzeugleiste | nicht markiert, publicstatus nutzt die Kennung `create` | Rolle „anlegen“ als Vertrag |
| Startseite der App | wählt heute der Client | im Schema benennen |
| Anzahl je Liste im Menü | eigene Abfrage je Eintrag, nur bei mehr als null | aus der Liste ableiten |
| Status-Karte „schlimmster Zustand“ | gibt es nicht, die Berechnung läge in einer Abfrage der App | eigener Dashboard-Baustein |
| Suche über mehrere Listen | gibt es nicht | in der Hülle über die durchsuchbaren Listen |
| Symbol einer Kennzahl-Kachel | ist eine Komponente und geht nicht ins Schema | Symbol-Name statt Komponente |
| Farbtöne | drei Wortmengen für Auswahl, Listen-Marke und Kennzahl | eine Abbildung auf Gerätefarben |

Drei Zahlen aus den Apps, per Muster gezählt und nur bei publicstatus gegen den bekannten Stand geprüft:

- Sechs von sieben Apps deklarieren keine Farbe je Zustandswert, auch publicstatus nicht. Die farbigen Statuskacheln brauchen je App eine kleine Ergänzung.
- publicstatus hat keine deklarierten Kennzahlen. Die Kacheln der Startseite brauchen dort erst Kennzahlen in der App.
- Handgebaute Masken sind ungleich verteilt: phronexsis 19 von 40, money-horse 15 von 24, alle Apps zusammen 53. Bei solon sind etwa 160 von 244 Masken Aktionsformulare.

### 4.3 Warnung für handgebaute Masken

Der Server weiß beim Boot nicht, welche Masken eine App nativ umgesetzt hat. Das weiß nur die native App. Entschieden am 2026-12-05 sind deshalb zwei Stellen:

- `bun run check` und damit die CI: Jede handgebaute Maske erklärt ausdrücklich „nur Web“ oder „nativ umgesetzt“, wie bei der Liste aus Festlegung 3. Fehlt die Erklärung, warnt der Check mit der Liste der Masken.
- Start der nativen App im Entwicklungsmodus: Ist eine Maske als „nativ umgesetzt“ erklärt, aber keine Komponente registriert, meldet die App das sofort.

Für App-eigene Abschnitte innerhalb einer deklarativen Maske gilt seit 2026-12-06: Registriert die native App keine Komponente dafür, blendet die Hülle den Abschnitt samt Überschrift aus. Ein Hinweis „nur im Web“ steht dort nicht, weil er dem Nutzer nicht hilft und bei Apples App-Prüfung gegen die App zählt. Die Lücken-Anzeige im Entwicklungsmodus nennt den Abschnitt. Die Regel gilt seit 2026-12-09 auch für App-eigene Teile in der Fußzeile eines Formulars, in allen Formular-Slots, im Kopf einer Liste und in Dashboard-Panels. Wer dort einen Hinweis will, setzt an der Komponente `native: { hint }`. Eine Lücke meldet die Hülle in allen Fällen.

### 4.4 Aufwand nach dem Entwurf

Die Baustein-Liste zählt die meisten Elemente des Entwurfs schon. Es verschieben sich drei Gewichte gegenüber Abschnitt 5:

| Verschiebung | Wirkung im Framework |
|---|---|
| Dialog, Blatt, Menüs, Datumsauswahl, Kopfzeile und Reiter kommen fertig aus Paketen, geschätzt waren sie nach der Größe der Web-Dateien | 3 bis 6 Tage weniger |
| Neu für das Standard-Aussehen auf iOS: Startseite mit Status-Karte und Suche über alle Listen, Detailseite aus Spalten und Aktionen, Symbol je Zustandswert und Art der Aktion, Vertrag mit Guard und Vertragstests, Warnung für handgebaute Masken | 9 bis 16 Tage mehr |
| Android als eigene Bindung statt „läuft ohne Änderung“ | 6 bis 12 Tage mehr, später |

Unterm Strich für iOS netto 3 bis 10 Tage mehr im Framework. Die Spanne für Veridom selbst bleibt. Die Zahlen sind so weich wie die in Abschnitt 5: Der Entwurf ist von Hand gebaut und sagt nichts darüber, wie schwer das Erzeugen aus dem Schema wird.

### 4.5 Technik-Probe: Symbole und Wischen aus Paketen

Die Frage war, ob das Framework für Symbole und Wisch-Aktionen ein eigenes natives Modul braucht. Es braucht keins. Gemessen am 2026-12-05 im Entwurf auf dem iPhone-17-Simulator, ein Neubau der App dauerte 2:47 Minuten.

- Symbole: `expo-symbols` zeigt die Symbole des Systems mit Name, Größe, Farbe und Strichstärke. Alle 36 Symbole des Entwurfs gibt es dort, die vorab gerenderten Bilder entfallen. Das Paket setzt den Namen des Symbols als Vorlese-Text. In einer Zeile muss das Symbol deshalb für die Bedienungshilfen ausgeblendet werden, sonst liest die Zeile den Symbolnamen vor und Tests finden den Titel nicht mehr. `expo-symbols` ist ein Expo-Paket. Das passt zu Festlegung 1: Symbole sind dort eine Geräte-Schnittstelle, die Expo-Vorlage liefert die Umsetzung.
- Wischen: `react-native-gesture-handler` mit `react-native-reanimated` zeigt die Aktionen wie vorher und löst beim Durchwischen bis zum Rand die äußerste Aktion aus. Beide Pakete kommen nicht von Expo.
- Drei Fallen für den Bau: Das Loslassen eines Wischens kam als Tippen bei der Zeile an und öffnete die Detailseite. Der Entwurf ignoriert Tippen kurz nach dem Öffnen, der Baustein im Framework sollte dafür die Druckfläche des Gesten-Pakets nehmen. Geschlossene Aktionen stehen im Baum der Bedienungshilfen und müssen dort verborgen sein, sonst trifft ein Test die Aktion einer anderen Zeile. Eine offene Zeile schließt sich, wenn eine zweite aufgeht oder man sie antippt.
- Nicht belegt: die Haptik beim Durchwischen. Der Aufruf steht im Code, der Simulator zeigt ihn nicht.

### 4.6 Vertragsliste der Bedien-Elemente

Die Liste füllt Festlegung 7. Die iOS-Spalte ist im Entwurf erprobt. Die Android-Spalte ist geplant und nicht gebaut: Der Android-Build der Probe-App ist am 2026-12-05 an der Befehls-Freigabe für Gradle gescheitert, bevor ein Bild entstand.

| Bedeutung | iOS | Android (geplant) |
|---|---|---|
| Rahmen der App | Startseite mit Suchfeld unten | Navigationsleiste unten |
| Kopfzeile | großer Titel | obere App-Leiste |
| Suche in einer Liste und über alle Listen | Suchfeld des Systems am unteren Rand | Lupe in der oberen Leiste, die zum Suchfeld aufklappt |
| Anlegen | Plus oben rechts, auf der Startseite als Menü | schwebender Knopf unten rechts |
| Alle Aktionen einer Zeile | Halten öffnet das Kontextmenü, Tippen die Detailseite | Drei-Punkte-Knopf mit Aufklappmenü, Halten, Detailseite |
| Häufigste Aktionen einer Zeile | Wischen | Wischen, falls derselbe Baustein dort trägt |
| Bestätigen | Abfrage des Systems | Dialog des Systems |
| Aktionsformular | Blatt | Vollbild-Dialog |
| Auswahl im Formular | Menü des Systems | Aufklappmenü oder Dialog |
| Datum und Zeit | Datumsauswahl des Systems | Datums-Dialog des Systems |
| Wechsel zwischen Listen | Segment-Schalter | Reiter |
| Rückmeldung nach einer Aktion | Kapsel mit Haptik | Leiste am unteren Rand |
| Symbol | SF Symbols | Material-Symbole |

Zwei Folgen stehen schon ohne Android-Bilder fest:

- Ein Symbol braucht je Plattform einen eigenen Namen. `expo-symbols` nimmt dafür einen Namen für iOS und einen für Android, auf Android kommen die Symbole als Schrift. Das Schema führt deshalb einen neutralen Schlüssel je Symbol, jede Bindung bringt ihre Tabelle mit. Die Strichstärke wirkt nur auf iOS.
- Der Rahmen gehört zur Bindung, nicht zur App: Dieselbe Menüstruktur wird auf iOS zur Startseite und auf Android zur Navigationsleiste (Festlegung 6).

Aus den KI-Abläufen von Veridom (Abschnitt 2 des Veridom-Plans) kommen keine weiteren Bedien-Elemente dazu. Sie brauchen Geräte-Schnittstellen nach Festlegung 1 (Tonaufnahme als Stream und als Datei, Kamera, sicherer Speicher, Push), den Live-Kanal und die Warteschlange für Erfassen ohne Netz (Abschnitt 6). Diese Teile gehören ins Fundament, damit die KI-Abläufe zusammen mit den Masken-Typen entstehen können.

### 4.7 Testplan

- Jede Bedeutung aus 4.6 bekommt einen Vertragstest, der gegen jede Bindung läuft. Ein Guard meldet eine Bedeutung ohne Bindung.
- Die Logik, die aus der Web-Bindung in den neutralen Teil wandert, bekommt Unit-Tests: Rollen der Spalten, Abbildung der Farbtöne, Art der Aktion.
- Die Maestro-Abläufe des Entwurfs sind das Soll je Masken-Typ. Sie laufen gegen einen echten publicstatus-Server mit Demodaten, die Bilder werden mit denen des Entwurfs verglichen.
- Zwei Regeln für Bedienungshilfen sind Teil des Vertragstests der Zeile: Das Symbol ist ausgeblendet, geschlossene Wisch-Aktionen sind verborgen (4.5).
- Am Gerät läuft ein Durchgang je Welle, nicht je Baustein. Danach bewerten die Rollen aus Abschnitt 3.3 die Bilder der Welle.
- Android bekommt dieselben Abläufe, sobald seine Bindung steht.

## 5. Aufwand

Hochrechnung für den Betrieb mit Agents, ohne Store und Apple. Die Liste in `native-app-bausteine.md` zählt 62 Bausteine: 36 sind nativ nötig, damit eine normale Geschäfts-App auf dem Gerät läuft (12 klein, 16 mittel, 8 groß), 18 kommen später, 8 bleiben im Web. Daraus ergeben sich grob 23 bis 43 Arbeitstage für die 36 nötigen Bausteine und 9 bis 16 für die späteren. Dazu kommen 10 bis 19 Tage für Guards, Geräte-Schnittstellen, Bildfolgen auf iPhone und iPad und die Expo-Vorlage mit Anleitung. Abschnitt 4.4 nennt, was sich durch den Entwurf verschiebt.

Die Zahlen sind weich: Die Größen sind aus den Datei-Köpfen geschätzt, die Tagessätze stützen sich auf die vier Bausteine des Spikes.

## 6. Ort je Baustein

| Baustein | Ort | Stand |
|---|---|---|
| Nativer Layer des Renderers (Bausteine, Listen, Akte, Navigation) | kumiko-framework, `packages/renderer/src/native` | Knopf, Text, Überschrift, Tabelle und Navigation (#4483), dazu die Hülle mit Anmeldung, Theme, Sprache und Rückmeldung (F6) die ersten Formular- und Anzeige-Bausteine sowie Dialog, Fenster, Auswahl und Verweis-Auswahl. 20 von 45 Einträgen des Vertrags, Liste in `native-app-bausteine.md` |
| Schnittstellen für Gerätefunktionen, Guards gegen Expo-Importe und gegen Drift zum Web | kumiko-framework | fehlt |
| Expo-Vorlage und Anleitung „Kumiko mobile version“ | kumiko-framework | fehlt |
| Live-Kanal für Pläne und Listen auf dem Gerät | Framework (`EventSource` gibt es in React Native nicht) | gebaut (F6): ein neutraler Kern für Neuaufbau, Stillstand und Sitzungsende, im Web an `EventSource` gebunden, auf dem Gerät an `XMLHttpRequest` |
| Anmeldung per Token im Gerätespeicher, Face ID | Framework und Server, zusammen mit der Auth-Runde | Die Hülle meldet mit E-Mail und Passwort an, hält das Token im Speicher der App und widerruft die Sitzung beim Abmelden am Server (F6). Seit F5 liegt nur das Token im Schlüsselbund des Geräts (`WHEN_UNLOCKED_THIS_DEVICE_ONLY`). Beim Start fragt die Hülle `GET /api/auth/session`: Bei 200 geht es ohne Anmeldung weiter, bei 401 wird das Token gelöscht und die Anmeldung sagt, dass die Sitzung abgelaufen ist. Bei Netzfehler bleibt das Token liegen und die Anmeldung erscheint ohne Hinweis. Face ID kommt mit der Auth-Runde, der zweite Faktor wird nur gemeldet (M2) |
| Push | Framework, `channel-push` neben `channel-in-app` | Ohne eigenes `resolveToken` hält `channel-push` ein Gerät je Sitzung (`read_push_devices`, Token nur als Hash durchsuchbar). Die Hülle registriert das Gerät nach der Anmeldung mit dem nativen APNs- bzw. FCM-Token, nicht über den Expo-Push-Dienst. Zugestellt wird an alle lebenden Sitzungen des Nutzers. Wird eine Sitzung widerrufen, löscht ein Job ihre Geräte. Geräte abgelaufener Sitzungen räumt ein täglicher Wartungs-Job ab. Dieser Modus verlangt deshalb das `jobs`-Feature, ohne das der Dev-Server keine Jobs startet. Ein Tipp auf die Mitteilung öffnet den Datensatz aus `data.screen` und `data.id`. Der APNs-Versand (`PushTransport`) fehlt noch, er braucht einen APNs-Schlüssel und kommt als eigener Framework-PR. Die Schalter für Mitteilungen kommen zusammen mit diesem Versand |
| Suche über alle Listen | Framework | laut Veridom-Plan nicht gebaut, aktueller Stand nicht geprüft |

Die App-Hülle einer App mit eigenem Bedienkonzept, ihre KI-Abläufe und eine Warteschlange für Erfassen ohne Netz liegen in der App oder in `kumiko-enterprise`. Für Veridom steht das im Veridom-Plan.

## 7. Offen

- Der Dialog ist gebunden: Eine reine Bestätigung wird zur Abfrage des Systems, ein Dialog mit Inhalt oder Wort-Eingabe zum Blatt. Am Gerät belegt sind das Blatt der Auswahl und das Aktionsformular als Blatt. Auch das Fenster (Modal) ist ein Blatt. Alle Blätter einer Maske liegen in einem gemeinsamen Blatt-Stapel (`SheetStackHost` in `native-screen-entry.tsx`). Ein Navigator präsentiert nur seine eigenen Blätter, und ein Blatt aus einem Geschwister-Navigator erscheint nicht, solange das erste offen ist (react-native-screens, `setModalViewControllers`). So öffnet „Neu“ in der Verweis-Auswahl das Anlege-Fenster, am Gerät belegt mit `ps-create-reference.yaml` am 2026-12-06. Der Inhalt eines Blatts rendert im Baum dieses Hosts, also ohne Contexts zwischen Host und Aufrufer. Verlangt eine Zeilenaktion oder eine Sammel-Aktion ein Wort, fragt seit `feat/native-rest-elements` die Abfrage des Systems mit Textfeld danach (iOS) bzw. ein Dialog mit Feld (Android). Ein falsches Wort führt nichts aus, die Abfrage kommt mit dem Hinweis „Das Wort stimmt nicht.“ wieder.
- Der Bereitschafts-Ablauf von publicstatus (Vorfall öffnen, Update posten, beheben, Historie) läuft seit 2026-12-06 im iPhone-Simulator ohne Platzhalter durch, hell und dunkel (`samples/native-shell/.maestro/ps-incident.yaml`). Die Bildfolge stand neben dem Entwurf, ein Rollen-Prüfer (Bereitschaft) hat sie in zwei Durchgängen bewertet, Marc hat sie am 2026-12-06 für den Start abgenommen. „Wartung planen“ läuft seit 2026-12-06 mit der Datums- und Uhrzeit-Auswahl des Systems durch (`ps-maintenance-plan.yaml`).
- Das Aktionsformular öffnet als Blatt mit „Abbrechen“ links und der Aktion rechts in der Kopfzeile. Eine Auswahl-Seite, die aus dem Blatt heraus öffnet, schiebt sich im selben Blatt herein. Das Blatt lässt sich nicht herunterwischen, solange das Formular nicht nach ungesicherten Eingaben fragen kann.
- Die iPhone-Bindung liegt in `@cosmicdrift/kumiko-renderer/native-ios` und bringt die Elemente des Systems: das Menü für kurze Auswahlen und Zeilen-Aktionen, das Wischen auf der Zeile, die Haptik und die Datums- und Uhrzeit-Auswahl in der kompakten Form wie im Kalender. Die Symbole reicht die App über `expo-symbols` herein. Ohne Bindung zeichnet der Kern ein Blatt, Text-Zeichen und ein Textfeld fürs Datum. Der Vertrag der Datumsauswahl rechnet in Temporal, nur die Bindung wandelt in `Date`. Der Umschalter ist der `Switch` von React Native.
- Gemessen wird am System, nicht nur am Entwurf: Wischen und Formularzeilen lagen am 2026-12-06 neben der Erinnerungen-App und den Einstellungen im Simulator. Beim Wischen wich der Entwurf vom System ab, gebaut ist das System (graue runde Zeile, Kapseln mit Symbol und Text).
- Aus der Abnahme vom 2026-12-06 offen: In Liste und Detail fehlt die Zeile mit den betroffenen Komponenten, weil publicstatus sie in der Liste nicht liefert. Seit 2026-12-09 erledigt: Das Feld `emptyLabel` an Auswahl- und Verweis-Feldern gibt einer leeren Auswahl einen eigenen Text (Schema, Boot-Regel, Web und nativ), und Zeilen mit eigenem Hinweis bleiben in einer Gruppe, der Hinweis steht als grauer Untertitel.
- Wer am iPhone ein Update zu einem Vorfall schreibt, sieht die bisherigen Updates nicht: Der Verlauf war ein App-eigener Abschnitt von publicstatus und nativ ausgeblendet (Abschnitt 4.3). Seit 2026-12-09 kennt `actionForm.preview.list` die Spalte `type: "select"` mit `options` (Label und Ton), damit zeigt publicstatus den Update-Verlauf deklarativ. Am Gerät noch nicht gemessen.
- Das Eingabefeld ist für Text, E-Mail, Kennwort, mehrzeiligen Text, Zahl, Schalter, Auswahl, Verweis, Datum, Zeitpunkt, Zeitpunkt mit Zeitzone, Zeitzone und Geldbetrag gebaut. Eine leere Zeitzeile zeigt den Platzhalter, ein Tipp setzt heute bzw. die nächste volle Stunde. Monat und Bereich kamen mit #4497. Datei, Bild und Dateiliste laufen seit F5 nativ: Zeilen wie in Kontakte › Bearbeiten (Datei-Zeile mit grauem X, grüne Zeile „Datei hinzufügen“), Auswahl über die Systemdialoge, Upload per `XMLHttpRequest` mit dem Token der Hülle. Das globale `fetch` von Expo SDK 58 nimmt den React-Native-Dateiteil `{ uri, name, type }` im FormData nicht an, deshalb nicht `fetch`. Am Gerät belegt ist die Kette Datei wählen, hochladen, absenden (ui-walkthrough › Belege hochladen) und Kopieren (publicstatus › Webhook anlegen) am 2026-12-07. Datei öffnen ist seit dem 2026-12-13 im iPhone-Simulator und im Android-Emulator belegt. Foto aufnehmen und Teilen sind nur im Unit-Test belegt. Das einzige Bildfeld der Beispiel-Apps (Profil im Styleguide) ist in der Hülle nicht erreichbar, weil der Styleguide ohne Anmeldung läuft und die Hülle eine braucht. Eine Dateiliste im Menü oder Teilen hat keine Maske der Beispiel-Apps.
- Die Maske „Webhook anlegen“ von publicstatus ist seit M2 (2026-12-08) nativ: Haken in der Leiste, die Ereignisse als eine Gruppe Schalterzeilen mit „Alle abwählen“ als letzter Zeile, keine Zeile „Noch nicht nativ“ mehr. Den App-Abschnitt „Signatur prüfen“ zeigt die Hülle als Hinweis, sobald publicstatus an ihm `native: { hint }` setzt.
- Tonaufnahme und Push aus F5: Ein Dateifeld, das M4A annimmt (`m4a`, `audio/mp4` oder `audio/*`), bietet „Aufnehmen“ und „Datei auswählen“. Aufnehmen öffnet auf dem iPhone ein Blatt „Neue Aufnahme“ auf halber Höhe mit Griff, darin wie in Sprachmemos die Wellenform über einer Mittellinie mit roter Abspielmarke, die Zeit und der rote Knopf im dünnen Ring. Wie in Sprachmemos beendet der Stopp-Knopf die Aufnahme und lädt sie hoch, ein eigenes „Fertig“ gibt es nicht. Die Datei ist AAC und heißt etwa „Sprachnotiz 07.12.2026 21.22.m4a“, die Dateizeile zeigt ein Wellen-Symbol und den ganzen Namen auf bis zu zwei Zeilen. Abspielen, Pause und Dauer kamen am 2026-12-09 dazu (optionale Schnittstelle `createAudioPlayer` in `NativeSystemControls`, Expo-Vorlage mit `expo-audio`). Am 2026-12-10 auf dem iPhone-Simulator belegt, dabei fielen zwei Fehler auf: Bun speichert jede `.m4a` als `audio/x-m4a`, der Server lieferte sie deshalb als unbekannten Typ und das iPhone spielte sie nicht ab. Und Aufnahmen von Android lehnte der Server ab, weil deren `ftyp`-Kopf nur die allgemeinen mp4-Marken trägt. Der Server erkennt M4A jetzt am `ftyp`-Kopf oder daran, dass die Datei nur Tonspuren hat. Weil React Native den Dateinamen im Multipart selbst URL-kodiert, schickt die Hülle den Klartext-Namen zusätzlich im Feld `fileName`. Am 2026-12-07 am iPhone 17 (Simulator, Deutsch) belegt: Anmelden, Erlaubnis für Mitteilungen, Gerät registriert, Neustart ohne neue Anmeldung, Aufnahme, Upload und Speichern (ui-walkthrough › Neue Aufgabe › Sprachnotiz), Banner per `simctl push` mit der App im Hintergrund, und der Tipp auf das Banner öffnet die Aufgabe aus `screen` und `id`. Frühere Maestro-Versuche scheiterten am Timing, das Banner war schon weg. Im Simulator bleibt der Pegel flach, weil dort Stille ankommt (gemessen -91 dB). Am echten Gerät steht der Pegel noch aus. Aufnahme als Stream kommt mit V.
- Hülle, Stand 2026-12-09: Die Startseite wertet `home` seit M3 aus. Oben steht eine Konto-Zeile (Initialen, Name, E-Mail aus `user:query:user:me`), dahinter die Konto-Seite mit Workspace-Wechsel, App-Einträgen (`accountEntries`) und rotem „Abmelden“. Abmelden steht damit nicht mehr am Menüende. Der Workspace-Wechsel ist nur im Unit-Test belegt, weil publicstatus einen einzigen Workspace hat. Serverfehler einer Aktion erscheinen übersetzt statt roh (vorher „unprocessable: invalid_transition“). Die Anmeldung mit zweitem Faktor hat eine Code-Seite (Einmalcode-Vorschlag des Systems) und eine Seite für den Wiederherstellungscode. Die Einrichtung gibt es nur im Web, die Hülle zeigt dafür eine Seite mit „Im Web einrichten“.
- Die Platzhalter-Seite einer handgebauten Maske öffnet `<webUrl>/[workspace/]<kurz-id>`. Den Basis-Pfad trägt `webUrl`, das Schema kennt keinen. Menüeinträge web-only-Masken tragen grau „Im Web“. In bundled-features erklären alle vier custom-Masken (managed-pages, connectors, handbook-knowledge guides, document-draft editor) `native: "web-only"`. Profil, Datenschutz-Export, Passkey, Compliance, Kontingente, Tarif und Helpdesk-Notizen tragen `native: { hint }`.
- In Safari muss man sich nach „Im Web öffnen“ erneut anmelden. Viele Platzhalter-Seiten wären bei Apples App-Prüfung ein Risiko. Entschieden 2026-12-13: Es bleibt dabei, die App gibt ihre Anmeldung nicht an Safari weiter. Safari behält die Anmeldung, und der Absprung kommt selten vor.
- Mitteilungs-Einstellungen, entschieden 2026-12-13: keine eigene Seite vorab, die Schalter kommen zusammen mit dem Push für angemeldete Nutzer (publicstatus, `docs/plans/native-app-store.md`, Paket 5). Wer einer Statusseite folgt, bekommt Push samt Schaltern schon (publicstatus#743), offen ist der Push für angemeldete Nutzer. Ein Schalter ohne Push wiegt Leute mit Bereitschaft in falscher Sicherheit.
  - Aufbau: Abschnitt „Auf diesem iPhone“ mit einem Schalter je Art, darunter „Per E-Mail“. Die Schalter gelten für die eigene Person, nicht für das Team.
  - PublicStatus: Ausgefallen, Wieder erreichbar, SSL-Zertifikat läuft ab, dazu „Testmitteilung schicken“. Alarme gehen heute nur an Slack, Discord, Teams und Telegram.
  - Veridom: Handlungsbedarf und Erinnerung fällig. Die Glocke bleibt immer an. Auf dem Sperrbildschirm stehen nie Namen, Beträge oder Bankdaten.
- Listen, neu am 2026-12-09 (nur per Unit-Test belegt): Abschnitte je Anfangsbuchstabe bei aufsteigender Sortierung nach der Titel-Spalte, benannte Filter als Segment-Steuerung auf iOS (bis 3) bzw. Auswahl-Menü oder Chips auf Android, Filter-Knopf und „…“-Menü in der Navigationsleiste (Facetten mit Häkchen, „Sortieren nach“, Werkzeugleisten-Aktionen, „Auswählen“), iOS-Mehrfachauswahl mit Kreisen und Werkzeugleiste unten, Spalten-`format` in den Zellen. Durchwischen bis zum Rand (60 % der Zeilenbreite) löst die äußerste Aktion aus, auf iOS mit einmal Haptik genau dort, auf Android an der Auslöse-Schwelle. Der Leerzustand hat keinen zweiten Anlegen-Knopf mehr. Seit `feat/native-rest-elements` kann die Liste auch Zahlenbereiche und die Suche innerhalb eines Filters, gedämpfte, durchgestrichene und gefüllte Zeilen sowie das Bearbeiten eines Werts in der Zeile. Ein Filter mit vielen Werten steht hinter dem Filter-Knopf statt als Chips auf der Seite. Im Auswahlmodus schweben die Aktionen wie in Erinnerungen über dem Listenende; erklärt die Liste ein Löschen für die ganze Auswahl, ersetzt es das der Zeilen.
- Dateien auf der Detailseite, neu am 2026-12-13, am iPhone und iPad im Simulator gegen die Systemapps belegt: Fotos öffnen in der Vorschau des Systems mit sichtbarem Schließen-Knopf, mehrere Fotos eines Felds lassen sich durchwischen. Eine Leiste mit Vorschaubildern bietet diese Vorschau nicht. Die Tonaufnahme hat einen Zeitstrahl zum Tippen und Ziehen. Weil seit iOS 26 ein waagerechter Zug überall auf der Seite zurückführt, gilt auf Seiten mit Zeitstrahl nur noch der Wisch vom Rand. Die Vorschau und das folgende Filterfenster hängen an Paket-Anpassungen unter `samples/native-shell/patches`. Auf Android öffnet die App des Systems, die diese Dateiart anzeigt; durchwischen lassen sich die Fotos eines Felds dort nicht.
- Auf dem iPad hängt der Filter als schmales Fenster am Filterknopf wie in Apples Kalender. iOS reicht Berührungen neben so einem Fenster an die Seite darunter weiter, React Native löst dort die Zeile aus; eine unsichtbare Fläche in der Anpassung gibt den Tipp deshalb an iOS zurück.
- Auf iOS blieb der große Titel einer Liste nach jeder Rückkehr aus einer Seite klein, weil das System die Liste dabei um die Titelhöhe verschiebt. Die Liste merkt sich ihre Stellung und stellt sie wieder her (`kept-large-title.ts`).
- Android ist gebunden (#4509, Bindung `native-android`), die Android-Abnahme ist am 2026-12-09 erledigt. Der Zoom der Bildansicht geht dort nicht (Abschnitt 8.2, M5).
- Das iPad ist seit 2026-12-08 an den Systemapps gemessen ([iPad-Entwurf](native-app-entwurf-ipad.md)), mit M3 (#4506) hat die Hülle die iPad-Seitenleiste wie die Systemapps. Slide Over und Split View mit zwei Apps sind nicht gemessen.
- Die Haptik beim Durchwischen ist im Simulator nicht belegt (der Aufruf steht im Code).
- Die Anleitung „Kumiko mobile version“ steht seit 2026-12-09 in `docs/guides/mobile-version.md`.
- Bewusst offen: Veridom (erste App im Bau), der Eintrag bei Google Play (eigener Plan).

## 8. Fahrplan

Der Fahrplan schneidet die Reihenfolge aus Abschnitt 4.1 in Arbeitspakete. Ein Paket ist ein Pull Request in einem Repo. Der Stand steht im Tracking-Issue des Frameworks als Checkliste, diese Tabelle zeigt denselben Schnitt. Die Pakete der Phasen 1 und 2 sind aus der Baustein-Liste geschnitten und noch nicht gegen den Code gegengeprüft.

### 8.1 Woran der Fortschritt gemessen wird

| Zähler | Quelle | Stand |
|---|---|---|
| Arbeitspakete erledigt | Checkliste im Tracking-Issue | 19 von 22 (2026-12-17); offen V, G1, A2 |
| Bausteine nativ, von den 45 des Vertrags `CorePrimitives` | Guard zum Gleichstand (Festlegung 3), zählt ab Paket F1 von selbst. Der Rest steht in der Liste „nur Web“, die nur schrumpfen darf. 36 der 45 sind laut Baustein-Liste nativ nötig. | Die Gleichstands-Liste (`.kumiko-native-parity-baseline.json`) ist am 2026-12-09 leer, es steht also kein Baustein mehr als „nur Web“ darin. Stand 2026-12-06: 20 von 45, 25 in der Liste. Seit 2026-12-06 dazu: Formular, Abschnitt, Feld, Raster, Rasterzelle, Karte, Eingabefeld, Hinweisband, Status-Kapsel, Leerzustand, Schlüssel-Wert-Liste, Fortschritt, Link, Kennzahl, Dialog, Fenster (Modal) |
| Abläufe des Entwurfs grün gegen den echten publicstatus-Server | Maestro, 23 Abläufe | 22 von 23 am iPhone (2026-12-17). „Chat-Alarm anlegen“ zeigt im Demo-Tarif den Tarif-Hinweis statt des Formulars |
| Masken von publicstatus abgenommen | Bildfolgen und Rollenprüfung je Masken-Typ | 0 von 36 |

### 8.2 Pakete in Reihenfolge

| Paket | Inhalt | Hängt ab von | Beleg für „fertig“ | Größe | Stand |
|---|---|---|---|---|---|
| **Phase 0: Festlegen** | | | | | |
| P1 | Schema gegen alle Apps gemessen | | Abschnitt 4.2 | | erledigt |
| P2 | Technik-Probe Symbole und Wischen | | Abschnitt 4.5 | | erledigt |
| P3 | Warnung für handgebaute Masken entschieden | | Abschnitt 4.3 | | erledigt |
| P4 | Vertragsliste und Testplan | | Abschnitte 4.6 und 4.7 | | erledigt |
| P5 | Android-Entwurf von Hand | Freigabe für `gradlew` | elf Bilder, Tabelle iOS gegen Android | S | erledigt: [Android-Entwurf](native-app-entwurf-android.md) vom 2026-12-08, 31 Bilder an Kontakte, Einstellungen, Uhr und Dateien (Emulator auf Englisch, Kalender ohne Google-Konto nicht messbar) |
| P6 | Dieser Plan im Framework-Repo | | gemergt | S | erledigt (#4483) |
| **Phase 1: Fundament** (10 bis 19 Tage) | | | | | |
| F1 | Gerüst: nativer Layer sauber aus dem Spike (Knopf, Text, Navigation, Tabellen-Kern), generische Hülle als Sample, Maestro-Lauf gegen einen echten publicstatus-Server mit Demodaten, Guards gegen Expo- und Web-Importe und für den Gleichstand | | Maestro zeigt Menü und erste Liste aus dem Schema, die Zähler aus 8.1 laufen | M | erledigt (#4483) |
| F2 | Logik ohne Browser-API aus der Web-Bindung in den neutralen Teil: Zellen-Text, Seitenbereich, Menü-Aufbau, Masken-Suche, Schema-Prüfung, Eingabe-Hilfen (Zahl, Datum, Zeitzone, Optionsgruppen), Step-List-Auswahl, Zeilen-Auswahl, Spalten-Ansicht, Navigations-Hilfen | | Web unverändert grün, Unit-Tests am neuen Ort | M | erledigt (#4483) |
| F3 | Schema-Ergänzungen mit Boot-Regeln und Recipe: Symbol je Zustandswert (`optionIcons`), Titel- und Zeit-Spalte der Karte (`cardTitle`, `cardTime`), Art der Aktion (`intent`, deckt „anlegen“ mit), Startseite am Menüeintrag (`home`), Symbol-Schlüssel an der Kennzahl-Kachel (`iconKey`), eine Abbildung der Farbtöne | | Schema liefert die neuen Angaben, Web nutzt sie, wo es sie schon zeigt | M | erledigt (#4483) |
| F4 | Vertrag der Bedien-Elemente mit iOS-Bindung, Vertragstests und Guard | F1, P5 | jede Bedeutung aus 4.6 hat einen Test gegen die iOS-Bindung | M | erledigt 2026-12-09: Vertrag in `packages/renderer/src/native/control-contract.ts`, Bindungen `native-ios` und `native-android` (#4509), Android am 2026-12-09 abgenommen. Die iOS-Bindung für Menü, Wischen, Symbole, Haptik und Datumswahl steht. Seit 2026-12-09 laufen Vertragstests je Bedeutung gegen iOS und Android (`control-contract.test.tsx`, Tabelle der Bedeutungen in `control-contract.ts`), und `guard-native-control-contract` meldet eine Bedeutung ohne Bindung und jeden Eintrag einer Bindung ohne Bedeutung. Die zwei Regeln für Bedienungshilfen gelten seit dem PR `feat/native-rest`: Wisch-Aktionen geschlossener Zeilen und das Ersatz-Symbol sind für VoiceOver ausgeblendet |
| F5 | Geräte-Schnittstellen und Expo-Vorlage: Gerätespeicher, Symbole, Haptik, Tonaufnahme, Kamera, Datei wählen und teilen, Push | F1 | Vorlage baut, Guard lehnt Expo im Kern ab. Der Unterpfad `./native` ist veröffentlicht und `check:dist` prüft ihn in einem Verbraucher, der mit Metro bündelt | M | erledigt (der Unterpfad `./native` war bis 2026-12-11 nur im Workspace erreichbar und kommt mit feat/native-dist auf npm): Kopieren, Datei wählen, Foto, Datei öffnen und Teilen, Gerätespeicher, Tonaufnahme als Datei und Push sind als Schnittstelle in `NativeSystemControls` festgelegt, die Expo-Vorlage setzt sie in `samples/native-shell/device-controls.ts` um. Der Server hat `GET /api/auth/session` und in `channel-push` ein Gerät je Sitzung. Am Gerät belegt am 2026-12-07 (Abschnitt 7). Der Versand direkt an APNs und FCM ist seit 2026-12-14 gebaut (#4569) und läuft in publicstatus (publicstatus#753, #754), am 2026-12-15 mit einer Testmitteilung auf einem echten iPhone und einem echten Android-Gerät belegt. Mit `pushRoles` fragt die Hülle nur die Rollen nach der Erlaubnis, die Mitteilungen bekommen. Die Aufnahme als Stream kommt mit V |
| F6 | Hülle: Anmeldung per Token, Boot-Verdrahtung und Live-Kanal ohne `EventSource` (aus F2 hierher verschoben, brauchen Entwurf), Theme-Werte (Schrift, Radien, Statusfarben, Dunkelmodus), Sprache, Workspace-Umschalter, Rückmeldung | F1, F2 | Liste aktualisiert sich von selbst, Dunkelmodus und Sprache stimmen im Bild | M | erledigt |
| **Phase 2: Masken-Typen auf iOS gegen publicstatus** (26 bis 53 Tage) | | | | | |
| M1 | Listen: Zeile mit Statuskachel und Zeit, Suche, Wechsel zwischen Listen, Wischen, Kontextmenü, Detailseite, Bestätigung, Rückmeldung | F3, F4, F6 | Listen-Abläufe des Entwurfs grün, 13 Listen von publicstatus abgenommen | L | iOS gebaut und am 2026-12-08 abgenommen: Die Detailseite eines Datensatzes ist eine eigene iOS-Seite mit großem Titel, Feldern als gruppierte Zeilen, „Bearbeiten“ in der Leiste und je Abschnitt einer eigenen Seite; sie prüft die Rechte wie jede Maske (#4497, am 2026-12-07 abgenommen). Seit M1 zeigen Listen ihren großen Titel wieder, eine Zeile hat Titel und eine Untertitelzeile mit übersetzten Werten und kurzer Zeit, Kontextmenüs stellen Löschen ans Ende, leere Listen und Suchen ohne Treffer zeigen einen Leerzustand, eine Anlegen-Aktion steht als Plus in der Leiste und die Detailseite hinter einer Zeile hat „Bearbeiten“ in der Leiste. Eine Zeile ohne Status und ohne Bildschirm-Symbol zeigt auf iOS einen grauen runden Kreis mit den Initialen ihres Titels. Seit dem PR `feat/native-rest` (noch nicht gemergt): Abschnitte je Anfangsbuchstabe, Filter, Sortieren und Mehrfachauswahl wie in Kontakte (Abschnitt 7). Die Vorschaukarte über dem Kontextmenü kommt seit `feat/native-rest-elements` aus einem Patch auf `@react-native-menu/menu` 2.4.0 in `samples/native-shell/patches` (die Version ist deshalb festgenagelt): Titel und bis zu fünf gefüllte Felder der Zeile. Ein Tipp auf die Karte öffnet den Datensatz noch nicht. Android ist mit #4509 gebunden und am 2026-12-09 abgenommen |
| M2 | Formulare: Formular, Feld, Eingaben für Text, Zahl, Auswahl, Datum, Schalter, Kennwort, Blatt, Fehler am Feld, Schutz vor Datenverlust; danach Einstellungen und Schlüssel-Masken | F4, F6 | Formular-Abläufe grün, 16 Masken abgenommen | L | iOS gebaut und am 2026-12-08 abgenommen: Formular, Abschnitt, Feld, Raster, Karte und Eingaben für Text, Zahl, Kennwort, mehrzeiligen Text, Schalter, Datum, Zeitpunkt, Zeitzone und Geldbetrag laufen nativ. Dialog, Auswahl, Verweis-Auswahl mit „Neu“ und das Aktionsformular als Blatt laufen auf iOS (aus F4 vorgezogen), der Bereitschafts-Ablauf von publicstatus ist am 2026-12-06 abgenommen. Datei, Bild, Dateiliste und Aufnehmen in ein Audio-Dateifeld laufen seit F5. Seit der F5-Abnahme (2026-12-07, gegen Kontakte im Simulator gemessen) steht auf einer eingeschobenen iOS-Formularseite Speichern als Haken in der Leiste, Löschen und andere Nebenaktionen stehen als Zeilen am Ende, die Fußleiste mit Abbrechen entfällt. Zurück oder Wischen mit ungespeicherten Änderungen fragt per System-Aktionsblatt nach. Ein geändertes Textfeld bleibt eine Zeile, und die Leiste zeigt beim Bearbeiten den Titel des Datensatzes statt „Neue …“. Die verworfene Eingabe fragt seit `feat/native-rest` als Menü am X der Leiste nach, wie in Kontakte. Seit M2 fragt auch ein Blatt mit Eingabe vor dem Schließen, Einstellungs-Masken stehen in einer Karte mit dem geerbten Wert als Platzhalter, eine Mehrfachauswahl ist eine Gruppe Schalterzeilen, ein Feldfehler ist eine Meldung, Prüfen beim Verlassen läuft nativ (Feld-Symbole entfallen nativ, weil nur manche Felder eines haben und die Namen sonst nicht fluchten), eigene Felder (custom-fields) laufen nativ und ein App-Abschnitt kann einen nativen Hinweis tragen. Ein Farbwähler entfällt, weil das Schema kein Farbfeld kennt, auch im Web nicht; er kommt, sobald eine App eines braucht. Seit `feat/native-rest`: der geerbte Standardwert wird als Wert gezeigt, `emptyLabel`, Hinweise als grauer Untertitel, rotes zerstörendes `submitStyle`, Abschnitts-Symbole, die Seitenleiste eines Aktionsformulars unter den Feldern. Die Schalter für Mitteilungen kommen mit dem Push für angemeldete Nutzer (entschieden 2026-12-13). Android ist mit #4509 gebunden |
| M3 | Startseite und Dashboard: Dashboard als neutraler Panel-Baum (aus F2 hierher verschoben, die Web-Dateien zeichnen selbst und brauchen Entwurf), Status-Karte, Kennzahlen, offene Einträge, Gruppen mit Anzahl (die Hülle fragt die Anzahl je Liste selbst ab), Suche über alle Listen, Plus-Menü | F2, F3, M1 | Startseiten-Abläufe grün, 3 Dashboards abgenommen | L | gebaut 2026-12-08 mit iPad-Seitenleiste (#4506); publicstatus-Übersicht auf iPhone und iPad abgenommen, Web nach dem Pin. Die Startseite wertet `home` aus. Seit `feat/native-rest`: Konto-Zeile oben, Konto-Seite, Text-Panel mit Query, Panel-Art `screen` als Zeile, `iconKey` auch an list- und stat-group-Panels |
| M4 | Handgebaute Masken: Anbindung eigener Komponenten, Platzhalter-Seite, Warnung in `kumiko check` und beim Start | F1 | Ablauf „Im Web“ grün, Check warnt mit Liste | S | gebaut 2026-12-09. Eine App registriert eine native Maske über `customScreens` der Hülle (der Weg gab es schon). Ohne Komponente zeigt die Hülle eine Seite „Nur im Web verfügbar“ mit dem Knopf „Im Web öffnen“, der die Adresse der Maske öffnet (`webUrl` der Hülle, Standard ist die Server-Adresse). Eine handgebaute Maske erklärt sich mit `native: "web-only"` oder `native: "implemented"`; `kumiko check` (Schritt `agent`) warnt mit der Liste der Masken ohne Erklärung, ohne den Lauf rot zu machen. Beim Start im Entwicklungsmodus meldet die Hülle einmal per `console.warn` die Masken ohne Komponente und ohne „web-only“. Die Platzhalter-Seite ist seit 2026-12-12 im iPhone-Simulator belegt (show-pony, Editor der Mail-Vorlagen, `samples/native-shell/.maestro/sp-07-custom.yaml`). Seit `feat/native-rest` auch gebaut: der Menüzusatz „Im Web“, der Bereich im Pfad (`<webUrl>/[workspace/]<kurz-id>`), der Basis-Pfad über `webUrl`, die Erklärung `native: "web-only"` in den vier custom-Masken von bundled-features und die Regel „ohne Komponente ausblenden, `native: { hint }` zeigt Hinweis“ für alle Slots |
| M5 | Dateien, Bilder, Zeilen-Editor und die übrigen nötigen Bausteine | F5, M2 | jeder der 45 Bausteine läuft nativ oder steht begründet in der Liste „nur Web“ | L | begonnen: Hinweisband, Status-Kapsel, Leerzustand, Schlüssel-Wert-Liste, Fortschritt, Link und Kennzahl laufen nativ. Mit #4497 kamen Reiter, Seitenkopf, Kennzahl-Band, JSON-Ansicht, Monatsbereich, Konfigurations-Anzeige, Listen im Formular und die Hinweise am Datensatz dazu, mit F5 Datei, Bild, Dateiliste, Kopieren und Teilen. Diagramm und Bildansicht laufen seit 2026-12-09 nativ, die Gleichstands-Liste der Primitive (`.kumiko-native-parity-baseline.json`) ist leer. Das Diagramm zeichnet Linie, gestapelte Säulen und Segmentbalken aus Views (ohne SVG, keine neue Abhängigkeit), Fläche läuft als gestapelte Säulen ohne Prognose, Marker und Zeitfenster-Regler, Farben nur als Hex oder Theme-Ton, die Bedienungshilfe liest die letzten Werte vor. Die Bildansicht ist ein Vollbild-Modal mit Blättern, Wischen nach unten zum Schließen und Zoom per Zwei-Finger-Geste; der Zoom geht nur auf iOS, auf Android bleibt das Bild ungezoomt; seit `feat/native-rest` zeigt die Audio-Dateizeile Abspielen, Pause und Dauer. Seit `feat/native-rest-elements` stehen Fotos, Dateien, Diagramme und Schrittlisten auf der Detailseite, Fotos öffnen auf iOS in der Vorschau des Systems und Tonaufnahmen haben einen Zeitstrahl, am iPhone und iPad im Simulator belegt am 2026-12-13. Auf Android im Emulator belegt: Filterblatt, Zeitstrahl per Tipp, Fotos und PDF öffnen in der App des Systems |
| V | Veridom, parallel ab F4 bis F6: eigene Hülle, Sprechen mit Mitschrift, Plan und Freigabe, Assistent, Erfassen ohne Netz, Push (Veridom-Plan) | F4, F5, F6 | Bildfolgen und Rollenprüfung des Veridom-Plans | L | im Bau seit 2026-12-16, kleinere erste iPhone-Version. Die Framework-Teile sind gemergt (#4595): angemeldet bleiben, App-Sperre, Warteschlange ohne Netz, Seiten nur in der App |
| **Phase 3: Gegenprobe und Release** | | | | | |
| G1 | Veridom und eine zweite App durch die Hülle, alle Lücken sammeln und im Framework beheben | M1 bis M5, V | Lückenliste leer | M | begonnen: solon am 2026-12-09 gemessen (266 Masken, davon 172 Aktionsformulare und 3 custom). Die Framework-Lücken schließen `feat/native-rest` und `feat/native-rest-elements`: Wort-Eingabe bei Sammel-Aktionen, Zahlenbereiche und die Angabe `native: { format: "file" }` bzw. `"image"` für Dateilink- und Grundriss-Zellen. solon zeigt damit Grundriss, Quelldokument und Beträge in der App (solon#855, abgenommen 2026-12-13). Der Abschnitt „Notizen“ der Detailseiten läuft seit #4595 nativ (`notes-history/native`). show-pony lief am 2026-12-12 als zweite App durch die Hülle (Anmeldung, Liste, Formular, Detailseite, Dashboard, Konto, handgebaute Maske), die Funde sind mit #4535 behoben. Die Gegenprobe mit Veridom steht noch aus |
| G2 | Ein Release des Frameworks, dann Enterprise, dann ein Push je App | G1 | Apps laufen gegen die veröffentlichte Version. PublicStatus 1.0.0 ist ausgeliefert: Der neue Server muss diese App-Version weiter bedienen, das vor dem Push der App mit dem ausgelieferten Build prüfen | S | erledigt 2026-12-17: 0.429.0 ist veröffentlicht, alle Apps stehen auf 0.429.0 oder neuer. App 1.0.0 gegen den Server-Stand vom 2026-12-17 geprüft, 8 von 9 Schritten grün; „Statusseite ohne Konto folgen“ geht nur gegen eine öffentliche Adresse und ist nicht geprüft |
| **Phase 4: Später** | | | | | |
| A1 | Android-Bindung an denselben Vertrag (6 bis 12 Tage) | G2 | dieselben Abläufe grün auf Android | L | erledigt: Bindung #4509, Android-Abnahme am 2026-12-09 (vor G2 gezogen) |
| A2 | iPad, Store, Anleitung „Kumiko mobile version“ | G2 | | L | begonnen: Die Anleitung steht (`docs/guides/mobile-version.md`), das iPad ist mit M3 (#4506) gebaut. Bei Apple ist PublicStatus 1.1.0 seit 2026-12-15 online, bei Google Play noch nicht öffentlich |

F1 bis F3 sind am 2026-12-05 gegen den Code geprüft. Der native Layer braucht sechs Auszüge aus der Web-Bindung, die zu F2 gehören und vor ihm entstehen; sonst fassen die drei Pakete getrennte Dateien an und laufen in Wellen nebeneinander in einem Pull Request. M1 bis M5 laufen nacheinander oder mit bis zu drei Agents auf getrennten Dateien, V läuft daneben.

### 8.3 Wie ein Paket abläuft

1. Spec aus diesem Plan, Schnitt in Wellen mit getrennten Dateien.
2. Bau, dann einmal Typprüfung und betroffene Tests.
3. Bei Masken: ein Durchgang am Gerät, Bilder gegen die des Entwurfs, Rollenprüfung, Abnahme-Seite.
4. Ein Review über den ganzen Diff, ein Push, ein Pull Request.
5. Merge auf `main` ohne Release. Die Apps laufen lokal gegen den unveröffentlichten Stand, veröffentlicht wird erst in G2.
6. Haken im Tracking-Issue, Zähler aus 8.1 nachtragen.
