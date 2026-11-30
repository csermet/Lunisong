<div align="center">

# Lunisong

**Synced lyrics for YouTube Music, floating on your desktop.**

<img src="docs/media/lyrics.gif" width="800" alt="Lyrics lines in a small floating box, each line appearing in time with the song, tinted with the album's colours.">

[![Release](https://img.shields.io/github/v/release/csermet/lunisong?label=release&color=8b5cf6)](https://github.com/csermet/lunisong/releases/latest)
![Windows · macOS · Linux](https://img.shields.io/badge/Windows%20·%20macOS%20·%20Linux-desktop-0ea5a4)
[![Licence: GPL-3.0](https://img.shields.io/badge/licence-GPL--3.0-f59e0b)](LICENSE)

[Install](#-install) · [How it works](#%EF%B8%8F-how-it-works) · [Build](#%EF%B8%8F-build-from-source)

</div>

## ✨ What you get

|     |                                                                        |
| --- | ---------------------------------------------------------------------- |
| 🎤  | **Lyrics in time** with the song, line by line, from [LRCLIB](https://lrclib.net) |
| 🪟  | **A small floating window**: transparent, draggable, click-through     |
| 🎨  | **Colours from the album art**, picked on your machine                 |
| 🔒  | **Stays on your machine**: the extension only talks to `127.0.0.1`     |

No account, no server. Install and play.

<p align="center">
  <img src="docs/media/themes.png" width="640" alt="The same line in four colour themes: violet, blue, orange, green.">
  <br><sub>Each song gets its own colours</sub>
</p>

## ⚙️ How it works

```mermaid
flowchart LR
    YTM["🎵 YouTube Music<br/>in Chrome"] --> EXT["🧩 Extension"]
    EXT -- "what's playing<br/>+ position" --> OV["🪟 Overlay<br/>on your desktop"]
    OV -- "title, artist" --> LRC[("📚 LRCLIB")]
```

## 📦 Install

1. **Overlay:** grab the installer for your system from the
   [latest release](https://github.com/csermet/lunisong/releases/latest).
   macOS: right click → Open (the build is not notarised).
2. **Extension:** build it once (Node 22, pnpm 11):
   ```sh
   pnpm install --frozen-lockfile
   pnpm --filter lunisong-extension build
   ```
3. **Load it:** `chrome://extensions` → Developer mode → **Load unpacked** →
   `apps/extension/dist`. Play a song on YouTube Music. 🎶

> The extension does not update itself: after a new version, load it again and refresh
> YouTube Music.

## 🛠️ Build from source

```sh
pnpm install --frozen-lockfile
pnpm --filter lunisong-overlay dev          # the overlay, from source
pnpm --filter lunisong-extension build      # the extension into apps/extension/dist
```

<details>
<summary><b>Checks</b> (CI's order)</summary>

`pnpm --filter @lunisong/schemas validate` → `pnpm codegen` (generated types must not change) →
`node scripts/check-versions.mjs` → `pnpm typecheck` → `pnpm lint` → `pnpm test` → `pnpm build`.

</details>

<details>
<summary><b>What is in this repository</b></summary>

| Path | What |
| --- | --- |
| `apps/extension` | Chrome (Manifest V3) extension: reads what YouTube Music plays and sends it to the overlay over a local WebSocket. |
| `apps/overlay` | Electron overlay: the window, the settings, the LRCLIB lookup and every network call. |
| `packages/core` | What the overlay and the view share: reading the lyrics document, the settings, the overlay ↔ view contract. |
| `packages/view` | The lyrics view that draws the lyrics: a compiled, closed part (no source here, see [its licence notice](packages/view/LICENSE.md)). |
| `packages/protocol` | The extension ↔ overlay protocol. |
| `packages/schemas` | JSON schemas of the lyrics document and the timing report, timing-report examples and shared test vectors. |

</details>

## 🔒 Privacy

The overlay asks [LRCLIB](https://lrclib.net) for lyrics (title, artist, album, duration), and
talks to a server or lyrics mirror only if you enter one. The extension talks to the overlay on
your own machine, nothing else.

Word-by-word timing and effects come from a separate Lunisong service, which is not publicly available yet.

## 📄 Licence

The source in this repository is GPL-3.0-only ([`LICENSE`](LICENSE)). The official installers
also contain the lyrics view (`packages/view`), a closed part under
[its own licence notice](packages/view/LICENSE.md);
[`LICENSE-EXCEPTION.md`](LICENSE-EXCEPTION.md) is the GPL section 7 permission that lets the two
ship together. The icons the view draws are Google's Material Symbols, Apache-2.0. The lyrics in
the pictures above are made up.
