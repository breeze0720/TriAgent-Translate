<script setup>
import UiIcon from './UiIcon.vue'

defineProps({ theme: String, online: Boolean })
const emit = defineEmits(['toggle-theme'])
</script>

<template>
    <header class="app-header">
        <div class="header-inner">
            <div class="wordmark">
                <span class="brand-mark"><UiIcon name="mark" :size="22" /></span>
                <span>译笔<small>翻译工作台</small></span>
            </div>
            <div class="header-tools">
                <span v-if="!online" class="connection-state" role="status"><i></i> 服务未连接</span>
                <button class="btn btn-icon theme-toggle" :aria-label="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'" :title="theme === 'dark' ? '切换到浅色模式' : '切换到深色模式'" type="button" @click="emit('toggle-theme')">
                    <UiIcon :name="theme === 'dark' ? 'sun' : 'moon'" />
                </button>
            </div>
        </div>
    </header>
</template>
