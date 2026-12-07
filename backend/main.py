from contextlib import asynccontextmanager

from dotenv import load_dotenv
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from routes.transcribe import router
from services.media import ensure_directories, get_media_tool_status

load_dotenv()


@asynccontextmanager
async def lifespan(_: FastAPI):
    ensure_directories()
    get_media_tool_status()
    yield


app = FastAPI(
    title="Video Transcript Generator API",
    version="1.0.0",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
    allow_credentials=False,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Job-ID"],
)
app.include_router(router, prefix="/api")


@app.get("/api/health")
def health_check() -> dict[str, str | bool]:
    media_tools = get_media_tool_status()
    available = all(media_tools.values())
    return {
        "status": "ok" if available else "degraded",
        **media_tools,
        "message": "" if available else "Local ffmpeg/ffprobe executables are missing or unavailable under ffmpeg/.",
    }