# Ski-Sim

Skigebiet-Manager als 3D-Sandbox im Browser (Three.js, TypeScript). Du baust Lifte, Pisten, Hütten, Garagen und Hotels auf einem zufälligen Alpenberg, führst Gäste, Geld und Saison und schaust ihnen beim Skifahren zu.

![Ski-Sim: Skigebiet mit Liften und Pisten](docs/screenshot.png)

## Spielen

```bash
npm install
npm run dev
```

Dann <http://localhost:5173> öffnen. Nötig sind Node 22.12 oder neuer und ein aktueller Browser mit WebGL. Spielstände liegen im lokalen Speicher des Browsers und lassen sich als Datei exportieren und importieren.

## Bedienung (Kurzfassung)

- Kamera: WASD/Pfeile bewegen, Q/E drehen, T/F neigen, Mausrad Zoom, rechte Maustaste verschieben.
- Werkzeuge: Lift (L), Piste (P), Piste ändern (B), Info (I); weitere (Hütte, Garage, Hotel, Gelände, Land, Abreißen) im Bau-Menü rechts oben.
- Strg/Cmd+Z nimmt den letzten Bau direkt danach zurück (volle Erstattung).
- Escape bricht ab bzw. schaltet das Werkzeug aus. Das Hilfefenster im Spiel erklärt den Rest.

## Entwickeln

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver (Port 5173) |
| `npm run typecheck` | TypeScript-Prüfung |
| `npm test` | alle Tests (Vitest, ohne Browser) |
| `npm run build` | Typprüfung und Produktions-Build nach `dist/` |

Das Spiel ist rein statisch (kein Server, keine Datenbank); alles, auch der Klang, wird im Code erzeugt.

## Lizenz

MIT, siehe `LICENSE`.
