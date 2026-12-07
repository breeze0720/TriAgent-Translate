import { isActiveStatus, isSettledStatus, normalizeStage, STAGES } from './format.js'
import { isWaiting } from './workbench.js'

const COMPLETED = {
    terminology_done: 'terminology', translated: 'translate', reviewed: 'review',
    polished: 'polish', human_resolved: 'human_review', final: 'finalize'
}

export const MODEL_STEPS = new Set(['terminology', 'translate', 'review', 'polish'])

export function executionRecords(detail = {}) {
    const history = detail.history || []
    const events = detail.events || []
    if (!history.length) return events
    // Node history holds the notes and models; keep operational events that have no counterpart there.
    const operations = events.filter(event => ['recovery', 'failed'].includes(event.stage)
        || (event.stage === 'human_review' && isWaiting(event.status)))
    const versions = new Set(history.map(record => record.version).filter(Number.isFinite))
    const combined = [...history]
    for (const event of operations) {
        if (versions.has(event.version) && event.stage === 'failed') continue
        const at = Date.parse(String(event.created_at || '').replace(' ', 'T'))
        const index = combined.findIndex(record => {
            if (Number.isFinite(record.version) && Number.isFinite(event.version)) return record.version > event.version
            return Date.parse(String(record.at || record.created_at || '').replace(' ', 'T')) > at
        })
        if (index === -1) combined.push(event)
        else combined.splice(index, 0, event)
    }
    return combined
}

export function executionSteps(detail = {}, snapshot = null) {
    const status = snapshot?.status || detail.status
    const current = snapshot?.stage || detail.stage
    const settled = isSettledStatus(status) && !isWaiting(status)
    const stages = new Map()
    for (const event of detail.events || []) {
        const key = COMPLETED[event.stage]
        if (key) stages.set(key, key === 'finalize' && ['failed', 'error'].includes(event.status) ? 'failed' : 'complete')
    }
    let polishBypassed = false
    for (const record of detail.history || []) {
        if (record.stage === 'supervisor' && record.from_stage === 'reviewed') {
            polishBypassed = ['human_review', 'finalize'].includes(record.next_stage)
        }
        const key = normalizeStage(record.stage)
        stages.set(key, record.outcome || 'complete')
    }
    if (COMPLETED[current] && (!stages.has(COMPLETED[current]) || current === 'final')) {
        const key = COMPLETED[current]
        stages.set(key, key === 'finalize' && ['failed', 'error'].includes(status) ? 'failed' : 'complete')
    }
    return STAGES.map(step => {
        const key = step.key
        let state = stages.get(key) || 'idle'
        if (key === 'human_review' && isWaiting(status)) state = 'waiting'
        else if (current === key && isSettledStatus(status) && ['failed', 'error'].includes(status)) state = 'failed'
        else if (key === 'human_review' && detail.enable_human_review === false) state = 'disabled'
        else if (current === key && isActiveStatus(status) && !['queued', 'pending'].includes(status)) state = 'active'
        else if (key === 'polish' && state === 'idle' && polishBypassed && (isWaiting(status) || current === 'final')) state = 'skipped'
        else if (settled && state === 'idle' && current === 'final') state = 'unknown'
        return { ...step, state }
    })
}
