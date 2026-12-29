import {
  create_step_draft,
  get_step_drafts_error,
  to_complete_steps,
  to_step_draft,
} from '../../src/web/views/BulkTransform/BulkStepEditor'

test('new step drafts validate and round-trip through persisted steps', () => {
  const release = create_step_draft(1, 'set_release_date')
  expect(release).toEqual({
    id: 1,
    kind: 'set_release_date',
    source: 'literal',
    value: '',
  })
  expect(get_step_drafts_error([release])).toBeNull()
  const complete = to_complete_steps([release])
  expect(complete).toEqual([{
    id: 1,
    kind: 'set_release_date',
    source: 'literal',
    value: null,
  }])
  expect(to_step_draft(complete[0]!)).toEqual(release)

  expect(get_step_drafts_error([
    create_step_draft(1, 'set_kind'),
  ])).toMatch(/kind/)
  expect(get_step_drafts_error([
    create_step_draft(1, 'set_attributes'),
  ])).toMatch(/attributes/)
  expect(get_step_drafts_error([{
    id: 1,
    kind: 'set_attributes',
    source: 'expression',
    value: 'foo(',
  }])).toMatch(/语法错误/)
  expect(get_step_drafts_error([{
    id: 1,
    kind: 'set_kind',
    value: 'author',
  }])).toBeNull()
})
