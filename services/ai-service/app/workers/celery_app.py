from celery import Celery

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery("columbus", broker=settings.redis_url, include=["app.workers.tasks"])
celery_app.conf.update(
    task_serializer="json",
    accept_content=["json"],
    task_ignore_result=True,  # progress lives in Postgres, not in Celery
    task_acks_late=True,  # a job is only removed from the queue once it finishes
    task_reject_on_worker_lost=True,  # and returns to the queue if the worker dies
    worker_prefetch_multiplier=1,
    task_time_limit=900,  # not enforced with the Windows solo pool; enforced in Docker
    task_soft_time_limit=840,
    timezone="UTC",
    broker_connection_retry_on_startup=True,
    broker_connection_timeout=3,
    task_publish_retry_policy={
        "max_retries": 2,
        "interval_start": 0.2,
        "interval_step": 0.3,
        "interval_max": 1,
    },
    broker_transport_options={"visibility_timeout": 3600, "socket_connect_timeout": 3},
)