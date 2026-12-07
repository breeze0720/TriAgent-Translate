<script setup>
import { computed, ref } from 'vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({
    model: { type: Object, required: true },
    draft: { type: Array, required: true },
    sourceLanguage: { type: Object, default: () => ({}) },
    targetLanguage: { type: Object, default: () => ({}) },
    editable: Boolean,
    busy: Boolean,
    stacked: Boolean,
    empty: Boolean,
    targetPlaceholder: { type: String, default: '暂无译文' }
})
const emit = defineEmits(['edit', 'layout'])
const activeRow = ref(-1)
const rowNodes = new Map()
const rowCount = computed(() => props.model.rows.length)
const isNumbered = computed(() => !props.empty && props.model.mode !== 'document')

function jumpTo(index) {
    const row = rowNodes.get(index)
    if (!row) return
    activeRow.value = index
    row.focus({ preventScroll: true })
    row.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' })
}

defineExpose({ jumpTo })
</script>

<template>
    <section class="document" :class="{ 'document-stacked': stacked, 'document-empty': empty }" aria-labelledby="document-title">
        <header class="document-toolbar">
            <div class="document-heading">
                <UiIcon name="file" :size="17" />
                <h2 id="document-title">原文与译文</h2>
                <span v-if="!empty" class="document-count">{{ model.mode === 'document' ? '整篇' : `${rowCount} 段` }}</span>
            </div>
            <div v-if="!empty" class="layout-toggle" role="group" aria-label="对照布局">
                <button type="button" :aria-pressed="!stacked" aria-label="并排对照" title="并排对照" @click="emit('layout', false)"><UiIcon name="compare" :size="17" /></button>
                <button type="button" :aria-pressed="stacked" aria-label="上下对照" title="上下对照" @click="emit('layout', true)"><UiIcon name="stack" :size="17" /></button>
            </div>
        </header>
        <div v-if="!stacked" class="document-columns" aria-hidden="true">
            <span>原文 <small v-if="sourceLanguage.label">{{ sourceLanguage.label }}</small></span>
            <span>译文 <small v-if="targetLanguage.label">{{ targetLanguage.label }}</small></span>
        </div>
        <div class="document-paper">
            <div
                v-for="(row, index) in model.rows" :key="index"
                :ref="element => element ? rowNodes.set(index, element) : rowNodes.delete(index)"
                class="document-row" :class="{ 'row-active': activeRow === index }"
                :tabindex="isNumbered ? -1 : undefined"
                :role="isNumbered ? 'group' : undefined" :aria-label="isNumbered ? `第 ${index + 1} 段` : undefined"
                @focusout="event => { if (!event.currentTarget.contains(event.relatedTarget)) activeRow = -1 }"
            >
                <div class="document-cell source-cell" role="group" aria-label="原文">
                    <div class="cell-label" aria-hidden="true">原文 <small v-if="sourceLanguage.label">{{ sourceLanguage.label }}</small></div>
                    <span v-if="isNumbered" class="row-number" aria-hidden="true">{{ String(index + 1).padStart(2, '0') }}</span>
                    <p v-if="row.source" class="document-text" :lang="sourceLanguage.tag">{{ row.source }}</p>
                    <div v-else-if="empty" class="empty-cell">
                        <UiIcon name="file" :size="22" />
                        <p>粘贴文本或上传文档</p>
                        <span>创建任务后，原文会显示在这里。</span>
                    </div>
                    <p v-else class="placeholder-text">暂无原文</p>
                </div>
                <div class="document-cell target-cell" role="group" aria-label="译文">
                    <div class="cell-label" aria-hidden="true">译文 <small v-if="targetLanguage.label">{{ targetLanguage.label }}</small></div>
                    <label v-if="editable" class="edit-field">
                        <span class="sr-only">{{ isNumbered ? `编辑第 ${index + 1} 段译文` : '编辑整篇译文' }}</span>
                        <textarea class="document-text edit-text" :lang="targetLanguage.tag" :value="draft[index] ?? row.target" rows="3" spellcheck="false" :readonly="busy" @input="emit('edit', index, $event.target.value)" />
                    </label>
                    <p v-else-if="row.target" class="document-text" :lang="targetLanguage.tag">{{ row.target }}</p>
                    <div v-else-if="empty" class="empty-cell">
                        <UiIcon name="compare" :size="22" />
                        <p>在这里对照译文</p>
                        <span>启用人工审核后，可在定稿前修改译文。</span>
                    </div>
                    <p v-else class="placeholder-text">{{ targetPlaceholder }}</p>
                </div>
            </div>
        </div>
        <footer v-if="!empty && (editable || (model.mode === 'document' && model.rows[0]?.target))" class="document-foot">
            <UiIcon :name="editable ? 'edit' : 'compare'" :size="15" />
            <span v-if="editable">{{ model.mode === 'aligned' ? '可直接编辑右侧译文，修改会随审核提交。' : '当前译文按整篇显示，可直接编辑并随审核提交。' }}</span>
            <span v-else>当前译文未提供段落对应关系，按整篇对照显示。</span>
        </footer>
    </section>
</template>
