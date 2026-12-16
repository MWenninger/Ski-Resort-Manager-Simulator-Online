# Ski-Sim

Version 3.1

Skigebiet-Manager als 3D-Sandbox im Browser (Three.js, TypeScript). Du baust Lifte, Pisten, Hütten, Garagen und Hotels auf einem zufälligen Alpenberg, führst Gäste, Geld und Saison und schaust ihnen beim Skifahren zu. Im Fahrmodus fährst du dein Gebiet selbst ab: mit den Liften hinauf, über die Pisten oder durch den Tiefschnee hinunter, wahlweise hinter der Figur oder durch ihre eigenen Augen.

![Ski-Sim: Gondel mit Mittelstation, Sessellift, Hütte und Pisten](docs/screenshot.png)

## Spielen

```bash
npm install
npm run dev
```

Dann <http://localhost:5173> öffnen. Nötig sind Node 22.12 oder neuer und ein aktueller Browser mit WebGL. Spielstände liegen im lokalen Speicher des Browsers und lassen sich als Datei exportieren und importieren.

## Bedienung (Kurzfassung)

**Bauen**

- Kamera: WASD/Pfeile bewegen, Q/E drehen, T/F neigen, Mausrad Zoom, rechte Maustaste verschieben.
- Werkzeuge: Lift (L), Piste (P), Piste ändern (B), Info (I); weitere (Hütte, Garage, Hotel, Gelände, Land, Abreißen, Fahren) im Bau-Menü rechts oben.
- Hütte, Garage und Hotel vor dem Setzen drehen: Taste Y (links) oder X (rechts) halten.
- Strg/Cmd+Z nimmt den letzten Bau direkt danach zurück (volle Erstattung).
- Escape bricht ab bzw. schaltet das Werkzeug aus. Das Hilfefenster im Spiel erklärt den Rest.

**Selbst fahren** (Knopf „Fahren“ in der Karte oben links oder Werkzeug „Fahren“ im Bau-Menü)

- A/D lenken, S bremsen, W mit den Stöcken anschieben bzw. bei Tempo in die Hocke (bis etwa 150 km/h).
- E steigt auf der Rampe der Talstation in den Lift ein (an der Mittelstation der Gondel auch aus), Umschalt gehalten im Lift spult vor.
- R setzt auf die letzte Pistenstelle zurück, Leertaste pausiert, Escape führt zurück zum Bauen.
- M (oder ein Klick auf die Minikarte) öffnet die große Karte; das Spiel hält solange an, ein Klick auf Lift oder Piste zeigt Infos. +/− zoomen die Minikarte.
- C wechselt in die Ich-Sicht (Weitwinkel im Einstellungsfenster oder mit dem Mausrad einstellbar, 105–150°).
- Maus ziehen dreht die Kamera um die Figur, das Mausrad ändert den Abstand.

## Entwickeln

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver (Port 5173) |
| `npm run typecheck` | TypeScript-Prüfung |
| `npm test` | alle Tests (Vitest, ohne Browser) |
| `npm run build` | Typprüfung und Produktions-Build nach `dist/` |

Das Spiel ist rein statisch (kein Server, keine Datenbank); alles, auch der Klang, wird im Code erzeugt. Einzige Laufzeit-Abhängigkeit ist [three](https://threejs.org) (MIT).

## Lizenz

MIT, siehe `LICENSE`.
