import test from 'node:test'
import assert from 'node:assert/strict'
import { buildDocument, primaryAction, reviewIssues, reviewPayload, reviewRoundIsSame, snapshotIsAfter } from '../src/utils/workbench.js'

const segments = [
    { index: 0, id: 'opening', text: '第一段' },
    { index: 1, id: 'ending', text: '第二段' }
]
const translations = [{ index: 0, text: 'First.' }, { index: 1, text: 'Second.' }]

test('bilingual rows follow explicit paragraph indices, even when target rows arrive out of order', () => {
    const model = buildDocument({ segments, translations: translations.toReversed(), translation: 'First.\n\nSecond.' })
    assert.equal(model.mode, 'aligned')
    assert.deepEqual(model.rows.map(({ source, target }) => [source, target]), [['第一段', 'First.'], ['第二段', 'Second.']])
})

test('polished or human-edited canonical text wins over earlier aligned translations', () => {
    const model = buildDocument({ segments, translations, source_text: '完整原文', translation: 'New one.\n\nNew two.', polished: 'Older polish.' })
    assert.equal(model.mode, 'document')
    assert.equal(model.rows[0].source, '完整原文')
    assert.equal(model.rows[0].target, 'New one.\n\nNew two.')
    assert.equal(model.rows[0].segmentId, undefined)
})

test('positional arrays can align, but missing or conflicting indices cannot be treated as positional', () => {
    assert.equal(buildDocument({ segments: ['一', '二'], translations: ['One', 'Two'] }).mode, 'aligned')
    assert.equal(buildDocument({ segments, translations: [{ index: 1, text: 'One' }, { index: 1, text: 'Two' }] }).mode, 'document')
    assert.equal(buildDocument({ source_text: '段一\n\n段二', translation: 'One\n\nTwo' }).mode, 'document')
    assert.equal(buildDocument({ segments, translations }, { showTarget: false }).rows[0].target, '')
})

test('plain issues remain unlinked; only unique explicit IDs on displayed segments produce links', () => {
    const { rows } = buildDocument({ segments, translations })
    const issues = reviewIssues([
        '第 1 段「第一段」不准确',
        { message: '检查语序', segment_id: 'opening' },
        { description: '无法定位', segment_id: 0 },
        { issue: '正文意见', segmentId: 'missing', suggestion: '换个说法' }
    ], rows)
    assert.deepEqual(issues.map(({ rowIndex }) => rowIndex), [null, 0, null, null])
    assert.equal(issues[3].suggestion, '换个说法')
    const duplicates = [rows[0], { ...rows[1], segmentId: rows[0].segmentId }]
    assert.equal(reviewIssues([{ message: '歧义', segment_id: 'opening' }], duplicates)[0].rowIndex, null)
})

test('primary action follows task state and does not treat active processing as reviewable', () => {
    assert.equal(primaryAction('waiting_human').kind, 'review')
    assert.equal(primaryAction('awaiting_human', { dirty: true }).label, '提交修改')
    assert.equal(primaryAction('waiting_human', { pending: true }), null)
    assert.equal(primaryAction('running'), null)
    assert.equal(primaryAction('failed', { canRetry: true }).kind, 'retry')
    assert.equal(primaryAction('failed'), null)
    assert.equal(primaryAction('completed').kind, 'export')
})

test('review payload sends edits only for approvals and never silently drops an emptied edit', () => {
    assert.deepEqual(reviewPayload({ approved: true, dirty: false, translations: ['A'] }), { approved: true })
    assert.deepEqual(reviewPayload({ approved: true, dirty: true, translations: ['A', 'B'], comment: ' 检查完毕 ' }), {
        approved: true, edited_translation: 'A\n\nB', comment: '检查完毕'
    })
    assert.deepEqual(reviewPayload({ approved: false, dirty: true, translations: ['A'], comment: '重译' }), { approved: false, comment: '重译' })
    assert.equal(reviewPayload({ approved: true, dirty: true, translations: [' ', ''] }), null)
})

test('a previously submitted waiting snapshot cannot reopen the same review', () => {
    const previous = { status: 'waiting_human', version: 12, retry_count: 1 }
    assert.equal(snapshotIsAfter({ status: 'waiting_human', version: 12 }, previous), false)
    assert.equal(snapshotIsAfter({ status: 'awaiting_human', version: 11 }, previous), false)
    assert.equal(snapshotIsAfter({ status: 'waiting_human', version: 19, retry_count: 2 }, previous), true)
    assert.equal(snapshotIsAfter({ status: 'waiting_human', retry_count: 2 }, previous), true)
    assert.equal(snapshotIsAfter({ status: 'waiting_human', version: 13, retry_count: 1 }, previous), false)
    assert.equal(snapshotIsAfter({ status: 'running', version: 12 }, previous), true)
    assert.equal(snapshotIsAfter({ status: 'running', version: 11 }, previous), false)
    assert.equal(snapshotIsAfter({ status: 'failed', version: 17 }, previous), true)
})

test('an unrelated checkpoint write does not drop edits, but a new review round starts from its own translation', () => {
    const before = { status: 'waiting_human', version: 14, retry_count: 2, translation: 'Original draft.' }
    assert.equal(reviewRoundIsSame(before, { ...before, version: 15, glossary: [{ term: 'word' }] }), true)
    assert.equal(reviewRoundIsSame(before, { ...before, version: 24, retry_count: 3 }), false)
    assert.equal(reviewRoundIsSame(before, { ...before, translation: 'Different text.' }), false)
    assert.equal(reviewRoundIsSame(before, { ...before, status: 'running' }), false)
})

test('revision identity supersedes checkpoint version and retry count when both sides provide it', () => {
    const accepted = { status: 'waiting_human', version: 40, retry_count: 2, translation_revision: 35, translation: 'same text' }
    assert.equal(snapshotIsAfter({ ...accepted, version: 42, retry_count: 3 }, accepted), false)
    assert.equal(snapshotIsAfter({ ...accepted, version: 43, translation_revision: 41 }, accepted), true)
    assert.equal(reviewRoundIsSame(accepted, { ...accepted, version: 43, translation_revision: 41 }), false)
})
