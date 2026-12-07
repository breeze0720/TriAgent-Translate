from types import SimpleNamespace

import agent
import config
import workflow
from models import Glossary, ReviewResult


def test_task_history_records_actual_fallback_without_cross_node_leaks(monkeypatch):
    monkeypatch.setattr(config, "NODE_MODELS", {"terminology": "glm:terms", "translate": "deepseek:draft"})
    monkeypatch.setattr(config, "NODE_MODEL_FALLBACKS", {"terminology": ["qwen:backup"]})
    monkeypatch.setattr(config, "provider_available", lambda _: True)

    class Client:
        def __init__(self, model):
            self.model = model

        def with_structured_output(self, *_args, **_kwargs):
            return self

        def invoke(self, _):
            if self.model == "terms":
                raise TimeoutError("not for the task record")
            if self.model == "backup":
                return Glossary(terms=[{"term": "源", "translation": "source"}])
            return SimpleNamespace(content="Translated.")

    monkeypatch.setattr(agent, "get_llm", lambda _provider, model, **_: Client(model))
    state = {"source_text": "源。", "source_lang": "中文", "target_lang": "English", "segments": [{"index": 0, "text": "源。"}, {"index": 1, "text": "文本。"}]}
    terms = workflow.terminology_node(state)["history"][0]["model_attempts"]
    assert [(a["provider"], a["model"], a["outcome"], a["reason"], a["count"]) for a in terms] == [
        ("glm", "terms", "failed", "TimeoutError", 1),
        ("qwen", "backup", "returned", "TimeoutError", 1),
    ]
    assert terms[1]["fallback"] is True
    draft = workflow.translate_node(state)["history"][0]["model_attempts"]
    assert [(a["model"], a["count"]) for a in draft] == [("draft", 2)]
    assert workflow.polish_node({"review": {"issues": []}})["history"][0]["outcome"] == "skipped"


def test_task_history_records_both_parallel_review_routes(monkeypatch):
    monkeypatch.setattr(config, "active_review_providers", lambda: ["qwen", "glm"])
    monkeypatch.setattr(config, "PROVIDER_DEFAULT_MODEL", {"qwen": "judge-a", "glm": "judge-b"})

    def review(provider, model, _prompt):
        if provider == "glm":
            raise ConnectionError("private detail")
        return {**agent._build_review(ReviewResult(fidelity=92, terminology=92, fluency=92, completeness=92)), "provider": provider, "model": model}

    monkeypatch.setattr(agent, "_review_once", review)
    record = workflow.review_node({"source_text": "源。", "translation": "Source.", "source_lang": "中文", "target_lang": "English"})["history"][0]
    assert [(a["model"], a["outcome"], a["reason"]) for a in record["model_attempts"]] == [
        ("judge-a", "returned", "parallel_vote"), ("judge-b", "failed", "ConnectionError"),
    ]


def test_supervisor_records_branch_without_claiming_configured_models_were_used():
    history = workflow.supervisor_node({"stage": "init", "source_text": "源。"})["history"][0]
    assert history["next_stage"] == "terminology"
    assert "配置路由计划" not in history["note"]
