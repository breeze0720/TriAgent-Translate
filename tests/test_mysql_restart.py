"""Opt-in real local MySQL + SQLite restart test, with deterministic model substitutes."""
import os
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import pymysql
import pytest
from fastapi.testclient import TestClient

import agent
import config
import database
import main
import workflow
from core import checkpointer, runner
from init_db import GLOSSARY_DDL, TASK_EVENTS_DDL, TASKS_DDL


WORKER = r'''
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import agent
from core import runner

mode, task_id, log = sys.argv[1:]
agent.extract_terms = lambda **_: [{"term": "source", "translation": "target", "note": ""}]
agent.review_translation = lambda **_: {"overall": 95, "issues": []}
def translate(**kwargs):
    text = kwargs["source_text"]
    with Path(log).open("a", encoding="utf-8") as f:
        f.write(text + "\n")
    if mode == "crash" and text == "Second source paragraph.":
        os._exit(91)
    return "Translated: " + text
agent.translate_segment = translate
if mode == "crash":
    runner.execute_task(int(task_id))
else:
    with ThreadPoolExecutor(max_workers=1) as executor:
        recovered = runner.recover_interrupted_tasks(executor)
    assert recovered == ([int(task_id)] if mode == "recover" else []), recovered
'''


@pytest.mark.skipif(os.getenv("RUN_MYSQL_RECOVERY") != "1", reason="opt in with RUN_MYSQL_RECOVERY=1 (local MySQL, CREATE/DROP scratch schema required)")
def test_mysql_and_sqlite_recovery_with_process_restart(monkeypatch, tmp_path):
    if config.MYSQL_HOST not in {"127.0.0.1", "localhost", "::1"}:
        pytest.fail("Recovery tests require a local MySQL host")
    schema = f"codex_translation_qa_{uuid4().hex}"
    root = Path(__file__).resolve().parents[1]
    sqlite_path = tmp_path / "test-checkpoints.db"
    calls = tmp_path / "mock-calls.txt"
    options = dict(host=config.MYSQL_HOST, port=config.MYSQL_PORT, user=config.MYSQL_USER,
                   password=config.MYSQL_PASSWORD, charset="utf8mb4", autocommit=True, connect_timeout=5)
    # No connection to the application's configured schema: all statements are scoped to this new name.
    tenant = pymysql.connect(**options)
    created = False
    try:
        with tenant.cursor() as cursor:
            cursor.execute(f"CREATE DATABASE `{schema}` CHARACTER SET utf8mb4")
            created = True
            cursor.execute(f"USE `{schema}`")
            for ddl in [TASKS_DDL, TASK_EVENTS_DDL, GLOSSARY_DDL]:
                cursor.execute(ddl)
        monkeypatch.setattr(config, "MYSQL_DATABASE", schema)
        monkeypatch.setattr(config, "CHECKPOINT_DB", str(sqlite_path))
        monkeypatch.setattr(workflow, "_compiled_graph", None)
        env = dict(os.environ, MYSQL_DATABASE=schema, CHECKPOINT_DB=str(sqlite_path), PYTHONIOENCODING="utf-8",
                   DEEPSEEK_API_KEY="", QWEN_API_KEY="", GLM_API_KEY="")
        monkeypatch.setattr(agent, "get_llm", lambda *_a, **_kw: pytest.fail("Live LLM call is forbidden"))
        task_id = database.create_task("First source paragraph.\n\nSecond source paragraph.", enable_human_review=True)
        def process(mode, expected=0):
            result = subprocess.run([sys.executable, "-B", "-c", WORKER, mode, str(task_id), str(calls)],
                                    cwd=root, env=env, capture_output=True, encoding="utf-8", timeout=60)
            assert result.returncode == expected, (result.stdout, result.stderr, result.returncode)

        process("crash", 91)
        assert database.get_task(task_id)["status"] == "running"
        process("recover")
        waiting = database.get_task(task_id)
        assert waiting["status"] == "waiting_human"
        assert any(event["stage"] == "recovery" for event in database.get_events(task_id))
        # A crashed translate node can repeat segment calls from the last committed superstep.
        run_log = calls.read_text(encoding="utf-8").splitlines()
        assert run_log.count("First source paragraph.") == 2
        process("restart_while_waiting")
        assert calls.read_text(encoding="utf-8").splitlines() == run_log
        assert database.get_task(task_id)["status"] == "waiting_human"
        client = TestClient(main.app)
        base = f"/api/tasks/{task_id}"
        revision = client.get(base).json()["translation_revision"]
        with ThreadPoolExecutor(max_workers=1) as executor:
            monkeypatch.setattr(main, "_get_executor", lambda: executor)
            decision = {"approved": True, "translation_revision": revision, "edited_translation": "Human-reviewed delivery."}
            assert client.post(f"{base}/resume", json=decision).status_code == 200
            assert client.post(f"{base}/resume", json=decision).status_code == 409
        finished = database.get_task(task_id)
        assert finished["status"] == "done" and finished["final_result"] == "Human-reviewed delivery."
        events = database.get_events(task_id)
        keys = {(event["stage"], event["version"]) for event in events}
        assert len(keys) == len(events)
        assert len(database.get_glossary(task_id)) == 1
        assert "Human-reviewed delivery." in client.get(f"{base}/export?fmt=md").text
    finally:
        database.close_pool()
        checkpointer.close_checkpointer()
        if created:
            with tenant.cursor() as cursor:
                cursor.execute(f"DROP DATABASE `{schema}`")
        tenant.close()
