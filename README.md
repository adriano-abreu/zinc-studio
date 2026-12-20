<p align="center">
  <img src="build/icon.png" width="128" height="128" alt="Zinc Studio icon">
</p>

<h1 align="center">Zinc Studio</h1>

<p align="center">
  <b>Screen recording with automatic zoom; an open source reimplementation inspired by Screen Studio, built for Windows.</b><br>
  Record the screen, a window or an area, and the editor takes care of the rest: zoom that follows the mouse,<br>
  smoothed cursor, beautiful backgrounds and MP4 or GIF export. Offline, no account and no watermark.
</p>

<p align="center">
  <img alt="Rust + Tauri 2" src="https://img.shields.io/badge/Rust%20%C2%B7%20Tauri%202-b7410e?style=flat-square&logo=rust&logoColor=white">
  <img alt="React + TypeScript" src="https://img.shields.io/badge/React%20%C2%B7%20TypeScript-3178c6?style=flat-square&logo=typescript&logoColor=white">
  <img alt="Windows 10 · 11" src="https://img.shields.io/badge/Windows%2010%20%C2%B7%2011-native-2f7bf5?style=flat-square&logo=windows">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3a3a3a?style=flat-square">
  <img alt="Status: alpha" src="https://img.shields.io/badge/status-alpha-d69e2e?style=flat-square">
</p>

<p align="center">
  <a href="#features">Features</a> ·
  <a href="#whats-in-the-box">In the box</a> ·
  <a href="#shortcuts">Shortcuts</a> ·
  <a href="#under-the-hood">Under the hood</a> ·
  <a href="#command-line-for-ai-agents">Command line</a> ·
  <a href="#getting-started">Getting started</a> ·
  <a href="#downloads">Downloads</a> ·
  <a href="#inspiration">Inspiration</a>
</p>

<br>

> [!NOTE]
> **Zinc Studio started as an experiment:** recreating the experience of a "premium" macOS screen
> recorder on Windows. All the code was written from scratch.

> [!TIP]
> **New in 0.4.0: Zinc Studio is now written in Rust.** The native side, which used to be Electron, was rewritten in
> Rust with [Tauri 2](https://tauri.app/) and uses Windows' WebView2 instead of shipping its own Chromium. The installer
> went from 228 MB (0.3.10) down to 121 MB, and projects and settings stay in the same folder as before.

<br>

<table>
  <tr>
    <td width="25%" valign="top">
      <h3>🎯 Automatic zoom</h3>
      Every click becomes a smooth zoom that follows the mouse. Clicks in a row are merged into a single steady shot.
    </td>
    <td width="25%" valign="top">
      <h3>🖱️ Cinematic cursor</h3>
      The system cursor stays out of the video and the editor draws its own, smoothed by springs, at whatever size you like.
    </td>
    <td width="25%" valign="top">
      <h3>🎨 Ready to post</h3>
      Gradient or custom image backgrounds, padding, rounded corners, shadow and 16:9, 4:3, 1:1 and 9:16 aspect ratios.
    </td>
    <td width="25%" valign="top">
      <h3>⚡ Light while recording</h3>
      Native capture through Windows Graphics Capture with a hardware encoder (NVENC, AMF or Quick Sync) when available.
    </td>
  </tr>
</table>

<br>

## Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Record what matters</h3>
      A floating bar picks what to record: <b>the whole screen</b>, <b>a window</b> (with thumbnails of every open window) or <b>an area</b> drawn with the mouse. Choose the microphone and webcam, turn system audio on or off and set a 3, 5 or 10 second countdown.
      <br><br>
      While recording you can <b>pause</b>, <b>restart</b> from scratch or open the <b>presenter notes</b>, a teleprompter with automatic scrolling. Zinc Studio records the mouse position, every click and the keyboard shortcuts, so the editor knows exactly where the action happened. You can also import an existing video and edit it the same way.
    </td>
    <td width="50%" valign="top">
      <h3>Zoom that understands your video</h3>
      Zooms are created automatically from your clicks and show up on the timeline, where you can move, stretch, delete or add new ones. Each zoom has its own strength (1.1× to 3.5×), can <b>follow the mouse</b> or stay <b>locked to a fixed point</b>, and can be a round <b>magnifier</b> that enlarges only the point of interest. You can also <b>tilt</b> the screen in perspective and play a sound on every zoom.
      <br><br>
      The camera has three motion profiles (<i>smooth</i>, <i>snappy</i> and <i>slow</i>), with optional motion blur. Since the recording is already complete, it anticipates the cursor's movement instead of chasing it.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Cut without fear</h3>
      Split the video into clips with <kbd>S</kbd>, delete what you don't need and playback skips the cuts automatically. Each clip has its own <b>speed</b> (0.25× to 8×) and volume, and paused moments arrive already cut. Undo and redo work for everything, even after dragging a slider.
      <br><br>
      A timeline with its own zoom (<kbd>Ctrl</kbd> + mouse wheel) lets you adjust cuts, zooms and masks with frame accuracy.
    </td>
    <td width="50%" valign="top">
      <h3>Clicks you can see</h3>
      A ripple or circle marks each click, with an optional click sound, and a light <b>zoom pulse</b> gives the action weight. The drawn cursor comes in several sets (macOS, touch, Halloween and more), has four animation options, can be scaled up to 3×, tilt as it moves, remove jitter and hide when idle. The keyboard shortcuts you used can be shown on screen.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Hide and highlight</h3>
      <b>Masks</b> on the timeline (<kbd>M</kbd>) blur emails, passwords and names, or dim the rest of the screen to highlight an area.
      <br><br>
      The <b>webcam</b> recorded alongside appears in a corner, as a circle, rounded or square, and can shrink during zooms.
    </td>
    <td width="50%" valign="top">
      <h3>Clean sound</h3>
      Master volume, <b>noise reduction</b> and voice leveling, plus <b>background music</b> with smooth fade in and out.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Tutorial mode</h3>
      Each click can become a <b>step</b>: an outline is drawn around the point, the rest of the screen dims and a <b>caption</b> explains the action, with optional sound.
    </td>
    <td width="50%" valign="top">
      <h3>Built for AI agents</h3>
      <code>zinc.exe</code> records, lists projects and exports from the terminal, with JSON responses. See the <a href="#command-line-for-ai-agents">command line</a>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>A look that sells the video</h3>
      Fourteen ready-made backgrounds, <b>182 wallpapers</b> in nine collections (Energy, Glassmorphism, Iridescent, macOS, Midnight, Radiant, Raycast, Spring and Sunset), custom gradients and colors, the <b>animated silk</b> (a moving background) or your own image with blur. Adjust padding, corners, inner border, shadow and color correction, and pick the right aspect ratio for YouTube, Instagram, Reels or TikTok. Save the look as <b>presets</b> to reuse in future projects.
    </td>
    <td width="50%" valign="top">
      <h3>Export anywhere</h3>
      <b>MP4</b> (H.264 or HEVC) or <b>GIF</b>, in 720p, 1080p, 1440p or 4K, at 24, 30 or 60 fps, or just the current frame as an image. What you see in the preview is exactly what ends up in the file: the same engine draws the preview and the export.
    </td>
  </tr>
</table>

<br>

## What's in the box

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🎬 Capture</h4>
      Screen · Window · Area · Microphone · System audio · Webcam · Countdown · Pause and restart · Presenter notes · Mouse, click and key tracking · Video import · System tray icon · Multiple monitors · NVENC, AMF, Quick Sync and libx264 encoders
    </td>
    <td width="33%" valign="top">
      <h4>✂️ Editing</h4>
      Automatic and manual zooms · Follow-mouse, fixed or magnifier zoom · Cuts, clips and speed · Blur and highlight masks · Undo/redo · Zoomable timeline · Smoothed cursor · Click ripple, sound and pulse · On-screen shortcuts · Noise reduction and music · Tutorial mode · Command palette
    </td>
    <td width="33%" valign="top">
      <h4>📦 Output</h4>
      MP4 (H.264 or HEVC), GIF and single frame · 720p to 4K · 24, 30 and 60 fps · 182 wallpapers in 9 collections, backgrounds, gradients and custom image · Padding, corners, border and shadow · Color correction · Original, 16:9, 4:3, 1:1, 4:5, 3:4, 9:16 and free aspect ratios · Presets · Project library with search and thumbnails · Command line export
    </td>
  </tr>
</table>

<br>

## Shortcuts

| Shortcut | Action |
|---|---|
| <kbd>Space</kbd> | Play / pause |
| <kbd>←</kbd> <kbd>→</kbd> | Seek forward or back (<kbd>Shift</kbd> for bigger jumps) |
| <kbd>,</kbd> <kbd>.</kbd> | Step back or forward one frame |
| <kbd>Home</kbd> / <kbd>End</kbd> | Go to start / end |
| <kbd>L</kbd> | Loop playback |
| <kbd>S</kbd> | Split the clip at the current position |
| <kbd>Z</kbd> | Add a zoom at the current position |
| <kbd>M</kbd> | Add a mask at the current position |
| <kbd>Delete</kbd> | Delete the selected zoom, clip or mask |
| <kbd>Ctrl</kbd> + <kbd>Z</kbd> / <kbd>Ctrl</kbd> + <kbd>Y</kbd> | Undo / redo |
| <kbd>Ctrl</kbd> + <kbd>+</kbd> / <kbd>Ctrl</kbd> + <kbd>-</kbd> | Timeline zoom |
| <kbd>Ctrl</kbd> + <kbd>K</kbd> | Command palette |
| <kbd>Ctrl</kbd> + <kbd>E</kbd> | Export |
| <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>C</kbd> | Copy the current frame |
| <kbd>Esc</kbd> | Close menus or the recording bar |

## Under the hood

- **Rust + Tauri 2:** windows, tray, global shortcuts, capture, projects and ffmpeg live in Rust; the React interface runs in Windows' WebView2.
- **Native capture:** the screen is recorded by ffmpeg 8+'s `gfxcapture` (Windows Graphics Capture), which keeps the system cursor out of the video even with large or custom pointers; `ddagrab` (Desktop Duplication) is the fallback. ffmpeg ships with the app, and the hardware encoder is detected at startup, with `libx264` as the fallback.
- **Mouse and keyboard:** low-level Windows hooks (`WH_MOUSE_LL` and `WH_KEYBOARD_LL`), called directly from Rust, record movements, clicks and keys in sync with the start of the video.
- **System audio:** recorded through WASAPI loopback with [`cpal`](https://github.com/RustAudio/cpal).
- **On-demand media:** the internal `zinc-media` protocol serves the editor only the parts of the video being played, without loading the whole file into memory.
- **Motion engine:** camera and cursor are driven by damped springs (mass, stiffness and damping), simulated once over the whole timeline at 240 Hz. Because it is deterministic, the simulation shows the same motion while scrubbing, in the preview and in the export.
- **A single renderer:** the same `drawFrame` function draws each frame on the preview canvas and on the export canvas.
- **Wallpapers:** the 182 images live in `assets/wallpapers` (and ship with the installer) and the gallery thumbnails in `assets/wallpapers/.thumbs`. The project stores only the reference (`library:Collection/file.jpg`) and the image is reloaded on open, so `project.json` stays a few kilobytes.
- **Export:** the kept clips are rendered in real time, recorded with `MediaRecorder` together with the original audio and converted by ffmpeg to MP4 or GIF.
- **Local projects:** each recording becomes a folder in `%APPDATA%\Zinc Studio\projects`, with the video, the mouse data and your edits. Nothing leaves your computer.

```
src-tauri/       native side in Rust (Tauri 2)
└── src/
    ├── lib.rs         windows, tray, shortcuts, projects and export
    ├── capture.rs     screen capture through ffmpeg and encoder selection
    ├── tracking.rs    mouse, clicks and keys
    ├── loopback.rs    system audio
    ├── media.rs       video and audio served to the editor, waveforms
    ├── control.rs     local channel used by the command line
    └── win.rs         monitors, windows and thumbnails (Win32)
cli/             zinc.exe, the command line, also in Rust
src/renderer/    React interface: recording bar, editor, timeline, motion engine and export
```

## Command line (for AI agents)

`zinc.exe` lets AI agents and scripts record and export without touching the interface.
Every response is JSON on stdout, and the app starts on its own in the tray when needed.

```powershell
zinc record start --window "Chrome" --mic   # starts recording and returns right away
zinc record stop                             # saves and returns the project
zinc export last --out C:\Videos\demo.mp4    # final video with zoom, cursor and background
```

All commands and recipes are in [docs/cli.md](docs/cli.md); `zinc help` shows the summary.

## Getting started

On Windows 10 or 11 you will need:

- [Node.js](https://nodejs.org/) 22 or newer;
- stable [Rust](https://rustup.rs/), with the [Visual C++ Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/);
- [WebView2](https://developer.microsoft.com/microsoft-edge/webview2/), which already comes with Windows 11.

```sh
git clone https://github.com/adriano-abreu/zinc-studio
cd zinc-studio
npm install
npm run fetch:ffmpeg   # downloads ffmpeg into vendor/
npm run build:cli      # builds zinc.exe
npm start              # builds and opens the app
```

ffmpeg and `zinc.exe` are bundled as app resources, so they need to exist before the first `npm start`.
The first Rust build takes a few minutes; the following ones are fast.

Other commands:

```sh
npm run typecheck                                  # checks TypeScript types
cargo test --manifest-path src-tauri/Cargo.toml    # tests for the Rust side
npm run dist                                       # builds the installer in src-tauri/target/release/bundle/nsis/
```

> [!IMPORTANT]
> **Status:** Zinc Studio is in alpha. It works for everyday recording, editing and exporting,
> but expect rough edges: export takes as long as the video, and for now only Windows is supported.
> Found a problem? [Open an issue](https://github.com/adriano-abreu/zinc-studio/issues) with your Windows version,
> graphics card and, if possible, a screenshot.

## Downloads

Installers are attached to each [GitHub release](https://github.com/adriano-abreu/zinc-studio/releases).

| System | File | Notes |
|---|---|---|
| Windows x64 | `Zinc Studio_<version>_x64-setup.exe` | NSIS installer, current user only (no administrator needed); includes `zinc.exe` |

The installer is not signed yet, so Windows SmartScreen may ask for confirmation the first time ("More info" › "Run anyway").

## Inspiration

Zinc Studio was born from the idea of bringing the [Screen Studio](https://screen.studio/) workflow to Windows.

README layout inspired by [PhotoCraft](https://github.com/storytold/photocraft).

---

## License and credits

Zinc Studio is released under the [MIT](LICENSE) license.
Copyright (c) 2026 Adriano Abreu.

Uses [Tauri](https://tauri.app/), [React](https://react.dev/), [Vite](https://vite.dev/),
[FFmpeg](https://ffmpeg.org/) (builds from [gyan.dev](https://www.gyan.dev/ffmpeg/builds/)), [windows-rs](https://github.com/microsoft/windows-rs)
and [cpal](https://github.com/RustAudio/cpal), each under its own license. FFmpeg is distributed under the GPL/LGPL.

The MIT license covers the code. The wallpapers and cursor sets come from Screen Studio and belong to their respective owners.

<sub>Screen Studio is a trademark of its respective owners. Zinc Studio is an independent, open source project, not affiliated with, sponsored or endorsed by Screen Studio; the name is used only to describe the workflow that served as inspiration.</sub>

<p align="center">
  <sub>Made by <a href="https://github.com/adriano-abreu">Adriano Abreu</a>.</sub>
</p>

## Star history

[![Star History Chart](https://api.star-history.com/svg?repos=adriano-abreu/zinc-studio&type=Date)](https://www.star-history.com/#adriano-abreu/zinc-studio&Date)
