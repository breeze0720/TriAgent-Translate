<script setup>
import UiIcon from './UiIcon.vue'
import { normalizeScore } from '../utils/format.js'

defineProps({ issues: { type: Array, required: true }, review: Object, score: [Number, String] })
const emit = defineEmits(['locate'])
</script>

<template>
    <section class="tool-section" aria-labelledby="issues-title">
        <h2 id="issues-title" class="sr-only">审校问题</h2>
        <div v-if="normalizeScore(review?.overall ?? score) !== null" class="score-summary">
            <span>审校总分 <strong>{{ normalizeScore(review?.overall ?? score) }}</strong><span class="score-denominator"> / 100</span></span>
            <details v-if="review" class="score-details">
                <summary>查看分项</summary>
                <dl>
                    <div v-for="[key, label] in [['fidelity', '忠实度'], ['terminology', '术语一致性'], ['fluency', '流畅度'], ['completeness', '完整性']]" :key="key">
                        <dt>{{ label }}</dt><dd>{{ normalizeScore(review[key]) ?? '—' }}</dd>
                    </div>
                </dl>
            </details>
        </div>
        <p v-if="review?.unavailable" class="tool-note">自动审校暂不可用，请人工核对译文。</p>
        <p v-if="!issues.length" class="tool-note">{{ review?.overall != null || score != null ? '本次审校没有列出具体问题。' : '暂无审校记录。' }}</p>
        <template v-else>
            <p v-if="issues.some(issue => issue.rowIndex === null)" class="tool-note">未注明段落的问题不会关联到原文位置。</p>
            <ol class="issue-list">
                <li v-for="(issue, index) in issues" :key="index">
                    <span class="issue-number" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
                    <div>
                        <p v-if="issue.message">{{ issue.message }}</p>
                        <p v-if="issue.suggestion" class="tool-note">建议：{{ issue.suggestion }}</p>
                        <button v-if="issue.rowIndex !== null" class="text-action" type="button" @click="emit('locate', issue.rowIndex)">
                            定位第 {{ issue.rowIndex + 1 }} 段 <UiIcon name="corner" :size="14" />
                        </button>
                    </div>
                </li>
            </ol>
        </template>
    </section>
</template>
