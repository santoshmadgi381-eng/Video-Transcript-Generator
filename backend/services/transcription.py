import logging
import os
import threading
from pathlib import Path

import ctranslate2
from faster_whisper import WhisperModel

logger = logging.getLogger(__name__)

_model: WhisperModel | None = None
_device = "cpu"
_model_lock = threading.Lock()


def _load_model() -> WhisperModel:
    global _model, _device

    if _model is not None:
        return _model

    model_name = os.getenv("WHISPER_MODEL", "base")

    try:
        cuda_available = ctranslate2.get_cuda_device_count() > 0
    except Exception:
        cuda_available = False

    # CPU path (your MX130 machine will use this)
    if not cuda_available:
        logger.warning("CUDA unavailable, loading Faster-Whisper on CPU (int8)")
        _model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
        )
        _device = "cpu"
        return _model

    # CUDA path
    try:
        logger.info("Loading Faster-Whisper %s on CUDA", model_name)

        _model = WhisperModel(
            model_name,
            device="cuda",
            compute_type="float16",
        )

        _device = "cuda"

        logger.info("Loaded Faster-Whisper %s on CUDA", model_name)

    except Exception:
        logger.warning(
            "CUDA initialization failed. Falling back to CPU int8."
        )

        _model = WhisperModel(
            model_name,
            device="cpu",
            compute_type="int8",
        )

        _device = "cpu"

    return _model


def transcribe_audio(
    audio_path: Path,
) -> tuple[list[dict[str, float | str]], str | None]:
    global _model, _device

    with _model_lock:
        model = _load_model()

        try:
            segments, info = model.transcribe(
                str(audio_path),
                beam_size=1,      # was 5
                vad_filter=True,
            )

        except Exception:
            if _device != "cuda":
                raise

            logger.warning(
                "CUDA transcription failed. Falling back to CPU int8."
            )

            _model = WhisperModel(
                os.getenv("WHISPER_MODEL", "base"),
                device="cpu",
                compute_type="int8",
            )

            _device = "cpu"

            segments, info = _model.transcribe(
                str(audio_path),
                beam_size=1,      # was 5
                vad_filter=True,
            )

        transcript = [
            {
                "start": float(segment.start),
                "end": float(segment.end),
                "text": segment.text.strip(),
            }
            for segment in segments
            if segment.text.strip()
        ]

        language = getattr(info, "language", None)

        logger.info(
            "Transcription complete. Segments=%s Language=%s Device=%s",
            len(transcript),
            language,
            _device,
        )

        return transcript, language