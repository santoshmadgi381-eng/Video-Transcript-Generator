# Video Transcript Generator

A local web application that extracts speech from a video and creates a searchable transcript with timestamps. Video processing and Faster-Whisper inference run on your machine; no account, paid API, or cloud service is involved.

## Requirements

- Python 3.11 or newer
- Node.js 20.9 or newer and npm
- Local FFmpeg binaries at `ffmpeg/ffmpeg.exe` and `ffmpeg/ffprobe.exe` on Windows, or FFmpeg and `ffprobe` available on `PATH` on macOS/Linux
- A CUDA-compatible GPU and drivers are optional. The backend automatically falls back to CPU.

The Faster-Whisper `base` model is downloaded by CTranslate2 on its first use and cached locally. The first transcription therefore needs an internet connection for the model download; subsequent runs use the local cache. For fully offline first use, pre-populate the CTranslate2 model cache before disconnecting.

## Backend

Install FFmpeg first. On Windows, place `ffmpeg.exe` and `ffprobe.exe` in the project-root `ffmpeg/` directory. On macOS, install with `brew install ffmpeg`. On Debian or Ubuntu, install with `sudo apt install ffmpeg`.

From the project root:

```powershell
cd backend
python -m venv venv
```

Activate the environment (`.\venv\Scripts\Activate.ps1` in PowerShell, or `source venv/bin/activate` on macOS/Linux), then run:

```shell
python -m pip install -r requirements.txt
```

Copy `backend/.env.example` to `backend/.env` if you need to change the defaults, then start the API:

```shell
uvicorn main:app --reload
```

The API listens at `http://127.0.0.1:8000`; interactive API documentation is at `http://127.0.0.1:8000/docs`.

## Frontend

In a second terminal, from the project root:

```shell
cd frontend
npm install
npm run dev
```

Open `http://localhost:3000`. To use a different backend address, copy `frontend/.env.example` to `frontend/.env.local`, update `NEXT_PUBLIC_API_URL`, and restart the frontend.

## Processing limits and storage

- Supported video extensions: MP4, MOV, AVI, MKV, WEBM
- Maximum upload size: 500 MB
- Maximum video duration: 30 minutes
- Whisper model: Faster-Whisper `base`
- Audio is extracted as mono 16 kHz PCM WAV by FFmpeg.
- `MAX_DURATION_MINUTES` configures the video duration limit (default `30`); `MAX_UPLOAD_MB` remains an independent 500 MB upload cap.
- The uploaded source and temporary WAV are removed after processing. JSON, TXT, and SRT transcripts are retained in `backend/transcripts/` (or `TRANSCRIPT_DIR`). Remove those files manually when they are no longer needed.
- Job progress is held in memory and is cleared when the backend restarts. The exported transcript files remain on disk.

## API

`POST /api/transcribe` accepts a multipart `file` field and returns the transcript segments, detected language, duration, and a job ID. `X-Job-ID` is an optional UUID header used by the frontend to poll `GET /api/jobs/{job_id}` while processing. Exports are available at `GET /api/transcripts/{job_id}/txt` and `GET /api/transcripts/{job_id}/srt`.

## Troubleshooting

- If the page cannot reach the API, start the backend and confirm `NEXT_PUBLIC_API_URL` matches its address.
- If media cannot be read, verify both `ffmpeg -version` and `ffprobe -version` work in the same terminal used to start the backend.
- CUDA initialization or inference failures automatically retry using CPU `int8`; CPU transcription is slower and uses local system memory.
- If model loading fails, confirm the model cache is writable and that the first-run model download completed.



how to run :- 

backend 
cd backend
uvicorn main:app --reload

frontend:
cd frontend
Set-ExecutionPolicy -Scope Process Bypass
npm run dev