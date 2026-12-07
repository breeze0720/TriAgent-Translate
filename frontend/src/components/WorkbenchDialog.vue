<script setup>
import { onBeforeUnmount, onMounted, ref } from 'vue'
import UiIcon from './UiIcon.vue'

const props = defineProps({ title: { type: String, required: true }, busy: Boolean, wide: Boolean })
const emit = defineEmits(['close'])
const dialog = ref(null)
let opener

function close() {
    if (!props.busy) emit('close')
}

function focusInitial() {
    const control = dialog.value?.querySelector('[data-initial-focus]')
    control?.focus({ preventScroll: true })
}

onMounted(() => {
    opener = document.activeElement
    dialog.value?.showModal()
    focusInitial()
})

onBeforeUnmount(() => {
    dialog.value?.close()
    if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true })
})
</script>

<template>
    <dialog ref="dialog" class="modal" :class="{ 'modal-wide': wide }" aria-labelledby="workbench-dialog-title" @cancel.prevent="close">
        <div class="modal-shell">
            <header class="modal-head">
                <div>
                    <h2 id="workbench-dialog-title">{{ title }}</h2>
                    <slot name="description" />
                </div>
                <button class="btn btn-icon" type="button" aria-label="关闭对话框" :disabled="busy" @click="close">
                    <UiIcon name="close" />
                </button>
            </header>
            <slot />
        </div>
    </dialog>
</template>
