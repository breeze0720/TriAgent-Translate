<script setup>
import { computed, ref, watch } from 'vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({ glossary: { type: Array, default: () => [] }, busy: Boolean, readOnly: Boolean, error: String })
const emit = defineEmits(['save'])
const rows = ref([])
const editing = ref(false)
const baseline = ref('')
const validationError = ref('')
let rowKey = 0
const cleanRows = () => rows.value.map(({ term, translation, note }) => ({ term: term.trim(), translation: translation.trim(), note: note.trim() }))
const dirty = computed(() => JSON.stringify(cleanRows()) !== baseline.value)

function reset() {
    rows.value = props.glossary.map(item => ({ key: ++rowKey, term: String(item?.term ?? ''), translation: String(item?.translation ?? ''), note: String(item?.note ?? '') }))
    baseline.value = JSON.stringify(cleanRows())
    validationError.value = ''
}

watch(() => props.glossary, () => {
    reset()
    editing.value = false
}, { immediate: true })

function add() {
    rows.value.push({ key: ++rowKey, term: '', translation: '', note: '' })
}

function cancel() {
    reset()
    editing.value = false
}

function save() {
    if (!dirty.value || props.busy || props.readOnly) return
    const data = cleanRows().filter(item => item.term || item.translation || item.note)
    if (data.some(item => !item.term || !item.translation)) {
        validationError.value = '请为每一项填写术语和译法，或删除该项。'
        return
    }
    validationError.value = ''
    emit('save', data)
}
</script>

<template>
    <section class="tool-section" aria-labelledby="glossary-title">
        <div class="tool-heading">
            <h2 id="glossary-title">术语表</h2>
            <button v-if="!editing && !readOnly" class="btn" type="button" @click="editing = true; if (!rows.length) add()"><UiIcon name="edit" :size="15" /> 编辑术语</button>
            <button v-else-if="editing && !readOnly" class="btn" type="button" :disabled="busy" @click="add"><UiIcon name="plus" :size="15" /> 增加术语</button>
        </div>
        <p v-if="readOnly" class="tool-note">任务运行期间只可查看术语。</p>
        <form v-if="editing" @submit.prevent="save">
            <fieldset v-for="(row, index) in rows" :key="row.key" class="glossary-form-row" :disabled="busy || readOnly">
                <legend class="sr-only">第 {{ index + 1 }} 项术语</legend>
                <label>术语<input v-model="row.term" class="input" maxlength="200" /></label>
                <label>译法<input v-model="row.translation" class="input" maxlength="200" /></label>
                <label class="glossary-note">备注（可选）<input v-model="row.note" class="input" maxlength="500" /></label>
                <button class="btn btn-icon" type="button" :aria-label="`删除第 ${index + 1} 项术语`" @click="rows.splice(index, 1)"><UiIcon name="close" :size="16" /></button>
            </fieldset>
            <p v-if="validationError || error" class="form-error" role="alert">{{ validationError || error }}</p>
            <div class="tool-actions">
                <button class="btn" type="button" :disabled="busy" @click="cancel">取消</button>
                <button class="btn btn-primary" type="submit" :disabled="!dirty || busy || readOnly">{{ busy ? '保存中…' : '保存术语' }}</button>
            </div>
        </form>
        <dl v-else-if="rows.length" class="glossary-list">
            <div v-for="row in rows" :key="row.key">
                <dt>{{ row.term }}</dt><dd>{{ row.translation }}<small v-if="row.note">{{ row.note }}</small></dd>
            </div>
        </dl>
        <p v-else class="tool-note">暂无术语。</p>
    </section>
</template>
