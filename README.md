<div align="center">

# Wiser

**An AI buddy that lives next to your cursor — see your screen, hear your voice, dictate anywhere, and remember what matters.**

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20%7C%20macOS-0078D4?style=flat-square)](#quick-start-windows)
[![Stack](https://img.shields.io/badge/Stack-Electron%20%C2%B7%20TypeScript%20%C2%B7%20Vite-6366F1?style=flat-square)](#architecture)
[![Backend](https://img.shields.io/badge/Backend-Cloudflare%20Workers%20%2B%20Durable%20Objects-F38020?style=flat-square)](#architecture)

[Demo Video](https://drive.google.com/file/d/1aI7FwXI5lGlw8wCWfi9okZSVcRmCFK8E/view) · [Windows Releases](https://github.com/CodeWizardAn/Wiser_Windows/releases/latest) · [macOS Releases](https://github.com/yashjaiswal2818/wiser-releases/releases/latest)

</div>

---

## Overview

**Wiser** is a cross-platform desktop AI companion engineered for **Windows** and **macOS**. It pairs low-latency voice interaction, real-time screen understanding, universal system-wide dictation, and visual answer cards with a local-first privacy model.

- **Screen-Aware Voice Assistant**: Hold a hotkey anywhere to ask about what is on your screen. Wiser captures context, speaks back naturally, draws grounded screen marks/highlights, and renders interactive cards (code, tables, charts, 3D scenes, Penrose/Mermaid diagrams).
- **Circle to Save & Ask**: Draw a loop around any region on your screen to ask about *that exact area*, or say *"save this"* to archive the cropped visual, transcript, and voice clip into your local **Scrapbook**.
- **Universal System-Wide Dictation**: Dictate cleanly into any application at the cursor with **Held** or **Hands-Free** modes, Bluetooth headset/earpods sample-rate adaptation, spoken commands, and automatic formatting.
- **Hub Workspace**: A two-pane chat and activity hub featuring **Obsidian Glass (Dark)** and **Pastel-Dot (Light)** themes, full-text search, conversation history, Scrapbook vault export, and a **Live Microphone Switcher & Level Meter**.

---

## Controls & Capabilities

| Feature | Windows | macOS | Behavior |
| :--- | :--- | :--- | :--- |
| **Ask Out Loud** | Hold **`Ctrl + Left Alt`** | Hold **`⌃ Control + ⌥ Option`** | Speaks your question; Wiser responds aloud, points on screen, and shows cards. |
| **Circle to Ask / Save** | Hold **`Ctrl + Left Alt`** + Drag | Hold **`⌃ + ⌥`** + Drag | Focuses on the circled region; say *"save this"* to store as a Scrapbook note. |
| **Dictate (Held)** | Hold **`Right Alt`** | Hold **`Right ⌥ Option`** | Captures speech and pastes cleaned text at your active cursor on release. |
| **Dictate (Hands-Free)** | Double-tap **`Right Alt`** | Double-tap **`Right ⌥ Option`** | Continuously dictates phrase by phrase; tap once to stop. |
| **Ask Silently** | **`Ctrl + Shift + Space`** | **`⌃ + ⇧ + Space`** | Opens a silent prompt for typed questions and floating card answers. |
| **Mic Switcher & Test** | Settings → Voice | Settings → Voice | Pin a specific microphone (or Auto-prefer Bluetooth earpods) with a live RMS meter. |
| **Speaking Voices** | 6 Voices (Nikhil, Anjali, Chris, Serafina, Orion, Iris) | 6 Voices | Supports ElevenLabs streaming & Deepgram TTS with automatic fallback. |
| **Buddies** | Kapi, Bao, Momo, Peach, Hop | Kapi, Bao, Momo, Peach, Hop | Animated cursor-side companion with live audio reactivity. |

---

## Architecture

Wiser splits desktop capture/UI from stateless AI orchestration and ephemeral screen state:

```mermaid
flowchart LR
    subgraph Desktop["Electron Desktop App (Windows & macOS)"]
        UI["Hub & Settings\n(src/renderer)"]
        Voice["Audio & Dictation\n(Phrase / Deepgram / VAD)"]
        Main["Main Process\n(uIOhook, Screen, Typist)"]
    end

    subgraph Edge["Cloudflare Worker (server/)"]
        API["Worker Router\n(index.ts)"]
        DO["Durable Object\n(ScreenStore / Events)"]
    end

    subgraph AI["AI & Speech Providers"]
        LLM["Gemini / Claude / Groq"]
        STT["Groq Whisper / Deepgram"]
        TTS["ElevenLabs / Deepgram TTS"]
    end

    Main <-->|"HTTP / WebSocket"| API
    API <--> DO
    API --> LLM
    API --> STT
    API --> TTS
    UI <-->|"IPC"| Main
    Voice <-->|"IPC"| Main
```

### Repository Structure

| Path | Description |
| :--- | :--- |
| `src/main/` | Electron main process: global key hooks (`pushToTalk.ts`), cursor typing (`typeAtCursor.ts`), screen capture, dictation orchestration (`dictationController.ts`), and local preference stores. |
| `src/renderer/` | Browser renderer windows: Hub UI (`dashboard.ts`, `dashboard.css`), audio capture & resampling (`voice.ts`, `phraseDictation.ts`, `deepgramDictation.ts`), speech playback (`answerSpeechPlayer.ts`), and overlay cards. |
| `src/shared/` | Shared TypeScript IPC contracts, voice definitions (`voices.ts`), and formatting utilities. |
| `server/` | Cloudflare Worker + Durable Objects backend (`index.ts`, `dictation.ts`, `directQuestions.ts`, `elevenLabsStream.ts`). |
| `scripts/` | Cross-platform build, native addon, and verification scripts (`electron-vite.mjs`, `build-native.mjs`). |

---

## Quick Start (Windows)

### 1. Prerequisites
- **Node.js** `22.12+` (see `.nvmrc`)
- **PowerShell** (Windows 10/11)

### 2. Clone & Install
```powershell
git clone https://github.com/CodeWizardAn/Wiser_Windows.git
cd Wiser_Windows
npm install
npm --prefix server install
```

### 3. Configure Environment
- **Client (`.env`)**: Copy `.env.example` to `.env` and point `WISER_SERVER_URL=http://127.0.0.1:8787` for local development (or your deployed Cloudflare Worker URL).
- **Server (`server/.dev.vars`)**: Add your provider API keys (`VISION_API_KEY`, `GROQ_API_KEY`, `ELEVENLABS_API_KEY`, and optionally `ANTHROPIC_API_KEY` / `DEEPGRAM_API_KEY`).

### 4. Run Locally
You can launch using the included one-click launcher (`start-wiser.bat`) or run the backend and desktop app in two terminals:

**Terminal 1 — Backend Server (`http://127.0.0.1:8787`):**
```powershell
cd server
npx wrangler dev --port 8787 --ip 127.0.0.1
```

**Terminal 2 — Wiser Desktop App:**
```powershell
npm run dev
```

### 5. Build Windows Installer
```powershell
npm run dist:win
```
Produces `Wiser-Setup-<version>.exe` in `dist/`.

---

## Quick Start (macOS)

1. Download `Wiser-<version>-arm64.dmg` (Apple Silicon) or `-x64.dmg` (Intel) from [Releases](https://github.com/yashjaiswal2818/wiser-releases/releases/latest) and drag **Wiser** to **Applications**.
2. Because the build is not notarized yet, open **System Settings → Privacy & Security**, scroll down, and click **Open Anyway** (or right-click **Wiser → Open** on macOS 14 and earlier).
3. Complete the onboarding permissions for **Microphone**, **Accessibility**, and **Screen Recording**.

To run from source on macOS:
```bash
npm install
npm run dev
```

---

## Development Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Builds native modules and launches Vite + Electron in hot-reload dev mode. |
| `npm run typecheck` | Runs strict TypeScript checks for both Node (`tsconfig.node.json`) and Web (`tsconfig.web.json`). |
| `npm test` | Executes the Vitest unit & integration test suite. |
| `npm run build` | Builds production `out/main`, `out/preload`, and `out/renderer` bundles. |
| `npm run dist:win` | Packages the Windows NSIS installer (`dist/`). |
| `npm run dist:mac` | Packages the macOS `.dmg` installer (`dist/`). |

---

## Privacy & Security

- **Ephemeral Screen Access**: Wiser captures your screen **only when you press the hotkey**. Screenshots are automatically purged from the Cloudflare Durable Object after **2 minutes**.
- **Local-First Storage**: Your profile, memories, activity history, and Markdown Scrapbook vault remain strictly on your local machine:
  - **Windows Logs & Data**: `%APPDATA%\Wiser\wiser.log`
  - **macOS Logs & Data**: `~/Library/Application Support/Wiser/wiser.log`
- **Secret Redaction**: Sensitive tokens/secrets detected in captured text are masked before storage.
- **Zero Shipped Keys**: All AI/speech API keys stay isolated inside the Cloudflare Worker (`server/`), never bundled into the client binary.

---

## Future Scope

Planned capabilities for scaling Wiser from individual **students & developers** to **teams and enterprise environments**:

| Use Case / Feature | Description | Enterprise Value |
| :--- | :--- | :--- |
| **Context-Aware Code Completion** | AI trained and grounded on internal enterprise codebases for secure, codebase-specific suggestions. | Boosts developer velocity without leaking IP. |
| **Granular Role-Based Access Control** | Enterprise-grade security policies, SSO/SAML, and workspace permission management. | Ensures compliance and data governance. |
| **Offline / Air-Gapped Mode** | Fully self-hosted deployment option (local LLM, STT, and TTS) for strict security environments. | Meets strict enterprise compliance and air-gap requirements. |
| **Audit Logs & Activity Tracking** | Comprehensive, centralized logging of user actions and AI interactions across teams. | Essential for security audits and tracking adoption. |

---

## Credits & License

- Windows port, audio/dictation pipeline, UI theme system, and Windows enhancements maintained in [`CodeWizardAn/Wiser_Windows`](https://github.com/CodeWizardAn/Wiser_Windows).
- Built upon the original [Wiser](https://github.com/yashjaiswal2818/wiser) project by **Yash Jaiswal**, inspired by [Clicky](https://github.com/farzaa/clicky) by Farza (MIT).
- See [LICENSE](LICENSE) for full licensing terms.
