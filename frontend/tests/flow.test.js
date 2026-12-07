import test from 'node:test'
import assert from 'node:assert/strict'
import { executionSteps, executionRecords } from '../src/utils/flow.js'

const statusFor = (detail, snapshot, key) => executionSteps(detail, snapshot).find(step => step.key === key).state

test('live retranslation takes priority over the previous translation, audit remains chronological', () => {
    const history = [{ stage: 'translate', note: '初译完成' }, { stage: 'review', note: '审校未达标' }, { stage: 'supervisor', next_stage: 'translate', note: '需要重译' }]
    const task = { stage: 'reviewed', status: 'running', history, enable_human_review: true }
    assert.equal(statusFor(task, { stage: 'translate', status: 'running' }, 'translate'), 'active')
    assert.equal(statusFor(task, { stage: 'translated', status: 'running' }, 'translate'), 'complete')
    assert.equal(statusFor(task, null, 'human_review'), 'idle')
    assert.deepEqual(executionRecords(task).map(record => record.note), history.map(record => record.note))
})

test('manual pause, previous branches and unrecorded stages are not guessed from a step index', () => {
    const waiting = { status: 'waiting_human', stage: 'human_review', enable_human_review: true, history: [] }
    assert.equal(statusFor(waiting, null, 'human_review'), 'waiting')
    assert.equal(statusFor(waiting, null, 'translate'), 'idle')
    assert.equal(statusFor({ ...waiting, status: 'failed', stage: 'failed' }, null, 'finalize'), 'idle')
    const done = { status: 'done', stage: 'final', enable_human_review: false, history: [{ stage: 'review' }, { stage: 'supervisor', from_stage: 'reviewed', next_stage: 'finalize' }] }
    assert.equal(statusFor(done, null, 'polish'), 'skipped')
    assert.equal(statusFor(done, null, 'human_review'), 'disabled')
    assert.equal(statusFor(done, null, 'translate'), 'unknown')
    assert.equal(statusFor(done, null, 'finalize'), 'complete')
    assert.equal(statusFor({ ...done, history: [] }, null, 'polish'), 'unknown')
})

test('legacy and partial data show only recorded completions, without mistaking routes for model execution', () => {
    const detail = { history: [{ stage: 'supervisor', note: '进入翻译' }], events: [{ stage: 'translate', status: 'running' }, { stage: 'terminology_done', status: 'running' }, { stage: 'recovery', message: '从检查点恢复' }] }
    assert.equal(statusFor(detail, null, 'terminology'), 'complete')
    assert.equal(statusFor(detail, null, 'translate'), 'idle')
    assert.equal(executionRecords(detail).at(-1).stage, 'recovery')
    assert.equal(statusFor({ history: [{ stage: 'review', outcome: 'degraded' }] }, null, 'review'), 'degraded')
})
