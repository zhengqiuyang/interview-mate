<div align="center">

# 🎯 InterviewMate · AI Interview Workbench

**Your local-first AI interview coach — Agent Mentor, Mock Interviews, Leitner Spaced Repetition, Job Radar, Application Kanban, and Resume Studio. Zero runtime dependencies.**

[![CI](https://github.com/zhengqiuyang/interview-mate/actions/workflows/ci.yml/badge.svg?style=flat-square)](https://github.com/zhengqiuyang/interview-mate/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/demo-Live_Preview-2563EB?style=flat-square)](https://zhengqiuyang.github.io/interview-mate/?demo=1)
![version](https://img.shields.io/badge/version-0.23.0-0C0E13?style=flat-square)
![license](https://img.shields.io/badge/license-MIT-0D7A52?style=flat-square)
![deps](https://img.shields.io/badge/dependencies-0-0D7A52?style=flat-square)
![node](https://img.shields.io/badge/node-%3E%3D18-339933?style=flat-square)

<p>
  <a href="https://zhengqiuyang.github.io/interview-mate/?demo=1"><b>👉 Try Live Demo (No Install / No API Key)</b></a> ·
  <a href="./README.md">简体中文</a>
</p>

Zero npm runtime dependencies — no `npm install` required:

```bash
node server.js
```

</div>

---

## 📸 Screenshots (Design System v4 · Precision Workbench)

Three high-contrast token themes (**Swiss Light / Ink Dark / Editorial Warm**), grouped sidebar navigation, `<kbd>⌘K</kbd>` / `<kbd>Ctrl+K</kbd>` command palette, and `<kbd>1</kbd>–<kbd>0</kbd>` single-key view switching.

| Dashboard (Swiss Light) | Dashboard (Ink Dark) |
| --- | --- |
| ![Dashboard Light](docs/screenshots/v4-dashboard-light.png) | ![Dashboard Dark](docs/screenshots/v4-dashboard-dark.png) |
| **Interactive Code Lab (JS/Py/C++17 + AI Review)** | **265+ Question Bank & Deep-Dive** |
| ![Code Lab](docs/screenshots/v4-codelab.png) | ![Question Bank](docs/screenshots/v4-bank.png) |

## ✨ Highlights

- **⚡ Interactive Code Lab**: In-browser Web Worker JS sandbox (works offline & on GitHub Pages under strict CSP with 3s infinite-loop termination) + loopback-only local **Python 3 / C++17 (`g++`/`clang++`)** execution, **18 multi-language coding harnesses**, and streaming **AI Code Review**.
- **🤖 Agent Mentor & Multi-Agent Panel**: Prompt-based tool protocol that works with **any OpenAI-compatible model** (OpenAI, DeepSeek, Zhipu GLM, Moonshot Kimi, keyless local Ollama). Calls 10 built-in local tools (`my_stats`, `my_wrong`, `get_profile`, `search_bank`, `add_cards`, `get_resume`, `search_jobs`, `my_applications`, `save_knowledge`, `search_knowledge`) in a multi-step loop, plus a **Skill Market** for custom HTTP tools and expert personas.
- **🎙️ Mock Interviews & Voice Review**: Solo or 4-round campaign mode (Tech → Project → System Design → HR) with **Resume & Long-Term Profile context injection**, full voice loop (TTS + SpeechRecognition + audio recording + filler-word & speaking-speed analytics), and shareable score cards.
- **📚 265+ Question Bank & Open-Source Importer**: 14 categories featuring **C++ (35)**, **AI/LLM & ML Engineering (40)**, **Algorithms & Data Structures (40)**, **Coding Templates (26)**, **Go/Python**, Java, Systems Design, and Frontend/Backend; includes fenced C++/Python/JS Markdown code blocks with one-click copy, plus a built-in **Markdown / GitHub Raw URL importer** to parse any open-source question repo into your personal SRS deck.
- **🔁 Leitner Spaced Repetition & Anki Sync**: 3D flashcards with **Cloze deletion** and **60s timed oral drills**, 26-week practice heatmap, 7-day due forecast, and two-way Anki TSV import/export.
- **💾 Automatic Local Disk Sync & Application Tracking**: When running `node server.js`, progress, notes, resumes, and drafts auto-sync atomically to `data/user-state.json` (never wiped on browser cache clear; `?demo=1` stays isolated). Plus RemoteOK / HN / RSS Job Radar, native PDF & DOCX preview, and 9-column Application Kanban.
- **🔒 Local-First & Hardened**: Zero external server — your API key, notes, resumes, and progress stay in your browser `localStorage` and local `data/` directory. Hardened with loopback `Host` validation (DNS-rebinding protection), loopback-only local code execution (`403` on LAN), strict static CSP headers, two-stage streaming timeouts, and automated `node:test` behavioral tests.

## 🚀 Quick Start

To prepare for a specific interview, select a resume in Job Radar and record the application. Open that application to start a mock interview using its job description, interview stage, and resume. You can resume after refreshing or retry an interrupted report with the same answers. Select the cards you want to practice from the report, then find them in the Review Center. The application keeps a link to each report. You can try the same flow with sample data using `?demo=1`.

```bash
git clone https://github.com/zhengqiuyang/interview-mate.git
cd interview-mate
node server.js
# Open http://127.0.0.1:3000 (or http://127.0.0.1:3000/?demo=1 for mock demo mode)
```

## 🤝 Contributing

Contributions to the question bank, coding harnesses, bug fixes, and docs are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).

## 📄 License

[MIT](LICENSE)
