import json
import logging
import os
import subprocess
import uuid
from pathlib import Path
from typing import Callable

from fastapi import UploadFile

from services.transcription import transcribe_audio
from utils.formatting import format_srt, format_txt

ALLOWED_EXTENSIONS = {".mp4", ".mov", ".avi", ".mkv", ".webm"}
CHUNK_SIZE = 1024 * 1024
PROJECT_ROOT = Path(__file__).resolve().parents[2]
FFMPEG_PATH = PROJECT_ROOT / "ffmpeg" / "ffmpeg.exe"
FFPROBE_PATH = PROJECT_ROOT / "ffmpeg" / "ffprobe.exe"
logger = logging.getLogger(__name__)


class MediaError(Exception):
    def __init__(self, message: str, status_code: int = 400) -> None:
        super().__init__(message)
        self.status_code = status_code


def get_upload_dir() -> Path:
    return Path(os.getenv("UPLOAD_DIR", "uploads")).resolve()


def get_transcript_dir() -> Path:
    return Path(os.getenv("TRANSCRIPT_DIR", "transcripts")).resolve()


def get_max_duration_minutes() -> int:
    return int(os.getenv("MAX_DURATION_MINUTES", "30"))


def ensure_directories() -> None:
    get_upload_dir().mkdir(parents=True, exist_ok=True)
    get_transcript_dir().mkdir(parents=True, exist_ok=True)


def _is_runnable_binary(binary_path: Path) -> bool:
    if not binary_path.is_file():
        return False
    try:
        subprocess.run(
            [str(binary_path), "-version"],
            check=True,
            capture_output=True,
            timeout=5,
        )
    except (OSError, subprocess.SubprocessError):
        return False
    return True


def validate_media_tools() -> dict[str, bool]:
    status = {
        "ffmpeg_available": _is_runnable_binary(FFMPEG_PATH),
        "ffprobe_available": _is_runnable_binary(FFPROBE_PATH),
    }
    for tool_name, available in status.items():
        if not available:
            binary_path = FFMPEG_PATH if tool_name == "ffmpeg_available" else FFPROBE_PATH
            logger.warning("Required media tool is missing or cannot run: %s", binary_path)
    return status


def get_media_tool_status() -> dict[str, bool]:
    return validate_media_tools()


async def save_upload(upload: UploadFile) -> Path:
    extension = Path(upload.filename or "").suffix.lower()
    if extension not in ALLOWED_EXTENSIONS:
        raise MediaError("Unsupported video format. Use MP4, MOV, AVI, MKV, or WEBM.")

    max_upload_mb = int(os.getenv("MAX_UPLOAD_MB", "500"))
    max_bytes = max_upload_mb * 1024 * 1024
    destination = get_upload_dir() / f"{uuid.uuid4()}{extension}"
    total_bytes = 0
    try:
        get_upload_dir().mkdir(parents=True, exist_ok=True)
        with destination.open("wb") as output:
            while chunk := await upload.read(CHUNK_SIZE):
                total_bytes += len(chunk)
                if total_bytes > max_bytes:
                    raise MediaError(
                        f"Video exceeds the {max_upload_mb} MB upload limit.",
                        status_code=413,
                    )
                output.write(chunk)
    except Exception:
        destination.unlink(missing_ok=True)
        raise

    if total_bytes == 0:
        destination.unlink(missing_ok=True)
        raise MediaError("The uploaded video is empty.")
    return destination


def get_media_duration(video_path: Path) -> float:
    if not _is_runnable_binary(FFPROBE_PATH):
        raise MediaError(
            f"The local ffprobe executable is missing or unavailable: {FFPROBE_PATH}",
            500,
        )
    try:
        result = subprocess.run(
            [
                str(FFPROBE_PATH),
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(video_path),
            ],
            check=True,
            capture_output=True,
            text=True,
            timeout=30,
        )
        duration = float(result.stdout.strip())
    except (subprocess.SubprocessError, ValueError) as error:
        raise MediaError("This video could not be read. Check the file and try another video.") from error

    if duration <= 0:
        raise MediaError("The video has no readable duration.")
    max_duration_minutes = get_max_duration_minutes()
    if duration > max_duration_minutes * 60:
        raise MediaError(f"Maximum video length is {max_duration_minutes} minutes.")
    return duration


def extract_audio(video_path: Path, audio_path: Path) -> None:
    if not _is_runnable_binary(FFMPEG_PATH):
        raise MediaError(
            f"The local ffmpeg executable is missing or unavailable: {FFMPEG_PATH}",
            500,
        )
    try:
        subprocess.run(
            [
                str(FFMPEG_PATH),
                "-nostdin",
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-i",
                str(video_path),
                "-vn",
                "-acodec",
                "pcm_s16le",
                "-ar",
                "16000",
                "-ac",
                "1",
                str(audio_path),
            ],
            check=True,
            capture_output=True,
            timeout=get_max_duration_minutes() * 60,
        )
    except subprocess.TimeoutExpired as error:
        raise MediaError(
            f"Audio extraction exceeded the {get_max_duration_minutes()}-minute processing limit.",
            408,
        ) from error
    except subprocess.CalledProcessError as error:
        raise MediaError("FFmpeg could not extract audio from this video.") from error


def process_video(
    video_path: Path,
    job_id: str,
    on_generating_transcript: Callable[[], None],
    on_extracting_audio: Callable[[], None],
    on_transcribing: Callable[[], None],
) -> dict[str, object]:
    audio_path = video_path.with_suffix(".wav")
    try:
        duration = get_media_duration(video_path)
        on_extracting_audio()
        extract_audio(video_path, audio_path)
        on_transcribing()
        segments, language = transcribe_audio(audio_path)
        on_generating_transcript()

        transcript_dir = get_transcript_dir()
        transcript_dir.mkdir(parents=True, exist_ok=True)
        transcript_path = transcript_dir / f"{job_id}.json"
        transcript_path.write_text(
            json.dumps({"segments": segments, "language": language}, ensure_ascii=False, indent=2),
            encoding="utf-8",
        )
        (transcript_dir / f"{job_id}.txt").write_text(format_txt(segments), encoding="utf-8")
        (transcript_dir / f"{job_id}.srt").write_text(format_srt(segments), encoding="utf-8")
        return {"transcript": segments, "language": language, "duration": duration}
    finally:
        audio_path.unlink(missing_ok=True)