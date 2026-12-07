"""四个专家节点的默认路由、客户端请求参数和缺密钥降级。"""
from types import SimpleNamespace
import pytest

import config
from core.review_vote import merge_reviews  # noqa: F401  （确保 core 包可导入，路由测试不依赖它）


# ============================================
# 配置解析
# ============================================

def test_split_model_spec():
    assert config.split_model_spec("glm:glm-4-flash") == ("glm", "glm-4-flash")
    assert config.split_model_spec("deepseek") == ("deepseek", None)
    assert config.split_model_spec(" Qwen:qwen-plus ") == ("qwen", "qwen-plus")


def test_default_experts_match_configured_roles():
    assert config.NODE_MODEL_DEFAULTS == {
        "terminology": "qwen:qwen3.8-flash",
        "translate": "deepseek:deepseek-flash",
        "review": "qwen:qwen3.7-plus",
        "polish": "qwen:qwen3.7-plus",
    }


# ============================================
# 有 key：按配置生效
# ============================================

@pytest.fixture
def all_keys(monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "ds-key", raising=False)
    monkeypatch.setattr(config, "DEEPSEEK_BASE_URL", "https://ds.example/v1", raising=False)
    monkeypatch.setattr(config, "QWEN_API_KEY", "qw-key", raising=False)
    monkeypatch.setattr(config, "QWEN_BASE_URL", "https://qw.example/v1", raising=False)
    monkeypatch.setattr(config, "GLM_API_KEY", "glm-key", raising=False)


def test_resolve_uses_configured_provider_and_model(all_keys, monkeypatch):
    monkeypatch.setattr(config, "NODE_MODELS", {
        "terminology": "glm:glm-4-flash",
        "translate": "deepseek:deepseek-chat",
        "review": "qwen:qwen3.7-max",
        "polish": "glm:glm-4.6",
    }, raising=False)
    plan = config.node_model_plan()
    assert plan["terminology"] == {
        "node": "terminology", "provider": "glm", "model": "glm-4-flash",
        "requested": "glm:glm-4-flash", "fallback": False,
    }
    assert plan["translate"]["model"] == "deepseek-chat"
    assert plan["review"]["model"] == "qwen3.7-max"
    assert plan["polish"]["model"] == "glm-4.6"
    assert all(not info["fallback"] for info in plan.values())


def test_summary_mentions_four_nodes(all_keys, monkeypatch):
    monkeypatch.setattr(config, "NODE_MODELS", {
        "terminology": "glm:glm-4-flash",
        "translate": "deepseek:deepseek-chat",
        "review": "qwen:qwen3.7-max",
        "polish": "glm:glm-4.6",
    }, raising=False)
    summary = config.node_model_summary()
    for word in ("术语=", "翻译=", "审校=", "润色="):
        assert word in summary, summary
    assert "glm-4-flash" in summary and "qwen3.7-max" in summary


# ============================================
# 缺 key：降级必须显式、可观测
# ============================================

def test_missing_glm_key_falls_back_and_marks_it(monkeypatch):
    monkeypatch.setattr(config, "DEEPSEEK_API_KEY", "ds-key", raising=False)
    monkeypatch.setattr(config, "DEEPSEEK_BASE_URL", "https://ds.example/v1", raising=False)
    monkeypatch.setattr(config, "QWEN_API_KEY", "qw-key", raising=False)
    monkeypatch.setattr(config, "QWEN_BASE_URL", "https://qw.example/v1", raising=False)
    monkeypatch.setattr(config, "GLM_API_KEY", None, raising=False)
    monkeypatch.setattr(config, "NODE_MODELS", {
        "terminology": "glm:glm-4-flash",
        "translate": "deepseek:deepseek-chat",
        "review": "qwen:qwen3.7-max",
        "polish": "glm:glm-4.6",
    }, raising=False)

    plan = config.node_model_plan()
    # 自定义 GLM 无 key 时，回到该角色的千问候选，并显式记录降级。
    assert plan["terminology"]["provider"] == "qwen"
    assert plan["terminology"]["model"] == "qwen3.8-flash"
    assert plan["terminology"]["fallback"] is True
    assert plan["terminology"]["requested"] == "glm:glm-4-flash"
    assert plan["polish"]["model"] == "qwen3.7-plus"
    assert plan["polish"]["fallback"] is True
    # 翻译/审校自己的 provider 有 key，不受影响
    assert plan["translate"]["fallback"] is False
    assert plan["review"]["fallback"] is False


def test_default_experts_do_not_need_glm(all_keys, monkeypatch):
    monkeypatch.setattr(config, "NODE_MODELS", config.NODE_MODEL_DEFAULTS)
    monkeypatch.setattr(config, "GLM_API_KEY", None)
    assert all(not info["fallback"] for info in config.node_model_plan().values())


def test_missing_qwen_key_falls_back_to_current_deepseek(all_keys, monkeypatch):
    monkeypatch.setattr(config, "NODE_MODELS", config.NODE_MODEL_DEFAULTS)
    monkeypatch.setattr(config, "QWEN_API_KEY", None)
    plan = config.node_model_plan()
    assert all(info["model"] == "deepseek-flash" for info in plan.values())
    assert [node for node, info in plan.items() if info["fallback"]] == [
        "terminology", "review", "polish",
    ]


def test_no_keys_at_all_does_not_crash(monkeypatch):
    for attr in ("DEEPSEEK_API_KEY", "QWEN_API_KEY", "GLM_API_KEY"):
        monkeypatch.setattr(config, attr, None, raising=False)
    monkeypatch.setattr(config, "NODE_MODELS", config.NODE_MODEL_DEFAULTS)
    plan = config.node_model_plan()
    # 不抛异常，仍然返回配置的模型，由真正调用时报可读的鉴权错误。
    assert plan["translate"]["model"] == "deepseek-flash"
    assert all(info["fallback"] is False for info in plan.values())


# ============================================
# 客户端实例：不同节点必须拿到不同 model 的客户端
# ============================================

def test_llm_for_returns_client_with_expected_model(all_keys, monkeypatch):
    import agent

    monkeypatch.setattr(config, "NODE_MODELS", {
        "terminology": "glm:glm-4-flash",
        "translate": "deepseek:deepseek-chat",
        "review": "qwen:qwen3.7-max",
        "polish": "glm:glm-4.6",
    }, raising=False)
    assert agent.llm_for("terminology").model_name == "glm-4-flash"
    assert agent.llm_for("translate").model_name == "deepseek-chat"
    assert agent.llm_for("review").model_name == "qwen3.7-max"
    assert agent.llm_for("polish").model_name == "glm-4.6"
    # 两个都用 GLM provider，但模型不同 → 必须是两个不同的客户端实例（缓存 key 带 model）
    assert agent.llm_for("terminology") is not agent.llm_for("polish")


def test_default_expert_requests_disable_thinking(all_keys, monkeypatch):
    import agent
    from models import Glossary, ReviewResult

    calls = []
    monkeypatch.setattr(config, "NODE_MODELS", config.NODE_MODEL_DEFAULTS)
    monkeypatch.setattr(config, "REVIEW_PROVIDERS", [])
    monkeypatch.setattr(agent, "_LLM_CACHE", {})

    class MockChat:
        def __init__(self, **kwargs):
            self.request = kwargs

        def with_structured_output(self, schema, *, method):
            assert method == "function_calling"
            result = Glossary(terms=[]) if schema is Glossary else ReviewResult(
                fidelity=95, terminology=95, fluency=95, completeness=95,
            )
            return SimpleNamespace(invoke=lambda _: self.reply(schema, result))

        def reply(self, schema, result):
            calls.append((self.request["model"], self.request.get("extra_body"), schema))
            return result

        def invoke(self, _):
            return self.reply(None, SimpleNamespace(content="Test translation"))

    monkeypatch.setattr(agent, "ChatOpenAI", MockChat)
    agent.extract_terms("测试", "中文", "English")
    agent.translate_segment("测试", "中文", "English")
    agent.review_translation("测试", "Test", "中文", "English")
    agent.polish_translation("测试", "Test", ["style"], "中文", "English")
    assert calls == [
        ("qwen3.8-flash", {"enable_thinking": False}, Glossary),
        ("deepseek-flash", {"thinking": {"type": "disabled"}}, None),
        ("qwen3.7-plus", {"enable_thinking": False}, ReviewResult),
        ("qwen3.7-plus", {"enable_thinking": False}, None),
    ]
