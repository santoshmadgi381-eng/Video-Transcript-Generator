"use client";

import { ChangeEvent, DragEvent, KeyboardEvent, useEffect, useMemo, useRef, useState } from "react";

type TranscriptSegment = { start: number; end: number; text: string };
type JobStatus = { status: string; progress: number; message: string };
type ServiceHealth = "checking" | "ready" | "missing-tools" | "offline";
type TranscriptionResponse = {
  success: boolean;
  job_id: string;
  transcript: TranscriptSegment[];
  language: string | null;
  duration: number;
};

const MAX_FILE_SIZE = 500 * 1024 * 1024;
const MAX_VIDEO_DURATION_SECONDS = 30 * 60;
const ALLOWED_EXTENSIONS = ["mp4", "mov", "avi", "mkv", "webm"];
const API_URL = (process.env.NEXT_PUBLIC_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
const PHASES = [
  { id: "uploading", label: "Uploading" },
  { id: "extracting_audio", label: "Extracting audio" },
  { id: "transcribing", label: "Transcribing" },
  { id: "generating_transcript", label: "Generating transcript" },
  { id: "completed", label: "Completed" },
];

function formatTimestamp(seconds: number): string {
  const totalSeconds = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const remainingSeconds = totalSeconds % 60;
  return [hours, minutes, remainingSeconds].map((part) => String(part).padStart(2, "0")).join(":");
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function transcriptText(segments: TranscriptSegment[]): string {
  return segments.map(({ start, text }) => `${formatTimestamp(start)} ${text}`).join("\n");
}

function getErrorMessage(value: unknown): string {
  return value instanceof Error ? value.message : "Something went wrong. Please try again.";
}

function readVideoDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement("video");
    const objectUrl = URL.createObjectURL(file);
    const finish = (duration: number | null) => {
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute("src");
      URL.revokeObjectURL(objectUrl);
      resolve(duration);
    };
    video.preload = "metadata";
    video.onloadedmetadata = () => finish(Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => finish(null);
    video.src = objectUrl;
  });
}

async function checkServiceHealth(signal?: AbortSignal): Promise<ServiceHealth> {
  try {
    const response = await fetch(`${API_URL}/api/health`, { cache: "no-store", signal });
    if (!response.ok) return "offline";
    const result = (await response.json()) as { ffmpeg_available?: boolean; ffprobe_available?: boolean };
    return result.ffmpeg_available && result.ffprobe_available ? "ready" : "missing-tools";
  } catch {
    return "offline";
  }
}

export default function Home() {
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [phase, setPhase] = useState("uploading");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [jobId, setJobId] = useState("");
  const [language, setLanguage] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [copied, setCopied] = useState(false);
  const [serviceHealth, setServiceHealth] = useState<ServiceHealth>("checking");
  const [isCheckingDuration, setIsCheckingDuration] = useState(false);
  const fileValidationRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const transcriptPanelRef = useRef<HTMLDivElement>(null);

  const filteredSegments = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    if (!needle) return segments.map((segment, index) => ({ ...segment, index }));
    return segments
      .map((segment, index) => ({ ...segment, index }))
      .filter((segment) => segment.text.toLocaleLowerCase().includes(needle));
  }, [segments, search]);

  useEffect(() => {
    if (autoScroll && transcriptPanelRef.current) {
      transcriptPanelRef.current.scrollTop = transcriptPanelRef.current.scrollHeight;
    }
  }, [autoScroll, segments]);

  useEffect(() => {
    const controller = new AbortController();
    void checkServiceHealth(controller.signal).then(setServiceHealth);
    return () => controller.abort();
  }, []);

  function selectFile(nextFile: File | undefined) {
    if (!nextFile) return;
    const validationId = ++fileValidationRef.current;
    setIsCheckingDuration(false);
    setError("");
    setSegments([]);
    setJobId("");
    setLanguage(null);
    const extension = nextFile.name.split(".").pop()?.toLowerCase();
    if (!extension || !ALLOWED_EXTENSIONS.includes(extension)) {
      setFile(null);
      setError("That file format is not supported. Choose an MP4, MOV, AVI, MKV, or WEBM video.");
      return;
    }
    if (nextFile.size > MAX_FILE_SIZE) {
      setFile(null);
      setError("This video is larger than 500 MB. Choose a smaller file.");
      return;
    }
    if (nextFile.size === 0) {
      setFile(null);
      setError("This file is empty. Choose a different video.");
      return;
    }
    setFile(nextFile);
    setIsCheckingDuration(true);
    void readVideoDuration(nextFile).then((duration) => {
      if (validationId !== fileValidationRef.current) return;
      if (duration !== null && duration > MAX_VIDEO_DURATION_SECONDS) {
        setFile(null);
        setError("Maximum video length is 30 minutes.");
      }
      setIsCheckingDuration(false);
    });
  }

  function onFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    selectFile(event.target.files?.[0]);
    event.target.value = "";
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    selectFile(event.dataTransfer.files[0]);
  }

  function onDropzoneKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      fileInputRef.current?.click();
    }
  }

  async function readJobStatus(id: string) {
    try {
      const response = await fetch(`${API_URL}/api/jobs/${id}`, { cache: "no-store" });
      if (!response.ok) return;
      const status = (await response.json()) as JobStatus;
      setPhase(status.status);
      setProgress(status.progress);
      if (status.status === "error") setError(status.message);
    } catch {
      // The upload response remains the source of truth if a status poll is missed.
    }
  }

  function postVideo(video: File, id: string): Promise<TranscriptionResponse> {
    return new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      const body = new FormData();
      body.append("file", video);
      request.open("POST", `${API_URL}/api/transcribe`);
      request.setRequestHeader("X-Job-ID", id);
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) setProgress(Math.min(25, Math.round((event.loaded / event.total) * 25)));
      };
      request.upload.onload = () => setPhase("extracting_audio");
      request.onload = () => {
        let response: TranscriptionResponse & { detail?: string };
        try {
          response = JSON.parse(request.responseText) as TranscriptionResponse & { detail?: string };
        } catch {
          reject(new Error("The local server returned an unreadable response."));
          return;
        }
        if (request.status < 200 || request.status >= 300) {
          reject(new Error(response.detail || "The video could not be transcribed."));
          return;
        }
        resolve(response);
      };
      request.onerror = () => reject(new Error("Could not reach the local server. Check that the backend is running."));
      request.onabort = () => reject(new Error("The upload was interrupted."));
      request.send(body);
    });
  }

  async function startTranscription() {
    if (!file || isProcessing) return;
    const id = crypto.randomUUID();
    setJobId(id);
    setError("");
    setSegments([]);
    setPhase("uploading");
    setProgress(0);
    setIsProcessing(true);
    const pollTimer = window.setInterval(() => void readJobStatus(id), 1000);
    try {
      const response = await postVideo(file, id);
      setSegments(response.transcript);
      setLanguage(response.language);
      setPhase("completed");
      setProgress(100);
    } catch (caught) {
      setError(getErrorMessage(caught));
      setPhase("error");
    } finally {
      window.clearInterval(pollTimer);
      setIsProcessing(false);
    }
  }

  async function copyTranscript() {
    try {
      await navigator.clipboard.writeText(transcriptText(segments));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("Clipboard access is unavailable in this browser.");
    }
  }

  function clearSelection() {
    fileValidationRef.current += 1;
    setFile(null);
    setIsCheckingDuration(false);
    setError("");
    setSegments([]);
    setJobId("");
    setLanguage(null);
    setProgress(0);
    setPhase("uploading");
  }

  const activePhaseIndex = PHASES.findIndex(({ id }) => id === phase);

  return (
    <main className="site-shell">
      <header className="topbar">
        <a className="brand" href="#top" aria-label="Frameword home">
          <span className="brand-mark" aria-hidden="true"><i /><i /><i /><i /><i /></span>
          <span>FRAMEWORD</span>
        </a>
        <div className="local-badge">
          <span className={`local-dot${serviceHealth === "missing-tools" || serviceHealth === "offline" ? " is-warning" : ""}${serviceHealth === "checking" ? " is-pending" : ""}`} />
          {serviceHealth === "ready" ? "LOCAL PROCESSING" : serviceHealth === "checking" ? "CHECKING LOCAL SERVER" : serviceHealth === "missing-tools" ? "FFMPEG NOT FOUND" : "LOCAL SERVER OFFLINE"}
        </div>
      </header>

      <div className="workspace" id="top">
        <section className="intro">
          <div className="eyebrow"><span>01</span> VIDEO TO TEXT</div>
          <h1>Video Transcript<br /><em>Generator</em></h1>
          <p>Upload a video and receive a timestamped transcript.</p>
        </section>

        {serviceHealth === "missing-tools" && (
          <div className="health-notice" role="status">
            <span aria-hidden="true">!</span>
            <p>FFmpeg and ffprobe are needed to process videos. Install them and restart the backend; the app can stay open while you do.</p>
            <button type="button" onClick={() => {
              setServiceHealth("checking");
              void checkServiceHealth().then(setServiceHealth);
            }}>Check again</button>
          </div>
        )}
        {serviceHealth === "offline" && (
          <div className="health-notice" role="status">
            <span aria-hidden="true">!</span>
            <p>The local backend is not responding. Start it, then check the connection again.</p>
            <button type="button" onClick={() => {
              setServiceHealth("checking");
              void checkServiceHealth().then(setServiceHealth);
            }}>Check again</button>
          </div>
        )}

        <section className="upload-section" aria-labelledby="upload-heading">
          <div className="section-heading">
            <div>
              <div className="eyebrow">YOUR SOURCE</div>
              <h2 id="upload-heading">Start with a video</h2>
            </div>
            {file && !isProcessing && <button className="text-button" type="button" onClick={clearSelection}>Remove file</button>}
          </div>

          <div
            className={`dropzone${dragging ? " is-dragging" : ""}${file ? " has-file" : ""}`}
            onDragEnter={(event) => { event.preventDefault(); setDragging(true); }}
            onDragOver={(event) => event.preventDefault()}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
            }}
            onDrop={onDrop}
            onKeyDown={onDropzoneKeyDown}
            onClick={() => { if (!file && !isProcessing) fileInputRef.current?.click(); }}
            role="button"
            tabIndex={file || isProcessing ? -1 : 0}
            aria-label="Choose a video file or drop one here"
          >
            <input
              ref={fileInputRef}
              className="visually-hidden"
              type="file"
              accept=".mp4,.mov,.avi,.mkv,.webm,video/mp4,video/quicktime,video/x-msvideo,video/x-matroska,video/webm"
              onChange={onFileInputChange}
              tabIndex={-1}
            />
            {file ? (
              <div className="file-summary">
                <span className="file-type">{file.name.split(".").pop()?.toUpperCase()}</span>
                <span className="file-copy">
                  <strong title={file.name}>{file.name}</strong>
                  <small>{formatFileSize(file.size)} <span>·</span> Ready to transcribe</small>
                </span>
                {!isProcessing && <span className="file-ready" aria-label="Ready">READY</span>}
              </div>
            ) : (
              <div className="drop-content">
                <span className="upload-glyph" aria-hidden="true">↑</span>
                <div className="drop-copy">
                  <strong>Drop a video here</strong>
                  <span>or <button className="browse-button" type="button" onClick={(event) => {
                    event.stopPropagation();
                    fileInputRef.current?.click();
                  }}>browse files</button></span>
                </div>
                <span className="format-note">MP4 · MOV · AVI · MKV · WEBM <i /> UP TO 500 MB</span>
              </div>
            )}
          </div>

          {error && <div className="error-message" role="alert"><span>!</span>{error}</div>}

          <div className="upload-footer">
            <span className="duration-note">MAX DURATION <strong>30 MIN</strong></span>
            <button className="primary-button" type="button" onClick={startTranscription} disabled={!file || isCheckingDuration || isProcessing || serviceHealth !== "ready"}>
              {isProcessing ? "Working on it" : isCheckingDuration ? "Checking video" : serviceHealth === "ready" ? "Generate transcript" : "Local tools required"}
              {!isProcessing && serviceHealth === "ready" && <span aria-hidden="true">↗</span>}
            </button>
          </div>
        </section>

        {(isProcessing || phase === "completed" || phase === "error") && (
          <section className="progress-section" aria-label="Transcription progress">
            <div className="progress-topline">
              <span className="eyebrow">{phase === "error" ? "NEEDS ATTENTION" : "TRANSCRIPTION STATUS"}</span>
              <span className={`progress-state${phase === "error" ? " is-error" : ""}`}>
                {phase === "error" ? "Error" : PHASES.find(({ id }) => id === phase)?.label || "Preparing"}
              </span>
            </div>
            <div className="progress-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
              <span className={phase === "error" ? "bar-error" : ""} style={{ width: `${progress}%` }} />
            </div>
            <div className="phase-list">
              {PHASES.map(({ id, label }, index) => {
                const isCurrent = index === activePhaseIndex && phase !== "error";
                const isDone = activePhaseIndex > index || phase === "completed";
                return (
                  <span className={`${isCurrent ? "is-current" : ""}${isDone ? " is-done" : ""}`} key={id}>
                    <i>{isDone ? "✓" : `0${index + 1}`}</i>{label}
                  </span>
                );
              })}
            </div>
          </section>
        )}

        <section className="transcript-section" aria-labelledby="transcript-heading">
          <div className="section-heading transcript-heading">
            <div>
              <div className="eyebrow">THE RESULT{language ? ` · ${language.toUpperCase()}` : ""}</div>
              <h2 id="transcript-heading">Transcript <span className="segment-count">{segments.length ? `${segments.length} lines` : ""}</span></h2>
            </div>
            <div className="export-actions">
              <button className="secondary-button" type="button" onClick={copyTranscript} disabled={!segments.length}>{copied ? "Copied" : "Copy text"}</button>
              <a className={`download-button${!jobId || !segments.length ? " is-disabled" : ""}`} href={jobId && segments.length ? `${API_URL}/api/transcripts/${jobId}/txt` : undefined} aria-disabled={!jobId || !segments.length}>
                TXT <span aria-hidden="true">↓</span>
              </a>
              <a className={`download-button${!jobId || !segments.length ? " is-disabled" : ""}`} href={jobId && segments.length ? `${API_URL}/api/transcripts/${jobId}/srt` : undefined} aria-disabled={!jobId || !segments.length}>
                SRT <span aria-hidden="true">↓</span>
              </a>
            </div>
          </div>

          <div className="transcript-tools">
            <label className="search-field">
              <span aria-hidden="true" className="search-glyph">⌕</span>
              <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find in transcript" disabled={!segments.length} />
              {search && <button type="button" aria-label="Clear search" onClick={() => setSearch("")}>×</button>}
            </label>
            <label className="toggle-label">
              <input type="checkbox" checked={autoScroll} onChange={(event) => setAutoScroll(event.target.checked)} />
              <span className="toggle-track" aria-hidden="true"><i /></span>
              Auto-scroll
            </label>
          </div>

          <div className="transcript-panel" ref={transcriptPanelRef} aria-live="polite">
            {filteredSegments.length ? (
              <ol className="transcript-list">
                {filteredSegments.map((segment) => (
                  <li key={`${segment.index}-${segment.start}`}>
                    <span className="timestamp">[{formatTimestamp(segment.start)}]</span>
                    <p>{segment.text}</p>
                  </li>
                ))}
              </ol>
            ) : segments.length ? (
              <div className="empty-state search-empty"><strong>No matching lines</strong><span>Try another word or clear your search.</span></div>
            ) : (
              <div className="empty-state">
                <span className="empty-index">00:00:00</span>
                <strong>Your transcript will appear here</strong>
                <span>Choose a video above to get started.</span>
              </div>
            )}
          </div>
          <div className="transcript-footnote"><span>GENERATED LOCALLY WITH FASTER-WHISPER</span><span>YOUR MEDIA IS NOT UPLOADED TO A SERVICE</span></div>
        </section>

        <footer className="page-footer"><span>FRAMEWORD <i /> VIDEO TRANSCRIPT GENERATOR</span><span>LOCAL BY DESIGN</span></footer>
      </div>
    </main>
  );
}
