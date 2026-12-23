# Job Calendar

Mobile-first peak-season studio calendar for product photographers to track shooting schedules and item-level progress (`Received`, `Shot`, `Retouched`), with zero-friction Colleague View-Only and Editor links.

## Features
- **Luminous Royal-Blue Glass UI** with **Night & White** theme switch
- **Hollow Full-Month Calendar** with Sat/Sun weekend highlight, month switcher, top-right `+` job creation, and multi-day job bars
- **Ongoing Now Highlight Card** with circular progress ring (toggleable ON/OFF)
- **Dual Item Tracking Modes**:
  - **Detailed Sheet Mode**: Upload `.xlsx` / `.csv` directly from mobile or sync a Google Sheet URL with automatic column detection (`SKU`, `Item`, `Received`, `Shot`, `Retouched`)
  - **Simple Count / Pax Mode**: Quick `−` / `+` stage progress counters for simpler shoots
- **Zero-Login Share Links**: Separate private **Editor Link** (`/?edit=...`) and read-only **Colleague Link** (`/?view=...`) enforced server-side

## Run Locally
Zero external dependencies — requires only Node.js 18+:

```bash
node server.js
```

Then open `http://localhost:3000` (check terminal output for your private Editor and Colleague View-Only URLs).
