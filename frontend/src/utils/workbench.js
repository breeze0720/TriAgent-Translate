const statusKey = (status) => String(status || '').toLowerCase()
const text = (value) => typeof value === 'string' ? value : ''
const readId = (value) => typeof value === 'string' && value.trim() ? value.trim() : Number.isFinite(value) ? String(value) : undefined
const segmentId = (item) => readId(item?.segment_id ?? item?.segmentId ?? item?.id)
const indexKey = (item) => readId(item?.index)
const sourceText = (item) => typeof item === 'string' ? item : text(item?.text ?? item?.source ?? item?.content)
const targetText = (item) => typeof item === 'string' ? item : text(item?.text ?? item?.target ?? item?.translation ?? item?.content)
const join = (parts) => parts.join('\n\n')
const canonical = (value) => value.replace(/\r\n?/g, '\n').trim()

function alignment(sources, targets) {
    if (!targets.length || sources.length !== targets.length) return null
    for (const field of [segmentId, indexKey]) {
        const left = sources.map(field)
        const right = targets.map(field)
        if (!left.some(Boolean) || !right.some(Boolean)) continue
        const byKey = new Map(right.map((key, index) => [key, targets[index]]))
        if (new Set(left).size !== left.length || byKey.size !== right.length || left.some((key) => !key || !byKey.has(key))) return null
        return left.map((key) => byKey.get(key))
    }
    if ([...sources, ...targets].some((item) => indexKey(item) !== undefined)) return null
    return targets
}

export function buildDocument(task, { showTarget = true } = {}) {
    const sources = Array.isArray(task?.segments) ? task.segments : []
    const targets = Array.isArray(task?.translations) ? task.translations : []
    const original = text(task?.source_text) || join(sources.map(sourceText))
    const whole = showTarget ? (text(task?.translation) || text(task?.polished)) : ''
    const matched = showTarget ? alignment(sources, targets) : null
    const matchedText = matched ? join(matched.map(targetText)) : ''
    // The final/polished document can differ from the per-segment draft. Never split it
    // by paragraph count and imply it still maps to the original segment boundaries.
    if (matched && (!whole || canonical(whole) === canonical(matchedText))) {
        return { mode: 'aligned', rows: sources.map((item, index) => ({
            source: sourceText(item), target: targetText(matched[index]), segmentId: segmentId(item) ?? segmentId(matched[index])
        })) }
    }
    if (!whole && (!showTarget || !targets.length) && sources.length) {
        return { mode: 'source', rows: sources.map((item) => ({ source: sourceText(item), target: '', segmentId: segmentId(item) })) }
    }
    return { mode: 'document', rows: [{ source: original, target: whole || (showTarget ? join(targets.map(targetText)) : '') }] }
}

export function reviewIssues(items, rows) {
    const positions = new Map()
    rows.forEach((row, index) => {
        if (row.segmentId === undefined) return
        positions.set(row.segmentId, positions.has(row.segmentId) ? null : index)
    })
    return (Array.isArray(items) ? items : []).flatMap((item) => {
        const message = typeof item === 'string' ? item : text(item?.text ?? item?.message ?? item?.description ?? item?.issue)
        const suggestion = text(item?.suggestion)
        if (!message.trim() && !suggestion.trim()) return []
        const id = readId(item?.segment_id ?? item?.segmentId)
        return [{ message, suggestion, rowIndex: positions.get(id) ?? null }]
    })
}

export const isWaiting = (status) => ['waiting_human', 'awaiting_human'].includes(statusKey(status))

export function primaryAction(status, { dirty = false, canRetry = false, pending = false } = {}) {
    if (pending) return null
    if (isWaiting(status)) return { kind: 'review', label: dirty ? '提交修改' : '审核译文' }
    if (canRetry && ['failed', 'error'].includes(statusKey(status))) return { kind: 'retry', label: '重试任务' }
    if (['completed', 'done'].includes(statusKey(status))) return { kind: 'export', label: '导出译文' }
    return null
}

export function reviewPayload({ approved, dirty, translations, comment }) {
    const note = text(comment).trim()
    const edited = approved && dirty ? join(translations).trim() : null
    if (edited === '') return null
    return { approved, ...(edited ? { edited_translation: edited } : {}), ...(note ? { comment: note } : {}) }
}

export function reviewRoundIsSame(previous, next) {
    if (!isWaiting(previous?.status) || !isWaiting(next?.status) || previous.retry_count !== next.retry_count) return false
    if (Number.isInteger(previous.translation_revision) && Number.isInteger(next.translation_revision)
        && previous.translation_revision !== next.translation_revision) return false
    const before = buildDocument(previous)
    const after = buildDocument(next)
    return before.mode === after.mode && join(before.rows.map(row => row.target)) === join(after.rows.map(row => row.target))
}

const versionOf = (data) => data?.version != null && data.version !== '' && Number.isFinite(Number(data.version)) ? Number(data.version) : null

// The runner may accept a decision before its old waiting checkpoint is released.
// Allow progress, but do not re-enable review until a genuinely newer pause arrives.
export function snapshotIsAfter(next, previous) {
    if (!previous) return true
    const incoming = versionOf(next)
    const outgoing = versionOf(previous)
    if (incoming !== null && outgoing !== null && incoming < outgoing) return false
    if (!isWaiting(next?.status)) return true
    if (Number.isInteger(next.translation_revision) && Number.isInteger(previous.translation_revision)) {
        return next.translation_revision !== previous.translation_revision
    }
    // A glossary save may bump the checkpoint version without producing a new translation.
    if (next.retry_count != null && previous.retry_count != null) return Number(next.retry_count) > Number(previous.retry_count)
    return incoming !== null && outgoing !== null && incoming > outgoing
}

const languages = [
    [['中文', '汉语', 'zh', 'zh-cn', 'chinese'], '中文', 'zh-CN'],
    [['english', 'en', 'en-us', '英语'], '英语', 'en'],
    [['日本語', 'ja', 'japanese', '日语'], '日语', 'ja'],
    [['한국어', 'ko', 'korean', '韩语'], '韩语', 'ko'],
    [['français', 'fr', 'french', '法语'], '法语', 'fr'],
    [['deutsch', 'de', 'german', '德语'], '德语', 'de'],
    [['español', 'es', 'spanish', '西班牙语'], '西班牙语', 'es'],
    [['русский', 'ru', 'russian', '俄语'], '俄语', 'ru']
]

export function language(value) {
    const entry = languages.find(([names]) => names.includes(text(value).toLowerCase()))
    return { label: entry?.[1] ?? text(value), tag: entry?.[2] }
}
