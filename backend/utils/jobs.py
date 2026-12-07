import threading
from collections import OrderedDict

_jobs: OrderedDict[str, dict[str, object]] = OrderedDict()
_jobs_lock = threading.Lock()
_MAX_JOBS = 100


def set_job(job_id: str, **values: object) -> None:
    with _jobs_lock:
        job = _jobs.setdefault(job_id, {"job_id": job_id})
        job.update(values)
        _jobs.move_to_end(job_id)
        while len(_jobs) > _MAX_JOBS:
            _jobs.popitem(last=False)


def get_job(job_id: str) -> dict[str, object] | None:
    with _jobs_lock:
        job = _jobs.get(job_id)
        return dict(job) if job else None