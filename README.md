<div align="center">

<img src="web/public/icon-192.png" width="88" alt="" />

# CrewSignal

**A local-first health journal for everyday and spaceflight use. No account required. Explainable guidance backed by cited sources.**

<p>
  <a href="#demo-sandbox">
    <img src="https://img.shields.io/badge/Demo_Sandbox-Run_locally-67448D?style=for-the-badge&logo=rocket&logoColor=white" alt="Run the Demo Sandbox locally" />
  </a>
</p>

<p>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-634684?style=flat-square" alt="License: Apache-2.0" /></a>
  <a href="#downloads"><img src="https://img.shields.io/badge/Platform-Web%20%7C%20Windows%20%7C%20macOS%20%7C%20Linux-403362?style=flat-square" alt="Platforms: Web, Windows, macOS, Linux" /></a>
  <a href="docs/DESIGN.md"><img src="https://img.shields.io/badge/Accessibility-WCAG_2.2_AA_Target_(Pending_Audit)-795284?style=flat-square" alt="Accessibility: WCAG 2.2 AA Target (Pending Full Audit)" /></a>
  <a href="docs/PRIVACY.md"><img src="https://img.shields.io/badge/Privacy-Local--First-533E7E?style=flat-square" alt="Privacy: Local-First" /></a>
</p>

<p>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-514075?style=flat-square&amp;logo=react&amp;logoColor=white" alt="React" /></a>
  <a href="https://www.typescriptlang.org/"><img src="https://img.shields.io/badge/TypeScript-514075?style=flat-square&amp;logo=typescript&amp;logoColor=white" alt="TypeScript" /></a>
  <a href="https://vite.dev/"><img src="https://img.shields.io/badge/Vite-514075?style=flat-square&amp;logo=vite&amp;logoColor=white" alt="Vite" /></a>
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-514075?style=flat-square&amp;logo=tauri&amp;logoColor=white" alt="Tauri" /></a>
  <a href="https://rust-lang.org/"><img src="https://img.shields.io/badge/Rust-514075?style=flat-square&amp;logo=rust&amp;logoColor=white" alt="Rust" /></a>
  <a href="https://sqlite.org/"><img src="https://img.shields.io/badge/SQLite-514075?style=flat-square&amp;logo=sqlite&amp;logoColor=white" alt="SQLite" /></a>
  <a href="https://pnpm.io/"><img src="https://img.shields.io/badge/pnpm-514075?style=flat-square&amp;logo=pnpm&amp;logoColor=white" alt="pnpm" /></a>
</p>

<p>
  <a href="#downloads">Downloads</a> &middot;
  <a href="#core-workflows">Inside the app</a> &middot;
  <a href="#contributors--attribution">Contributors</a> &middot;
  <a href="#research--documentation">Documentation</a> &middot;
  <a href="#what-we-learned">What we learned</a> &middot;
  <a href="#faq">FAQ</a>
</p>

</div>

---

<div align="center">

https://github.com/user-attachments/assets/605aabb3-64a9-4548-89c6-6aed6738401a

</div>

CrewSignal helps people track twelve health indicators on their own device without cloud accounts, telemetry, or hidden black-box scores. Designed for the 2026 NASA International Space Apps Challenge ([Health Monitoring Software](https://www.spaceappschallenge.org/2026/challenges/health-monitoring-software/)), it separates everyday personal logs from mission-day schedules and provides a separate Demo Sandbox for trying sample readings.

CrewSignal is a manual-entry personal journaling and educational prototype. It is **not** endorsed by NASA, CDC, or NIST, does **not** perform clinical diagnosis or flight-readiness certification, and does **not** claim compliance with NASA-STD-3001 Volume 2.

---

<h2 id="downloads" align="center">How do I get started?</h2>

<table align="center">
  <thead>
    <tr>
      <th>Platform</th>
      <th>Package &amp; Requirements</th>
      <th>Offline Install &amp; Notes</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>Windows 11 x64</strong></td>
      <td>NSIS installer with offline WebView2 bootstrapper (<code>CrewSignal_1.0.0_x64-setup.exe</code>)</td>
      <td>Run under your user account, launch from Start, and choose Everyday, Mission, or the isolated Demo workspace. Release asset publishes via <a href="docs/RELEASING.md">RELEASING.md</a>.</td>
    </tr>
    <tr>
      <td><strong>macOS 14+</strong></td>
      <td>Universal / Apple silicon &amp; Intel DMG (<code>CrewSignal_1.0.0_universal.dmg</code>)</td>
      <td>Drag CrewSignal to Applications. Unsigned builds may require right-click Open on first launch; see signing steps in <a href="docs/RELEASING.md">RELEASING.md</a>.</td>
    </tr>
    <tr>
      <td><strong>Ubuntu 22.04 / 24.04</strong></td>
      <td>DEB package &amp; AppImage (<code>x86_64</code>)</td>
      <td>Install the <code>.deb</code> via <code>apt</code> or mark the <code>.AppImage</code> executable. Both run offline against local encrypted storage.</td>
    </tr>
    <tr>
      <td><strong>Offline Web App</strong></td>
      <td>Progressive Web App (modern Chrome, Edge, Firefox, Safari)</td>
      <td>Follow the <a href="#demo-sandbox">Demo Sandbox instructions</a> to try a sample check-in with synthetic data.</td>
    </tr>
  </tbody>
</table>
<p align="center"><em>Release installers are produced from the tagged release workflow documented in <a href="docs/RELEASING.md">docs/RELEASING.md</a>. See <a href="EVIDENCE.md">EVIDENCE.md</a> for the current status of installed-app verification.</em></p>

---

<h2 id="core-workflows" align="center">What is inside the app?</h2>

### How does a week of readings look in CrewSignal?

[A week in readings](docs/demo-script.md) follows a sleep check-in, seven morning pulse measurements and a separate mission log. The walkthroughs use synthetic data in the local web app.

<details open>
  <summary><strong>Can I log just one reading?</strong></summary>
  <p align="center">
    <img src="docs/media/check-in.gif" width="720" alt="Enter seven hours and thirty minutes of sleep and review the save confirmation." />
    <br /><em>Leave the other eleven indicators blank. The sleep entry stays on this device.</em>
  </p>
</details>

<details>
  <summary><strong>How do I bring in a week of readings?</strong></summary>
  <p align="center">
    <img src="docs/media/import.gif" width="720" alt="Choose a CSV, check the timestamp, pulse and notes columns, preview seven valid rows and commit the import." />
    <br /><em>Review the column mapping and any rejected rows before saving.</em>
  </p>
</details>

<details>
  <summary><strong>What changed over the week?</strong></summary>
  <p align="center">
    <img src="docs/media/trends.gif" width="720" alt="Switch the resting heart rate chart to a table of dated pulse readings." />
    <br /><em>The chart shows the range from 67 to 72 bpm. The table gives the exact value for each morning.</em>
  </p>
</details>

<details>
  <summary><strong>Which readings relate to a body system?</strong></summary>
  <p align="center">
    <img src="docs/media/body.gif" width="720" alt="Select Cardiovascular in Body explorer and open the heart rate trend." />
    <br /><em>Body explorer connects a system to its recorded indicators and explains what those readings can tell you.</em>
  </p>
</details>

<details>
  <summary><strong>What will someone see in my report?</strong></summary>
  <p align="center">
    <img src="docs/media/reports.gif" width="720" alt="Clear Include record identifiers, check the excluded fields and export a CSV report." />
    <br /><em>Private notes start excluded. Turn off identifiers as well and check the preview before exporting.</em>
  </p>
</details>

<details>
  <summary><strong>How do I keep a mission log separate?</strong></summary>
  <p align="center">
    <img src="docs/media/mission.gif" width="720" alt="Create a Mission workspace called Lunar Analog and return to Today to view its mission clock." />
    <br /><em>Switch workspaces to track mission days independently of everyday entries.</em>
  </p>
</details>

<h3 id="demo-sandbox">How do I try the Demo Sandbox?</h3>

With Node.js 24.18.0 and pnpm 12.21.0 installed, run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm run demo:web
```

Open the local URL printed by Vite and look for **Synthetic demo data** on Today. Use sample readings only. The sandbox uses separate browser storage and restricts personal imports.

### How do I run CrewSignal locally?

Use Node.js 24.18.0 and pnpm 12.21.0. Run `pnpm install --frozen-lockfile` from the repository root, then `pnpm run dev:web`. See [Contributing](CONTRIBUTING.md) for desktop prerequisites and verification commands.

---

<h2 id="contributors--attribution" align="center">Who built CrewSignal?</h2>

<table align="center">
  <thead>
    <tr>
      <th>Team / Contributor</th>
      <th>Role &amp; Scope</th>
      <th>Notes &amp; Attribution</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>POP N' SEB</strong></td>
      <td>2026 NASA Space Apps Challenge team (Manila, Philippines)</td>
      <td>Project concept, clinical-safety boundaries, unit and math rules, synthetic fixtures (<code>SIM-01</code>, <code>SIM-SCHEDULE</code>, <code>SIM-EMPTY</code>), procedural 3D navigation figure, and final acceptance checks.</td>
    </tr>
    <tr>
      <td><strong>Manila team</strong></td>
      <td><a href="CREDITS.md">Team credits</a></td>
      <td>Gabriel Ardee R. Laraño, Tech Lead<br />Jemuel A. Villaret, Backend Developer<br />Kennz Christian M. Balite, Backend Developer<br />Jeremae Gain Tan, Quality Assurance &amp; Bug Fixing<br />Brionny Renchy Tinonga, UI / UX Developer<br />Ronalyn Parreño, UI / UX Developer</td>
    </tr>
  </tbody>
</table>
<p align="center"><em>Full challenge citations, typeface licenses (Inter v4.1, Geist Mono v1.9.2), three.js (r187), and tool-assistance disclosures live in <a href="CREDITS.md">CREDITS.md</a>.</em></p>

---

<h2 id="research--documentation" align="center">What research informs the app?</h2>

<table align="center">
  <thead>
    <tr>
      <th>Document</th>
      <th>Focus</th>
      <th>Who Should Read It</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><a href="docs/EVIDENCE.md"><code>docs/EVIDENCE.md</code></a></td>
      <td>Spaceflight, CDC, NIST, and CSA evidence table plus retired-source tracking</td>
      <td>Evaluators, domain reviewers, and guidance authors</td>
    </tr>
    <tr>
      <td><a href="docs/ARCHITECTURE.md"><code>docs/ARCHITECTURE.md</code></a></td>
      <td>Workspace boundaries, application ports, atomic transactions, and storage adapters</td>
      <td>Engineers reviewing system design</td>
    </tr>
    <tr>
      <td><a href="docs/DESIGN.md"><code>docs/DESIGN.md</code></a></td>
      <td>Color tokens, typography, WCAG 2.2 AA contrast, and dark/light operational themes</td>
      <td>Designers and accessibility reviewers</td>
    </tr>
    <tr>
      <td><a href="docs/MIGRATION.md"><code>docs/MIGRATION.md</code></a></td>
      <td>Frozen legacy readers, preview/commit flow, and v0.1/v0.2 upgrade integrity checks</td>
      <td>Upgrading users and data-safety reviewers</td>
    </tr>
    <tr>
      <td><a href="docs/PRIVACY.md"><code>docs/PRIVACY.md</code></a></td>
      <td>Local-only storage, Web Crypto encryption, auto-lock, and backup export boundaries</td>
      <td>Privacy-conscious users and security auditors</td>
    </tr>
    <tr>
      <td><a href="docs/RELEASING.md"><code>docs/RELEASING.md</code></a></td>
      <td>Multi-platform packaging, signing notes, offline installers, and release checklists</td>
      <td>Maintainers cutting versioned releases</td>
    </tr>
    <tr>
      <td><a href="CONTRIBUTING.md"><code>CONTRIBUTING.md</code></a></td>
      <td>Workspace setup, worked shared-metric example, CI commands, and troubleshooting</td>
      <td>New contributors opening pull requests</td>
    </tr>
  </tbody>
</table>
<p align="center"><em>Historical test runs and current v1.0.0 verification status are tracked in <a href="EVIDENCE.md">EVIDENCE.md</a>.</em></p>

---

<h2 id="what-we-learned" align="center">What did we learn?</h2>

Early prototypes copied shared TypeScript modules into each app directory with a sync script. That worked until one target drifted slightly behind during a deadline sprint, turning simple schema tweaks into three-way debugging sessions. Moving to pnpm workspaces let both the web app and the Tauri desktop app consume a single validated contract package directly, trading a slightly stricter build boundary for confidence that unit conversions and validation rules never fork silently.

We also learned that combining personal everyday logs and mission-day schedules under a single timestamp field created subtle bugs whenever timezones shifted. Splitting workspaces explicitly, with local calendar dates for Everyday mode and UTC mission-day anchors for Mission mode, meant accepting extra schema fields and migration mapping prompts up front. In return, a user's sleep window or medication-free check-in no longer shifts days when they travel or change mission clocks.

On the guidance side, our first instinct was to surface feedback whenever a trend moved. Testing realistic synthetic histories showed that a one-minute difference across three sleep entries produced noisy alerts that eroded trust immediately. Adding explicit noise guards, minimum coverage counts, and a source-retirement switch made the app quieter, which was the right trade-off for a tool that asks people to read and act on their own data without a clinician in the loop.

---

<h2 id="faq" align="center">What else should I know?</h2>

<details>
  <summary><strong>How does offline privacy and encryption work?</strong></summary>
  <p>CrewSignal stores everything on your device with no cloud account, no analytics beacon, and no background sync. Sensitive payloads and portable backups use standard Web Crypto encryption with user-controlled unlocking and configurable auto-lock. Read <a href="docs/PRIVACY.md">docs/PRIVACY.md</a> for the exact storage and export boundaries, including what is excluded from default report exports.</p>
</details>

<details>
  <summary><strong>How are Everyday, Mission, and Demo workspaces kept separate?</strong></summary>
  <p>Every reading, draft, routine, personal reference, insight, and audit event carries its own <code>workspaceId</code>. Atomic check-in commits reject foreign IDs and stale draft revisions so a Demo click can never leak into a Personal or Mission history. Copying a personal baseline across workspaces is explicit and records provenance metadata.</p>
</details>

<details>
  <summary><strong>Can I upgrade from legacy v0.1 or v0.2 exports?</strong></summary>
  <p>Yes. CrewSignal keeps frozen legacy readers separate from v1 writers so you can preview detected version, record counts, profiles, draft recovery notes, and baseline review items before committing. Repeating an import from the same source is idempotent, and corrupt or unrecognized payloads fail cleanly without overwriting your active store. See <a href="docs/MIGRATION.md">docs/MIGRATION.md</a> for details.</p>
</details>

<details>
  <summary><strong>Does CrewSignal diagnose medical conditions or certify flight readiness?</strong></summary>
  <p>No. CrewSignal is a manual-entry personal health journal and educational prototype. Guidance cards display triggering observations, comparison windows, uncertainty notes, and attributed offline source summaries, along with an explicit non-diagnostic and non-clearance disclaimer. It does not claim compliance with NASA-STD-3001 Volume 2.</p>
</details>

<details>
  <summary><strong>Will my browser data stay saved if I use the web app?</strong></summary>
  <p>The web app persists workspaces locally in IndexedDB inside your browser profile. Browsers can still evict site storage under disk pressure or when you clear browsing data, so save encrypted backups regularly and keep copies outside the browser. For long-term offline storage, use the desktop application and back up your workspace files independently.</p>
</details>

---

<p align="center">Licensed under the <a href="LICENSE">Apache License, Version 2.0</a>. Built by <strong>POP N' SEB</strong> for the 2026 NASA International Space Apps Challenge.</p>
