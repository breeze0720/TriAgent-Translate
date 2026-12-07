<script setup>
import { ref } from 'vue'
import { statusMeta, truncate } from '../utils/format.js'
import { language } from '../utils/workbench.js'
import UiIcon from './UiIcon.vue'

defineProps({ tasks: { type: Array, required: true }, currentId: String, loading: Boolean, error: String })
const emit = defineEmits(['select', 'create', 'refresh'])
const mobileOpen = ref(false)

function pair(task) {
    const from = language(task.source_lang).label
    const to = language(task.target_lang).label
    return from && to ? `${from} → ${to}` : ''
}
</script>

<template>
    <aside class="task-rail" aria-labelledby="task-list-title">
        <div class="rail-heading">
            <h2 id="task-list-title">翻译任务</h2>
            <button class="btn btn-icon rail-refresh" type="button" aria-label="刷新任务列表" title="刷新任务列表" :disabled="loading" @click="emit('refresh')"><UiIcon name="refresh" :size="16" /></button>
        </div>
        <button class="btn rail-create" type="button" @click="emit('create')"><UiIcon name="plus" :size="18" /> 新建翻译任务</button>
        <button class="rail-mobile" type="button" :aria-expanded="mobileOpen" aria-controls="rail-content" @click="mobileOpen = !mobileOpen">
            切换任务<span v-if="tasks.length"> · {{ tasks.length }}</span><UiIcon name="down" :size="16" />
        </button>
        <div id="rail-content" class="rail-content" :class="{ 'rail-content-open': mobileOpen }">
            <p v-if="error" class="rail-note">{{ error }}</p>
            <p v-else-if="loading && !tasks.length" class="rail-note" role="status">正在加载任务…</p>
            <p v-else-if="!tasks.length" class="rail-note">暂无任务</p>
            <ul v-if="tasks.length" class="task-list">
                <li v-for="task in tasks" :key="task.id">
                    <button type="button" class="task-item" :aria-current="currentId === task.id ? 'true' : undefined" @click="mobileOpen = false; emit('select', task.id)">
                        <UiIcon name="file" :size="16" />
                        <span class="task-item-body">
                            <span class="task-name">{{ task.title || truncate(task.source_text, 36) || '未命名任务' }}</span>
                            <span class="task-meta"><span v-if="pair(task)" class="task-pair">{{ pair(task) }}</span><span class="task-dot" :class="`tone-${statusMeta(task.status).tone}`" aria-hidden="true"></span>{{ statusMeta(task.status).label }}</span>
                        </span>
                    </button>
                </li>
            </ul>
        </div>
    </aside>
</template>
