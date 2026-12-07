import json
import logging
import os
import uuid
from pathlib import Path

from fastapi import APIRouter, File, Header, HTTPException, UploadFile
from fastapi.responses import FileResponse
from starlette.concurrency import run_in_threadpool

from services.media import MediaError, process_video, save_upload
from utils.jobs import get_job, set_job

logger = logging.getLogger(__name__)
router = APIRouter()


@router.post("/transcribe")
async def transcribe_video(
    file: UploadFile = File(...),
    job_id: str | None = Header(default=None, alias="X-Job-ID"),
) -> dict[str, object]:
    if not file.filename:
        raise HTTPException(status_code=400, detail="Choose a video file to upload.")

    try:
        resolved_job_id = str(uuid.UUID(job_id)) if job_id else str(uuid.uuid4())
    except ValueError as error:
        raise HTTPException(status_code=400, detail="The job identifier is invalid.") from error

    set_job(resolved_job_id, status="uploading", progress=25, message="Upload received")
    saved_path: Path | None = None
    try:
        saved_path = await save_upload(file)
        result = await run_in_threadpool(
            process_video,
            saved_path,
            resolved_job_id,
            lambda: set_job(
                resolved_job_id,
                status="generating_transcript",
                progress=90,
                message="Generating transcript",
            ),
            lambda: set_job(
                resolved_job_id,
                status="extracting_audio",
                progress=35,
                message="Extracting audio",
            ),
            lambda: set_job(
                resolved_job_id,
                status="transcribing",
                progress=50,
                message="Transcribing audio",
            ),
        )
        set_job(resolved_job_id, status="completed", progress=100, message="Completed")
        return {"success": True, "job_id": resolved_job_id, **result}
    except MediaError as error:
        set_job(resolved_job_id, status="failed", progress=0, message=str(error))
        raise HTTPException(status_code=error.status_code, detail=str(error)) from error
    except Exception as error:
        logger.exception("Transcription failed for job %s", resolved_job_id)
        message = "Local transcription failed. Check FFmpeg, the Faster-Whisper model cache, and available memory, then try again."
        set_job(resolved_job_id, status="failed", progress=0, message=message)
        raise HTTPException(status_code=500, detail=message) from error
    finally:
        await file.close()
        if saved_path:
            saved_path.unlink(missing_ok=True)


@router.get("/jobs/{job_id}")
def job_status(job_id: str) -> dict[str, object]:
    try:
        normalized_id = str(uuid.UUID(job_id))
    except ValueError as error:
        raise HTTPException(status_code=400, detail="The job identifier is invalid.") from error
    job = get_job(normalized_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Transcription status was not found.")
    return job


@router.get("/transcripts/{job_id}/{format_name}")
def download_transcript(job_id: str, format_name: str) -> FileResponse:
    try:
        normalized_id = str(uuid.UUID(job_id))
    except ValueError as error:
        raise HTTPException(status_code=400, detail="The transcript identifier is invalid.") from error
    if format_name not in {"txt", "srt"}:
        raise HTTPException(status_code=404, detail="That transcript format is not available.")

    transcript_dir = Path(os.getenv("TRANSCRIPT_DIR", "transcripts")).resolve()
    transcript_path = transcript_dir / f"{normalized_id}.{format_name}"
    if not transcript_path.is_file():
        raise HTTPException(status_code=404, detail="The transcript file was not found.")
    return FileResponse(
        transcript_path,
        media_type="text/plain; charset=utf-8",
        filename=f"transcript-{normalized_id}.{format_name}",
    )