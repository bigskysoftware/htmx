import assert from 'node:assert/strict'
import test from 'node:test'

import {
  buildHxOnPattern,
  camelCaseToColonEventName,
  eventNamesFromHxOnAttribute,
  simulateBuggyHxOnHtmxShorthandSplit
} from '../scripts/generate-web-types.mjs'

test('hx-on:: pattern binds the full suffix for colon-containing HTMX events', () => {
  const pattern = buildHxOnPattern()
  const htmxShorthand = pattern.or[1]
  assert.deepEqual(htmxShorthand.template, ['hx-on::', '#item:HTMX event'])
})

test('colon-style htmx event aliases are generated from camelCase documentation names', () => {
  assert.equal(camelCaseToColonEventName('beforeRequest'), 'before:request')
  assert.equal(camelCaseToColonEventName('afterOnLoad'), 'after:on:load')
})

test('hx-on::before:request resolves when the suffix is one HTMX event name', () => {
  const known = new Set(['before:request', 'beforeRequest', 'click'])
  const attr = 'hx-on::before:request'

  assert.equal(simulateBuggyHxOnHtmxShorthandSplit(attr), 'request')
  assert.deepEqual(eventNamesFromHxOnAttribute(attr, buildHxOnPattern()), ['before:request'])
  assert.ok(known.has(eventNamesFromHxOnAttribute(attr, buildHxOnPattern())[0]))
})

test('simple hx-on:: handlers still resolve', () => {
  const known = new Set(['load', 'config:request'])
  const event = eventNamesFromHxOnAttribute('hx-on::load', buildHxOnPattern())[0]
  assert.ok(known.has(event))
})