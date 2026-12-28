// Unit tests for care-circle-invite create guard logic.
// Run with Deno: deno test supabase/functions/care-circle-invite/guard.test.ts

import {
  evaluateCreateGuard,
  normalizeE164,
  parseExpectedPhone,
  selectCommittedContacts,
} from './guard.ts'

function assertEqual<T>(actual: T, expected: T, message?: string) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  if (a !== e) {
    throw new Error(`${message ?? 'Assertion failed'}: expected ${e}, got ${a}`)
  }
}

Deno.test('normalizeE164 accepts valid E.164 and rejects non-E.164', () => {
  assertEqual(normalizeE164('+19195550177'), '+19195550177')
  assertEqual(normalizeE164('  +4412345  '), '+4412345')
  assertEqual(normalizeE164('+123456789012345'), '+123456789012345')
  assertEqual(normalizeE164(null), null)
  assertEqual(normalizeE164(''), null)
  assertEqual(normalizeE164('(919) 555-0177'), null)
  assertEqual(normalizeE164('+0195550177'), null)
  assertEqual(normalizeE164('+123456'), null)
  assertEqual(normalizeE164('+1234567890123456'), null)
})

Deno.test('parseExpectedPhone distinguishes omitted, explicit null, E.164, and invalid', () => {
  assertEqual(parseExpectedPhone({ action: 'create', member_id: 'm1' }), { mode: 'omitted' })
  assertEqual(parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: undefined }), { mode: 'omitted' })
  assertEqual(parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: null }), { mode: 'no_sms' })
  assertEqual(
    parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: ' +19195550177 ' }),
    { mode: 'e164', phone: '+19195550177' },
  )
  assertEqual(parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: '(919) 555-0177' }), { mode: 'invalid' })
  assertEqual(parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: 19195550177 }), { mode: 'invalid' })
})

Deno.test('evaluateCreateGuard blocks already accepted member even when expected_phone is omitted', () => {
  const omitted = parseExpectedPhone({ action: 'create', member_id: 'm1' })
  const res = evaluateCreateGuard({ invite_status: 'accepted', phone: '+19195550177' }, omitted)
  assertEqual(res.ok, false)
  if (!res.ok) {
    assertEqual(res.status, 409)
    assertEqual(res.code, 'already_joined')
  }
})

Deno.test('evaluateCreateGuard allows older clients when expected_phone is omitted and not accepted', () => {
  const omitted = parseExpectedPhone({ action: 'create', member_id: 'm1' })
  assertEqual(
    evaluateCreateGuard({ invite_status: 'pending', phone: '+19195550177' }, omitted),
    { ok: true, storedE164: '+19195550177' },
  )
  assertEqual(
    evaluateCreateGuard({ invite_status: null, phone: null }, omitted),
    { ok: true, storedE164: null },
  )
})

Deno.test('evaluateCreateGuard enforces explicit expected_phone: null (no-SMS confirmation)', () => {
  const noSms = parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: null })

  // Stored phone absent or non-textable -> ok
  assertEqual(
    evaluateCreateGuard({ invite_status: 'pending', phone: null }, noSms),
    { ok: true, storedE164: null },
  )
  assertEqual(
    evaluateCreateGuard({ invite_status: 'pending', phone: '(919) 555-0177' }, noSms),
    { ok: true, storedE164: null },
  )

  // Stored phone is now textable E.164 -> 409 contact_changed
  const conflict = evaluateCreateGuard({ invite_status: 'pending', phone: '+19195550177' }, noSms)
  assertEqual(conflict.ok, false)
  if (!conflict.ok) {
    assertEqual(conflict.status, 409)
    assertEqual(conflict.code, 'contact_changed')
  }
})

Deno.test('evaluateCreateGuard enforces explicit E.164 expected_phone', () => {
  const expected = parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: '+19195550177' })

  // Exact normalized match -> ok
  assertEqual(
    evaluateCreateGuard({ invite_status: 'pending', phone: ' +19195550177 ' }, expected),
    { ok: true, storedE164: '+19195550177' },
  )

  // Different E.164 -> 409 contact_changed
  const diff = evaluateCreateGuard({ invite_status: 'pending', phone: '+19195550199' }, expected)
  assertEqual(diff.ok, false)
  if (!diff.ok) {
    assertEqual(diff.status, 409)
    assertEqual(diff.code, 'contact_changed')
  }

  // Phone removed or non-E.164 -> 409 contact_changed
  const cleared = evaluateCreateGuard({ invite_status: 'pending', phone: null }, expected)
  assertEqual(cleared.ok, false)
  if (!cleared.ok) {
    assertEqual(cleared.status, 409)
    assertEqual(cleared.code, 'contact_changed')
  }
})

Deno.test('evaluateCreateGuard rejects malformed expected_phone with 409 contact_changed', () => {
  const invalid = parseExpectedPhone({ action: 'create', member_id: 'm1', expected_phone: '919-555-0177' })
  const res = evaluateCreateGuard({ invite_status: 'pending', phone: '919-555-0177' }, invalid)
  assertEqual(res.ok, false)
  if (!res.ok) {
    assertEqual(res.status, 409)
    assertEqual(res.code, 'contact_changed')
  }
})

Deno.test('selectCommittedContacts returns post-UPDATE email and phone instead of stale pre-read', () => {
  const committed = selectCommittedContacts({
    email: 'updated@example.com',
    phone: '+19195550177',
  })
  assertEqual(committed.email, 'updated@example.com')
  assertEqual(committed.phone, '+19195550177')

  const cleared = selectCommittedContacts({
    email: null,
    phone: undefined,
  })
  assertEqual(cleared.email, null)
  assertEqual(cleared.phone, null)
})
