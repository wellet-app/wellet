// Pure decision logic for care-circle-invite action "create".
// Kept free of Deno/Supabase runtime dependencies so it can be unit-tested directly.

export type ExpectedPhoneExpectation =
  | { mode: 'omitted' }
  | { mode: 'no_sms' }
  | { mode: 'e164'; phone: string }
  | { mode: 'invalid' }

export type GuardErrorCode = 'already_joined' | 'contact_changed'

export type GuardDecision =
  | { ok: true; storedE164: string | null }
  | { ok: false; status: 409; code: GuardErrorCode; error: string }

export interface MemberGuardSnapshot {
  invite_status?: string | null
  phone?: string | null
}

// Lightweight E.164 check matching twilio-send-sms.normalizeE164.
// Returns trimmed E.164 or null. Only accepts already-formatted numbers
// to avoid Twilio billing surprises from accidental country routing.
export function normalizeE164(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const trimmed = input.trim()
  if (!/^\+[1-9]\d{6,14}$/.test(trimmed)) return null
  return trimmed
}

// Distinguishes:
// - field omitted (older clients: behave as v25 for phone)
// - explicit null (caller confirmed no SMS; refuse if stored phone is now textable)
// - E.164 string (caller confirmed SMS to this number; refuse if stored normalized number differs)
// - any other value (malformed -> refuse with contact_changed)
export function parseExpectedPhone(body: Record<string, unknown>): ExpectedPhoneExpectation {
  if (!Object.prototype.hasOwnProperty.call(body, 'expected_phone') || body.expected_phone === undefined) {
    return { mode: 'omitted' }
  }
  if (body.expected_phone === null) {
    return { mode: 'no_sms' }
  }
  if (typeof body.expected_phone === 'string') {
    const normalized = normalizeE164(body.expected_phone)
    if (!normalized) return { mode: 'invalid' }
    return { mode: 'e164', phone: normalized }
  }
  return { mode: 'invalid' }
}

export function evaluateCreateGuard(
  member: MemberGuardSnapshot,
  expectation: ExpectedPhoneExpectation,
): GuardDecision {
  if (typeof member.invite_status === 'string' && member.invite_status.trim().toLowerCase() === 'accepted') {
    return {
      ok: false,
      status: 409,
      code: 'already_joined',
      error: 'This person already joined the care circle.',
    }
  }

  const storedE164 = normalizeE164(member.phone)

  switch (expectation.mode) {
    case 'omitted':
      return { ok: true, storedE164 }
    case 'no_sms':
      if (storedE164 !== null) {
        return {
          ok: false,
          status: 409,
          code: 'contact_changed',
          error: 'Contact details changed. Check them and send the invite again.',
        }
      }
      return { ok: true, storedE164: null }
    case 'e164':
      if (storedE164 !== expectation.phone) {
        return {
          ok: false,
          status: 409,
          code: 'contact_changed',
          error: 'Contact details changed. Check them and send the invite again.',
        }
      }
      return { ok: true, storedE164 }
    case 'invalid':
      return {
        ok: false,
        status: 409,
        code: 'contact_changed',
        error: 'Contact details changed. Check them and send the invite again.',
      }
  }
}

export interface CommittedMemberContacts {
  email: string | null
  phone: string | null
}

/**
 * Returns the contact fields from the row returned by the conditional UPDATE
 * (`select('id, email, phone')`) so response payloads never echo stale values
 * from the earlier pre-update read.
 */
export function selectCommittedContacts(
  updatedRow: { email?: string | null; phone?: string | null },
): CommittedMemberContacts {
  return {
    email: updatedRow.email ?? null,
    phone: updatedRow.phone ?? null,
  }
}
