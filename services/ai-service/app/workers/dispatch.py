import asyncio

from app.workers.celery_app import celery_app


async def enqueue(task_name: str, *args: str) -> None:
    """Raises if the broker is unreachable."""
    await asyncio.to_thread(celery_app.send_task, task_name, args=list(args))