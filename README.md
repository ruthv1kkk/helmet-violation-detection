# Helmet Violation Detection

A polished full-stack Next.js App Router application for helmet violation detection across uploaded images, uploaded videos, browser camera snapshots, and RTSP streams.

## Features

- Premium dark gaming-tech dashboard with neon gradients, glassmorphism, animated accents, and responsive layouts.
- Three workflows:
  - Image upload detection with preview and overlay boxes.
  - Video upload detection with preview and overlay boxes.
  - Browser camera snapshot and RTSP stream detection.
- Server-side API routes for `/api/detect/image`, `/api/detect/video`, and `/api/detect/stream`.
- Production-ready YOLO integration seam using safe `execFile` argument arrays, temporary files, model path validation, runner timeout, and JSON result parsing.
- Deterministic demo mode by default when no YOLO environment variables are configured.
- Structured responses with violation count, helmet count, person count, confidence, timestamps, alerts, and detection boxes.

## Setup

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Demo mode

The app runs in demo mode unless both `YOLO_MODEL_PATH` and `YOLO_RUNNER_COMMAND` are configured. Demo results are deterministic from the uploaded file metadata or stream URL, plausible for UI testing, and always marked with a visible `Demo mode` badge. They are not real safety detections.

## YOLO integration

Copy `.env.example` to `.env.local` and configure:

```bash
YOLO_MODEL_PATH=/absolute/path/to/helmet-yolov8.pt
YOLO_RUNNER_COMMAND=/absolute/path/to/helmet-yolo-runner
```

The API invokes the runner without a shell:

```bash
<YOLO_RUNNER_COMMAND> --model <YOLO_MODEL_PATH> --source <image|video|stream> --input <file-or-url> --format json
```

Expected runner stdout:

```json
{
  "modelName": "helmet-yolov8",
  "detections": [
    {
      "id": "det-1",
      "label": "no_helmet",
      "confidence": 0.94,
      "box": { "x": 0.34, "y": 0.12, "width": 0.16, "height": 0.18 },
      "timestamp": "2026-05-09T12:00:00.000Z"
    }
  ]
}
```

Supported labels are `helmet`, `no_helmet`, `person`, and `motorcycle`. Bounding boxes are normalized coordinates from `0` to `1`.

## API contracts

### Image

`POST /api/detect/image` with multipart form field `file`. Supported types: JPEG, PNG, WebP.

### Video

`POST /api/detect/video` with multipart form field `file`. Supported types: MP4, WebM, QuickTime, Matroska.

### Stream

`POST /api/detect/stream` with JSON:

```json
{ "sourceType": "rtsp", "rtspUrl": "rtsp://camera.local:554/live" }
```

or:

```json
{ "sourceType": "camera", "snapshotDataUrl": "data:image/png;base64,..." }
```

RTSP URLs are validated to `rtsp`, `rtsps`, `http`, or `https`. The YOLO command is never run through shell interpolation.

## Scripts

```bash
npm run dev
npm run build
npm run start
npm run lint
npm run typecheck
```
