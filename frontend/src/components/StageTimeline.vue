<script setup>
import { computed } from 'vue'
import UiIcon from './UiIcon.vue'
import { formatTime, normalizeStage, stageLabel } from '../utils/format.js'
import { executionRecords, executionSteps, MODEL_STEPS } from '../utils/flow.js'

const props = defineProps({ detail: { type: Object, required: true }, snapshot: Object, reconnecting: Boolean })
const stages = computed(() => executionSteps(props.detail, props.snapshot))
const records = computed(() => executionRecords(props.detail))
const labels = { idle: '未执行', active: '进行中', complete: '已完成', skipped: '已跳过', disabled: '未启用', waiting: '待确认', unknown: '未记录', degraded: '降级处理', failed: '失败' }
const label = (stage) => ({ glossary: '术语表', supervisor: '主控调度', recovery: '断点恢复', init: '初始化', human_resolved: '人工审核', failed: '执行失败' }[stage] || stageLabel(stage))
function nextLabel(record) {
    if (record.next_stage === 'translate' && ['reviewed', 'human_resolved'].includes(record.from_stage)) return '重译'
    return label(record.next_stage)
}
function reason(code) {
    return ({ primary: '', provider_unavailable: '首选服务未配置', parallel_vote: '并行审校', TimeoutError: '调用超时', APITimeoutError: '调用超时', APIConnectionError: '连接失败', ConnectionError: '连接失败', ReviewUnavailableError: '未获得有效审校结果' }[code] ?? code) || ''
}
</script>

<template>
    <section class="execution-flow" aria-label="执行流程">
        <details class="run-log">
            <summary><UiIcon name="clock" :size="17" /><strong>执行流程</strong><span class="flow-hint">分工与运行记录</span><UiIcon class="disclosure-arrow" name="down" :size="15" /></summary>
            <ol class="flow-roles">
                <li v-for="step in stages" :key="step.key"><strong>{{ step.label }}</strong><span>{{ step.desc }}</span></li>
            </ol>
            <div class="run-log-content">
                <p class="flow-note">LangGraph 主控根据状态调度，不调用大模型。低分可重译；有具体问题才润色。以下按实际执行顺序记录。</p>
                <p v-if="reconnecting" class="tool-note">实时连接正在恢复。</p>
                <p v-if="!records.length" class="tool-note">暂无运行记录。</p>
                <ol v-else class="run-list" aria-label="运行记录">
                    <li v-for="(record, index) in records" :key="index">
                        <span class="log-stage">{{ label(record.stage) }}</span>
                        <div class="log-content">
                            <p>{{ record.note || record.message }}</p>
                            <p v-if="record.next_stage" class="log-model">下一步：{{ nextLabel(record) }}</p>
                            <ul v-if="record.model_attempts?.length" class="log-models" aria-label="实际模型路由记录">
                                <li v-for="attempt in record.model_attempts" :key="[attempt.provider, attempt.model, attempt.outcome, attempt.reason, attempt.fallback].join('|')">
                                    <code>{{ attempt.provider }} / {{ attempt.model }}</code>
                                    <span>{{ attempt.outcome === 'failed' ? '尝试失败' : attempt.fallback ? '切换后返回' : '已返回' }}<template v-if="reason(attempt.reason)"> · {{ reason(attempt.reason) }}</template><template v-if="attempt.count > 1"> · {{ attempt.count }} 次</template></span>
                                </li>
                            </ul>
                            <p v-else-if="MODEL_STEPS.has(normalizeStage(record.stage)) && record.outcome !== 'skipped'" class="log-model">未记录实际模型</p>
                        </div>
                        <time v-if="formatTime(record.at || record.created_at)">{{ formatTime(record.at || record.created_at) }}</time>
                    </li>
                </ol>
            </div>
        </details>
        <ol class="flow-steps" aria-label="节点状态">
            <li v-for="step in stages" :key="step.key" :data-state="step.state" :aria-current="['waiting', 'active'].includes(step.state) ? 'step' : undefined" :title="step.desc">
                <span>{{ step.label }}</span><small>{{ labels[step.state] }}</small>
            </li>
        </ol>
    </section>
</template>
