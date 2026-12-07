from types import SimpleNamespace

import agent
import config
from models import Glossary, ReviewResult


def test_actual_expert_invocations_and_timeout_fallback(monkeypatch, caplog):
    requests = []
    monkeypatch.setattr(config, "NODE_MODELS", {
        "terminology": "glm:terms", "translate": "deepseek:draft",
        "review": "qwen:judge", "polish": "glm:polish",
    })
    monkeypatch.setattr(config, "provider_available", lambda _: True)
    monkeypatch.setattr(config, "active_review_providers", lambda: ["qwen"])

    class Client:
        def __init__(self, provider, model):
            self.provider, self.model = provider, model
            self.schema = None

        def with_structured_output(self, schema, **_):
            self.schema = schema
            return self

        def invoke(self, _prompt):
            requests.append((self.provider, self.model, self.schema))
            if self.model == "terms":
                raise TimeoutError("mock timeout")
            if self.schema is Glossary:
                return Glossary(terms=[{"term": "词", "translation": "term"}])
            if self.schema is ReviewResult:
                return ReviewResult(fidelity=95, terminology=95, fluency=95, completeness=95)
            return SimpleNamespace(content="translated")

    monkeypatch.setattr(agent, "get_llm", lambda provider, model, **_: Client(provider, model))
    with caplog.at_level("INFO"):
        assert agent.extract_terms("词", "中文", "English")[0]["translation"] == "term"
        assert agent.translate_segment("词", "中文", "English") == "translated"
        assert agent.review_translation("词", "term", "中文", "English")["overall"] == 95
        assert agent.polish_translation("词", "term", ["style"], "中文", "English") == "translated"
    assert requests == [
        ("glm", "terms", Glossary), ("qwen", "qwen3.8-flash", Glossary),
        ("deepseek", "draft", None), ("qwen", "judge", ReviewResult), ("glm", "polish", None),
    ]
    assert "TimeoutError" in caplog.text and "qwen:qwen3.8-flash" in caplog.text
