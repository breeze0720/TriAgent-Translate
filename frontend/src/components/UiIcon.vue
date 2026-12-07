<script setup>
defineProps({ name: { type: String, required: true }, size: { type: Number, default: 18 } })
const paths = {
    mark: 'M3 5h7v14H3zM14 5h7v14h-7zM5.5 9h2m-2 4h2m9-4h2m-2 4h2',
    plus: 'M12 5v14M5 12h14',
    file: 'M7 3h7l4 4v14H6V3h1zm7 0v5h4M9 12h6m-6 4h6',
    refresh: 'M20 10a8 8 0 1 0-1.7 7M20 4v6h-6',
    arrow: 'M4 12h15m-5-5 5 5-5 5',
    corner: 'M8 5v12h12m-5-5 5 5-5 5',
    check: 'm5 12 4 4L19 6',
    compare: 'M3 5h18v14H3zM12 5v14',
    stack: 'M3 5h18v14H3zm0 7h18',
    comment: 'M4 5h16v11H9l-5 4V5zm4 4h8m-8 3h5',
    book: 'M3 5h5c2 0 4 1 4 3 0-2 2-3 4-3h5v13h-5c-2 0-4 1-4 2 0-1-2-2-4-2H3V5zm9 3v12',
    clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zm0 4v5l3 2',
    down: 'm6 9 6 6 6-6',
    close: 'm6 6 12 12M18 6 6 18',
    download: 'M12 3v12m-4-4 4 4 4-4M5 16v4h14v-4',
    moon: 'M20 15.3A8.5 8.5 0 0 1 8.7 4a8.5 8.5 0 1 0 11.3 11.3z',
    sun: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zm0-5v2m0 14v2M3 12h2m14 0h2M5.5 5.5 7 7m10 10 1.5 1.5m0-13L17 7M7 17l-1.5 1.5',
    more: 'M5 12h.01M12 12h.01M19 12h.01',
    edit: 'm4 20 5-1 11-11-4-4L5 15l-1 5zm10-14 4 4'
}
</script>

<template>
    <svg :width="size" :height="size" viewBox="0 0 24 24" fill="none" stroke="currentColor" :stroke-width="name === 'more' ? 3 : 1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">
        <path :d="paths[name]" />
    </svg>
</template>
