from concurrent.futures import ThreadPoolExecutor
from threading import Event

from fastapi.testclient import TestClient
from langgraph.checkpoint.memory import MemorySaver

import agent
import database
import main
import workflow
from core import runner


def test_review_api_rejects_stale_and_duplicate_submissions(monkeypatch):
    graph = workflow.build_workflow(MemorySaver())
    task = {"id": 23, "source_text": "测试。", "enable_human_review": True, "status": "waiting_human"}
    cfg = {"configurable": {"thread_id": "23"}}
    for owner in [main, runner]:
        monkeypatch.setattr(owner, "get_workflow", lambda: graph)
    monkeypatch.setattr(database, "get_task", lambda _: task)
    monkeypatch.setattr(agent, "extract_terms", lambda **_: [])
    monkeypatch.setattr(agent, "translate_segment", lambda **_: "Test.")
    monkeypatch.setattr(agent, "review_translation", lambda **_: {"overall": 99, "issues": []})
    monkeypatch.setattr(database, "update_task_runtime", lambda *_a, **_kw: None)
    release = Event()
    started = Event()
    def finish(*_):
        started.set()
        release.wait(8)
    monkeypatch.setattr(runner, "_stream", finish)
    state = graph.invoke(workflow.build_initial_state(task), config=cfg)
    revision = state["translation_revision"]
    with ThreadPoolExecutor(max_workers=2) as workers:
        monkeypatch.setattr(main, "_get_executor", lambda: workers)
        client = TestClient(main.app)  # no lifespan, live DB or live LLM
        url = "/api/tasks/23/resume"
        try:
            assert client.post(url, json={"approved": True, "translation_revision": revision - 1}).status_code == 409
            assert client.post(url, json={"approved": True, "translation_revision": revision}).status_code == 200
            assert started.wait(5)
            assert client.post(url, json={"approved": True, "translation_revision": revision}).status_code == 409
        finally:
            release.set()
