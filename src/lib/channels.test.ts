import assert from 'node:assert/strict'
import { it } from 'node:test'
import { overRefusal, ruleNumber, type ChannelIssue } from './channels'

it('число правила: пусто — нет правила, границы входят', () => {
  assert.equal(ruleNumber('', 10), null)
  assert.equal(ruleNumber('1', 10), 1)
  assert.equal(ruleNumber('10', 10), 10)
  for (const bad of ['0', '11', '1.5', ' ', '1e1']) {
    assert.equal(ruleNumber(bad, 10), false, bad)
  }
})

it('длинный список нарушений обрывается счётом, повторы не дублируются', () => {
  const issue = (count: number): ChannelIssue => ({
    channel: 'Эфир',
    limit: { count, max: 1 },
    gap: null,
    block: null,
  })
  const text = overRefusal([2, 2, 3, 4, 5, 6].map(issue))
  assert.equal(text.match(/2-я публикация/g)?.length, 1)
  assert.match(text, /4-я публикация за день при лимите 1 и ещё 2$/)
})
