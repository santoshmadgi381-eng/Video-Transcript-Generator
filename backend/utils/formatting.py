def format_timestamp(seconds: float, decimal: bool = False) -> str:
    milliseconds = max(0, round(seconds * 1000))
    hours, remainder = divmod(milliseconds, 3_600_000)
    minutes, remainder = divmod(remainder, 60_000)
    whole_seconds, milliseconds = divmod(remainder, 1000)
    separator = "," if decimal else ":"
    if decimal:
        return f"{hours:02}:{minutes:02}:{whole_seconds:02},{milliseconds:03}"
    return f"{hours:02}:{minutes:02}:{whole_seconds:02}"


def format_txt(segments: list[dict[str, float | str]]) -> str:
    return "\n".join(
        f"{format_timestamp(float(segment['start']))} {segment['text']}" for segment in segments
    ) + "\n"


def format_srt(segments: list[dict[str, float | str]]) -> str:
    entries = []
    for index, segment in enumerate(segments, start=1):
        start = format_timestamp(float(segment["start"]), decimal=True)
        end = format_timestamp(float(segment["end"]), decimal=True)
        entries.append(f"{index}\n{start} --> {end}\n{segment['text']}")
    return "\n\n".join(entries) + ("\n" if entries else "")