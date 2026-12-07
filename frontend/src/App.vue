<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppHeader from './components/AppHeader.vue'
import TaskSidebar from './components/TaskSidebar.vue'
import BilingualPanel from './components/BilingualPanel.vue'
import ReviewIssues from './components/ReviewIssues.vue'
import GlossaryPanel from './components/GlossaryPanel.vue'
import StageTimeline from './components/StageTimeline.vue'
import CreateTaskModal from './components/CreateTaskModal.vue'
import WorkbenchDialog from './components/WorkbenchDialog.vue'
import NoticeStack from './components/NoticeStack.vue'
import UiIcon from './components/UiIcon.vue'
import { api } from './api/client.js'
import { useTheme } from './composables/useTheme.js'
import { useNotifications } from './composables/useNotifications.js'
import { useTaskStream } from './composables/useTaskStream.js'
import { formatTime, isActiveStatus, isFailedStatus, isSettledStatus, stageLabel, statusMeta } from './utils/format.js'
import { buildDocument, isWaiting, language, primaryAction, reviewIssues, reviewPayload, reviewRoundIsSame, snapshotIsAfter } from './utils/workbench.js'

const { theme, toggleTheme } = useTheme()
const { notices, push, dismiss } = useNotifications()
const { state: streamState, open: startStream, close: stopStream, markSettled } = useTaskStream(onStream)

const tasks = ref([])
const listLoading = ref(true)
const listError = ref('')
const online = ref(true)
const uploadInfo = ref({})
const currentId = ref('')
const detail = ref(null)
const loading = ref(false)
const detailError = ref('')
const editor = ref(null)
const workspaceTitle = ref(null)
const tools = ref('')
const dialog = ref('')
const pendingSwitch = ref('')
const busy = ref('')
const dialogError = ref('')
const glossaryError = ref('')
const reviewComment = ref('')
const draft = ref([])
const activeSnapshot = ref(null)
const awaitingDetails = ref(false)
const acceptedDecisions = new Map()
let selection = 0
let request = 0
let listRequest = 0
let detailTimer
let listTimer
let healthTimer

function readLayout() {
    try { return localStorage.getItem('ap2-compare-layout') === 'stack' } catch { return false }
}
const stacked = ref(readLayout())
watch(stacked, value => {
    try { localStorage.setItem('ap2-compare-layout', value ? 'stack' : 'side') } catch { /* Storage is optional. */ }
})

const isRunning = computed(() => Boolean(detail.value && (awaitingDetails.value || isActiveStatus(detail.value.status))))
const editable = computed(() => Boolean(detail.value && !awaitingDetails.value && isWaiting(detail.value.status)))
const failed = computed(() => isFailedStatus(detail.value?.status))
const rounds = computed(() => Number(detail.value?.retry_count || 0))
const maxRounds = computed(() => Number(detail.value?.max_retries ?? 3))
const canRetry = computed(() => failed.value && rounds.value < maxRounds.value)
const isActive = computed(() => isRunning.value || tasks.value.some(task => isActiveStatus(task.status)))
const title = computed(() => currentId.value ? `任务 ${currentId.value}` : '翻译工作区')
const sourceLanguage = computed(() => language(detail.value?.source_lang))
const targetLanguage = computed(() => language(detail.value?.target_lang))
const pair = computed(() => sourceLanguage.value.label && targetLanguage.value.label ? `${sourceLanguage.value.label} → ${targetLanguage.value.label}` : '')
const doc = computed(() => buildDocument(detail.value, { showTarget: !isRunning.value }))
const baseline = computed(() => doc.value.rows.map(row => row.target))
const dirty = computed(() => editable.value && JSON.stringify(draft.value) !== JSON.stringify(baseline.value))
const issues = computed(() => reviewIssues(isRunning.value ? [] : detail.value?.review?.issues, doc.value.rows))
const action = computed(() => primaryAction(detail.value?.status, { dirty: dirty.value, canRetry: canRetry.value, pending: awaitingDetails.value }))
const stage = computed(() => {
    const stage = activeSnapshot.value?.stage || detail.value?.stage
    if (awaitingDetails.value || isWaiting(activeSnapshot.value?.status)) return '正在载入最新译文'
    if (stage && !['init', 'human_review', 'human_resolved', 'failed'].includes(stage)) return `正在${stageLabel(stage)}`
    if (['pending', 'queued'].includes(detail.value?.status)) return '排队中'
    return '任务处理中'
})
const progress = computed(() => Math.min(100, Math.max(0, Number(activeSnapshot.value?.progress ?? detail.value?.progress) || 0)))
const terminology = computed(() => detail.value?.glossary || [])

function patchList(id, data) {
    tasks.value = tasks.value.map(task => task.id === id ? { ...task, status: data.status ?? task.status } : task)
}

async function refreshList(silent = false) {
    const seq = ++listRequest
    if (!silent) listLoading.value = true
    try {
        const response = await api.listTasks(50)
        if (seq !== listRequest) return
        const list = Array.isArray(response?.tasks) ? response.tasks : []
        tasks.value = list.map(task => {
            const id = String(task.id)
            const prior = acceptedDecisions.get(id)
            return { ...task, id, status: snapshotIsAfter(task, prior) ? task.status : 'running' }
        })
        online.value = true
        listError.value = ''
        if (!currentId.value && tasks.value.length && !dialog.value) selectTask(tasks.value[0].id)
    } catch (error) {
        if (seq !== listRequest) return
        listError.value = error.message || '无法加载任务列表。'
        if (error.status === 0) online.value = false
    } finally {
        if (seq === listRequest) listLoading.value = false
    }
}

function applyDetail(data) {
    const previous = detail.value
    const sameWaiting = reviewRoundIsSame(previous, data)
    const preserveEdits = sameWaiting && dirty.value
    detail.value = data
    awaitingDetails.value = false
    activeSnapshot.value = null
    if (!preserveEdits) draft.value = [...baseline.value]
    if (!sameWaiting) reviewComment.value = ''
    patchList(currentId.value, data)
}

async function loadDetail({ visible = false } = {}) {
    const id = currentId.value
    if (!id) return
    const currentSelection = selection
    const seq = ++request
    if (visible) loading.value = true
    try {
        const data = await api.getTask(id)
        if (currentSelection !== selection || seq !== request) return
        if (!snapshotIsAfter(data, acceptedDecisions.get(id))) {
            if (!detail.value) applyDetail({ ...data, status: 'running' })
            if (['idle', 'closed'].includes(streamState.value)) startStream(id)
            return
        }
        const oldVersion = Number(detail.value?.version)
        const eventVersion = activeSnapshot.value?.version == null ? NaN : Number(activeSnapshot.value.version)
        if (data.version != null && (Number(data.version) < oldVersion || Number(data.version) < eventVersion)) return
        if (awaitingDetails.value && !isSettledStatus(data.status)) return
        if (isWaiting(data.status) || isSettledStatus(data.status)) acceptedDecisions.delete(id)
        applyDetail(data)
        online.value = true
        detailError.value = ''
        if (isSettledStatus(data.status)) markSettled()
        else if (['idle', 'closed'].includes(streamState.value)) startStream(id)
    } catch (error) {
        if (currentSelection !== selection || seq !== request) return
        if (visible || !detail.value || awaitingDetails.value) detailError.value = error.message || '无法加载任务详情。'
        if (error.status === 0) online.value = false
    } finally {
        if (currentSelection === selection && seq === request) loading.value = false
    }
}

function selectTask(id) {
    if (currentId.value === id && detail.value) return
    selection++
    window.clearTimeout(detailTimer)
    stopStream()
    currentId.value = id
    detail.value = null
    detailError.value = ''
    tools.value = ''
    draft.value = []
    reviewComment.value = ''
    glossaryError.value = ''
    activeSnapshot.value = null
    awaitingDetails.value = false
    if (id) loadDetail({ visible: true })
    else loading.value = false
}

function requestSelect(id) {
    if (id === currentId.value) return
    if (!dirty.value) selectTask(id)
    else {
        pendingSwitch.value = id
        openDialog('switch')
    }
}

function onStream(event) {
    const id = currentId.value
    if (!id || String(event.task_id ?? event.id ?? id) !== id || !snapshotIsAfter(event, acceptedDecisions.get(id))) return
    if (event.version != null && Number(event.version) < Number(detail.value?.version)) return
    activeSnapshot.value = event
    patchList(id, event)
    window.clearTimeout(detailTimer)
    if (isSettledStatus(event.status)) {
        awaitingDetails.value = true
        markSettled()
        loadDetail()
        refreshList(true)
    } else {
        // Coalesce node events; the full snapshot contains source segments and the run log.
        detailTimer = window.setTimeout(() => loadDetail(), 250)
    }
}

function openDialog(name) {
    dialogError.value = ''
    dialog.value = name
}

function closeDialog() {
    if (busy.value) return
    dialog.value = ''
    dialogError.value = ''
}

function primary() {
    if (action.value) openDialog(action.value.kind)
}

function edit(index, value) {
    draft.value = draft.value.map((item, position) => index === position ? value : item)
}

function beginRun(id, status, previous) {
    if (previous) acceptedDecisions.set(id, previous)
    if (currentId.value === id && detail.value) {
        request++
        applyDetail({ ...detail.value, status, stage: 'init', progress: 0, error: '' })
        startStream(id)
    }
    patchList(id, { status })
}

async function submitReview(approved) {
    if (!editable.value || busy.value) return
    const payload = reviewPayload({ approved, dirty: dirty.value, translations: draft.value, comment: reviewComment.value })
    if (!payload) {
        dialogError.value = '译文不能为空。请先补充译文，再提交审核。'
        return
    }
    const id = currentId.value
    const previous = detail.value
    if (!Number.isInteger(previous.translation_revision)) {
        dialogError.value = '尚未取得待审核版本，请稍候重新提交。'
        await loadDetail()
        return
    }
    payload.translation_revision = previous.translation_revision
    busy.value = 'review'
    dialogError.value = ''
    try {
        const result = await api.resumeTask(id, payload)
        closeAfterAction()
        beginRun(id, result?.status || 'running', previous)
        push(approved ? '已提交本轮审核。' : (previous.retry_count < previous.max_retries ? '已打回；新译文生成后需要再次审核。' : '已提交驳回。'))
    } catch (error) {
        dialogError.value = error.message || '无法提交审核。'
        if (error.status === 409) loadDetail()
    } finally { busy.value = '' }
}

function closeAfterAction() {
    dialog.value = ''
    nextTick(() => workspaceTitle.value?.focus({ preventScroll: true }))
}

async function retryTask() {
    if (!canRetry.value || busy.value) return
    const id = currentId.value
    busy.value = 'retry'
    dialogError.value = ''
    try {
        const result = await api.retryTask(id)
        closeAfterAction()
        beginRun(id, result?.status || 'pending')
        push('任务已重新排队。')
    } catch (error) {
        dialogError.value = error.message || '无法重试任务。'
    } finally { busy.value = '' }
}

async function saveGlossary(rows) {
    if (busy.value || isRunning.value) return
    const id = currentId.value
    busy.value = 'glossary'
    glossaryError.value = ''
    try {
        const result = await api.saveGlossary(id, rows)
        if (currentId.value === id && detail.value) {
            detail.value.glossary = result?.glossary ?? rows
            await loadDetail()
        }
        push('术语表已保存。')
    } catch (error) {
        if (currentId.value === id) glossaryError.value = error.message || '无法保存术语。'
    } finally { busy.value = '' }
}

async function removeTask() {
    const id = currentId.value
    if (!id || busy.value || isRunning.value) return
    busy.value = 'delete'
    dialogError.value = ''
    try {
        await api.deleteTask(id)
        acceptedDecisions.delete(id)
        closeAfterAction()
        selectTask('')
        await refreshList(true)
        push('任务已删除。')
    } catch (error) {
        dialogError.value = error.message || '无法删除任务。'
    } finally { busy.value = '' }
}

async function createTask(payload) {
    if (busy.value) return
    busy.value = 'create'
    dialogError.value = ''
    try {
        const output = payload.mode === 'file' ? await api.createTaskFromFile(payload.file, payload) : await api.createTask(payload)
        const id = output?.task_id ?? output?.id
        closeAfterAction()
        if (id != null) selectTask(String(id))
        refreshList(true)
        push('翻译任务已创建。')
    } catch (error) {
        dialogError.value = error.message || '无法创建任务。'
    } finally { busy.value = '' }
}

async function checkHealth() {
    try {
        const info = await api.health()
        if (info?.upload) uploadInfo.value = info.upload
        online.value = true
    } catch { online.value = false }
}

function beforeLeave(event) {
    if (!dirty.value) return
    event.preventDefault()
    event.returnValue = true
}

onMounted(() => {
    refreshList()
    checkHealth()
    window.addEventListener('beforeunload', beforeLeave)
    listTimer = window.setInterval(() => {
        if (document.visibilityState !== 'visible' || !isActive.value) return
        refreshList(true)
        if (isRunning.value && !loading.value) loadDetail()
    }, 6000)
    healthTimer = window.setInterval(checkHealth, 20000)
})
onBeforeUnmount(() => {
    window.removeEventListener('beforeunload', beforeLeave)
    window.clearInterval(listTimer)
    window.clearInterval(healthTimer)
    window.clearTimeout(detailTimer)
})
</script>

<template>
    <div class="app">
        <a class="skip-link" href="#workspace">跳到翻译工作区</a>
        <AppHeader :theme="theme" :online="online" @toggle-theme="toggleTheme" />
        <div class="app-frame app-layout" data-enter="">
            <TaskSidebar :tasks="tasks" :current-id="currentId" :loading="listLoading" :error="listError" @create="dirty ? (pendingSwitch = '', openDialog('switch')) : openDialog('create')" @select="requestSelect" @refresh="refreshList()" />
            <main id="workspace" class="workspace" tabindex="-1">
                <header class="workspace-head">
                    <div class="workspace-title">
                        <h1 ref="workspaceTitle" tabindex="-1">{{ title }}</h1>
                        <div v-if="detail" class="workspace-meta">
                            <span v-if="pair">{{ pair }}</span>
                            <span v-if="formatTime(detail.updated_at)">更新于 {{ formatTime(detail.updated_at) }}</span>
                            <span v-if="!isRunning && !editable"><i class="status-dot" :class="`tone-${statusMeta(detail.status).tone}`" aria-hidden="true"></i>{{ statusMeta(detail.status).label }}</span>
                            <span v-if="typeof detail.enable_human_review === 'boolean'">{{ detail.enable_human_review ? '人工确认后定稿' : '自动定稿' }}</span>
                        </div>
                        <p v-else-if="!currentId" class="workspace-description">对照原文与译文，核查问题和术语，再提交审核。</p>
                    </div>
                    <div v-if="detail" class="workspace-actions">
                        <button v-if="action && !editable" type="button" class="btn btn-primary" :disabled="!!busy" @click="primary">
                            <UiIcon :name="{ review: 'check', retry: 'refresh', export: 'download' }[action.kind]" :size="17" /> {{ action.label }}
                        </button>
                        <button v-if="!isRunning" class="btn btn-icon" type="button" aria-label="其他任务操作" title="其他任务操作" :disabled="!!busy" @click="openDialog('task-actions')"><UiIcon name="more" /></button>
                    </div>
                    <button v-else-if="!currentId" class="btn btn-primary empty-action" type="button" @click="openDialog('create')"><UiIcon name="plus" :size="18" /> 新建翻译任务</button>
                </header>

                <div v-if="detail && isRunning" class="status-line" role="status">
                    <span class="status-dot" :class="`tone-${statusMeta(detail.status).tone}`"></span>
                    <span>{{ stage }}</span>
                    <div v-if="isRunning && !awaitingDetails" class="progress-inline"><progress :value="progress" max="100" aria-label="任务进度"></progress><span>{{ Math.round(progress) }}%</span></div>
                </div>
                <p v-if="failed && detail.error" class="workspace-error" role="alert">{{ detail.error }}</p>
                <div v-if="detailError" class="workspace-error error-with-action" role="alert">
                    <p>{{ detailError }}</p>
                    <button class="btn" type="button" @click="loadDetail({ visible: true })">重新加载</button>
                </div>
                <p v-if="loading && !detail" class="loading-state" role="status">正在加载任务详情…</p>

                <StageTimeline v-if="detail" :key="currentId" :detail="detail" :snapshot="activeSnapshot" :reconnecting="streamState === 'reconnecting'" />

                <div v-if="detail" class="workspace-tools">
                    <div class="tool-bar" aria-label="审校工具">
                        <button type="button" :aria-expanded="tools === 'issues'" aria-controls="issues-panel" @click="tools = tools === 'issues' ? '' : 'issues'"><UiIcon name="comment" :size="17" /> 审校问题 <span v-if="issues.length">{{ issues.length }}</span></button>
                        <button type="button" :aria-expanded="tools === 'glossary'" aria-controls="glossary-panel" @click="tools = tools === 'glossary' ? '' : 'glossary'"><UiIcon name="book" :size="17" /> 术语表 <span v-if="terminology.length">{{ terminology.length }}</span></button>
                    </div>
                    <div id="issues-panel" v-show="tools === 'issues'">
                        <p v-if="isRunning" class="tool-section tool-note">本轮执行完成后将显示审校结果。</p>
                        <ReviewIssues v-else :issues="issues" :review="detail.review" :score="detail.score" @locate="editor?.jumpTo($event)" />
                    </div>
                    <div id="glossary-panel" v-show="tools === 'glossary'">
                        <GlossaryPanel :key="currentId" :glossary="terminology" :busy="busy === 'glossary'" :read-only="isRunning" :error="glossaryError" @save="saveGlossary" />
                    </div>
                </div>
                <div v-if="editable" class="review-banner">
                    <div role="status">
                        <strong>等待人工审核<span v-if="rounds"> · 第 {{ rounds }} 轮译文</span></strong>
                        <p>{{ dirty ? '译文修改尚未提交，通过审核后会一并保存。' : '可在右侧直接修改译文，再通过审核或打回。' }}</p>
                    </div>
                    <button class="btn btn-primary" type="button" :disabled="!!busy" @click="primary"><UiIcon name="check" :size="17" /> {{ dirty ? '提交修改' : '提交审核' }}</button>
                </div>
                <BilingualPanel v-if="detail || !currentId" :key="currentId" ref="editor" :model="doc" :draft="draft" :source-language="sourceLanguage" :target-language="targetLanguage" :editable="editable" :busy="!!busy" :stacked="stacked" :empty="!currentId" :target-placeholder="isRunning ? '译文将在本轮完成后显示。' : '暂无译文'" @edit="edit" @layout="stacked = $event" />
            </main>
        </div>

        <CreateTaskModal v-if="dialog === 'create'" :limits="uploadInfo" :submitting="busy === 'create'" :error="dialogError" @close="closeDialog" @submit="createTask" />
        <WorkbenchDialog v-else-if="dialog" :title="{ review: '审核本轮译文', reject: rounds < maxRounds ? '打回本轮译文' : '驳回本轮译文', retry: '重试任务', export: '导出译文', delete: '删除任务', 'task-actions': '其他任务操作', switch: '有未提交的修改' }[dialog]" :busy="!!busy" @close="closeDialog">
            <div class="modal-body">
                <template v-if="dialog === 'review' || dialog === 'reject'">
                    <p v-if="dialog === 'review'">{{ dirty ? '通过后，当前修改将作为交付译文。' : '通过后，当前译文将用于定稿。' }}</p>
                    <p v-else>{{ rounds < maxRounds ? '打回不会保存当前修改。重译完成后，需要审核新一轮译文。' : '本任务已无剩余重译次数。驳回后任务将以失败结束，当前修改不会保存。' }}</p>
                    <label class="field review-field">审核意见（可选）<textarea v-model="reviewComment" class="textarea" data-initial-focus rows="3" :disabled="!!busy" /></label>
                </template>
                <p v-else-if="dialog === 'retry'">重新运行失败的任务。任务将再次进入队列。</p>
                <p v-else-if="dialog === 'switch'">离开当前任务会丢弃未提交的译文修改。</p>
                <p v-else-if="dialog === 'delete'">将永久删除此任务及其译文、术语和运行记录。</p>
                <p v-else-if="dialog === 'export'">选择下载格式。</p>
                <p v-else>可下载当前保存的内容，或删除任务。</p>
                <p v-if="dialogError" class="form-error" role="alert">{{ dialogError }}</p>
            </div>
            <footer class="modal-foot">
                <template v-if="dialog === 'review'">
                    <button class="btn btn-danger" type="button" :disabled="!!busy" @click="openDialog('reject')">{{ rounds < maxRounds ? '打回重译' : '驳回译文' }}</button>
                    <button class="btn btn-primary" type="button" :disabled="!!busy || !editable" @click="submitReview(true)">{{ busy ? '提交中…' : dirty ? '提交修改并通过' : '通过审核' }}</button>
                </template>
                <template v-else-if="dialog === 'reject'">
                    <button class="btn" type="button" :disabled="!!busy" @click="openDialog('review')">返回审核</button>
                    <button class="btn btn-danger-solid" type="button" :disabled="!!busy || !editable" @click="submitReview(false)">{{ busy ? '提交中…' : rounds < maxRounds ? '确认打回重译' : '确认驳回' }}</button>
                </template>
                <template v-else-if="dialog === 'export'">
                    <a class="btn" :href="api.exportUrl(currentId, 'md')" download>下载 Markdown</a>
                    <a class="btn btn-primary" :href="api.exportUrl(currentId, 'docx')" download><UiIcon name="download" :size="16" /> 下载 Word</a>
                </template>
                <template v-else-if="dialog === 'task-actions'">
                    <button class="btn btn-danger" type="button" :disabled="isRunning" @click="openDialog('delete')">删除任务</button>
                    <button class="btn" type="button" @click="openDialog('export')">导出当前内容</button>
                </template>
                <template v-else>
                    <button class="btn" type="button" :disabled="!!busy" @click="closeDialog">取消</button>
                    <button v-if="dialog === 'delete'" class="btn btn-danger-solid" type="button" :disabled="!!busy || isRunning" @click="removeTask">{{ busy ? '删除中…' : '确认删除' }}</button>
                    <button v-else-if="dialog === 'retry'" class="btn btn-primary" type="button" :disabled="!!busy" @click="retryTask">{{ busy ? '重试中…' : '确认重试' }}</button>
                    <button v-else-if="dialog === 'switch'" class="btn btn-danger-solid" type="button" @click="pendingSwitch ? (closeDialog(), selectTask(pendingSwitch)) : openDialog('create')">丢弃修改并继续</button>
                </template>
            </footer>
        </WorkbenchDialog>
        <NoticeStack :items="notices" @dismiss="dismiss" />
    </div>
</template>
