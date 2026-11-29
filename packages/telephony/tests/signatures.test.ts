import assert from 'node:assert/strict'
import { createHash, createHmac, generateKeyPairSync, sign } from 'node:crypto'
import { describe, it } from 'node:test'
import {
  validatePlivoSignature,
  validateTelnyxSignature,
  validateTwilioSignature,
  validateVonageSignature,
} from '../src'

describe('validateTwilioSignature', () => {
  // The example of the Twilio SDK
  const authToken = '12345'
  const url = 'https://mycompany.com/myapp.php?foo=1&bar=2'
  const params = {
    CallSid: 'CA1234567890ABCDE',
    Caller: '+14158675309',
    Digits: '1234',
    From: '+14158675309',
    To: '+18005551212',
  }
  const signature = 'RSOYDt4T1cUTdK1PDd93/VVr8B8='

  it('accepts a request Twilio signed', () => {
    assert.equal(
      validateTwilioSignature({ authToken, signature, url, params }),
      true
    )
    assert.equal(
      validateTwilioSignature({
        authToken,
        signature,
        url,
        params: new URLSearchParams(params),
      }),
      true
    )
  })

  it('accepts the address with its default port', () => {
    assert.equal(
      validateTwilioSignature({
        authToken,
        signature,
        url: 'https://mycompany.com:443/myapp.php?foo=1&bar=2',
        params,
      }),
      true
    )
  })

  it('refuses a changed field, token or missing header', () => {
    assert.equal(
      validateTwilioSignature({
        authToken,
        signature,
        url,
        params: { ...params, Digits: '0000' },
      }),
      false
    )
    assert.equal(
      validateTwilioSignature({ authToken: 'x', signature, url, params }),
      false
    )
    assert.equal(
      validateTwilioSignature({ authToken, signature: null, url, params }),
      false
    )
  })

  it('accepts the opening of a stream signed with a trailing slash', () => {
    const signed = createHmac('sha1', authToken)
      .update('wss://example.com/twilio/stream/')
      .digest('base64')
    assert.equal(
      validateTwilioSignature({
        authToken,
        signature: signed,
        url: 'wss://example.com/twilio/stream',
      }),
      true
    )
  })
})

describe('validateTelnyxSignature', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519')
  const rawKey = publicKey
    .export({ format: 'der', type: 'spki' })
    .subarray(-32)
    .toString('base64')
  const body = '{"data":{"event_type":"call.initiated"}}'
  const now = String(Math.floor(Date.now() / 1000))
  const signed = (timestamp: string, payload = body) =>
    sign(null, Buffer.from(`${timestamp}|${payload}`), privateKey).toString(
      'base64'
    )

  it('accepts a recent webhook Telnyx signed', () => {
    assert.equal(
      validateTelnyxSignature({
        publicKey: rawKey,
        signature: signed(now),
        timestamp: now,
        body,
      }),
      true
    )
  })

  it('refuses a changed body, an old timestamp or no header', () => {
    assert.equal(
      validateTelnyxSignature({
        publicKey: rawKey,
        signature: signed(now),
        timestamp: now,
        body: body + ' ',
      }),
      false
    )
    const old = String(Math.floor(Date.now() / 1000) - 600)
    assert.equal(
      validateTelnyxSignature({
        publicKey: rawKey,
        signature: signed(old),
        timestamp: old,
        body,
      }),
      false
    )
    assert.equal(
      validateTelnyxSignature({
        publicKey: rawKey,
        signature: undefined,
        timestamp: now,
        body,
      }),
      false
    )
  })

  it('fails loudly on a key that is not one', () => {
    assert.throws(() =>
      validateTelnyxSignature({
        publicKey: 'abcd',
        signature: signed(now),
        timestamp: now,
        body,
      })
    )
  })
})

describe('validateVonageSignature', () => {
  const secret = 'signature-secret'
  const body = '{"status":"answered"}'
  const jwt = (claims: object, key = secret, alg = 'HS256') => {
    const encode = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString('base64url')
    const unsigned = `${encode({ alg, typ: 'JWT' })}.${encode(claims)}`
    const signature = createHmac('sha256', key)
      .update(unsigned)
      .digest('base64url')
    return `Bearer ${unsigned}.${signature}`
  }
  const iat = Math.floor(Date.now() / 1000)
  const payload_hash = createHash('sha256').update(body).digest('hex')

  it('accepts a webhook Vonage signed', () => {
    assert.equal(
      validateVonageSignature({
        signatureSecret: secret,
        authorization: jwt({ iat, payload_hash, iss: 'Vonage' }),
        body,
      }),
      true
    )
    // An answer webhook, a GET without body
    assert.equal(
      validateVonageSignature({
        signatureSecret: secret,
        authorization: jwt({ iat }),
      }),
      true
    )
  })

  it('refuses another secret, another body, an old token or another algorithm', () => {
    const cases = [
      { authorization: jwt({ iat, payload_hash }, 'other'), body },
      { authorization: jwt({ iat, payload_hash }), body: '{}' },
      { authorization: jwt({ iat: iat - 3600, payload_hash }), body },
      { authorization: jwt({ iat, payload_hash }, secret, 'none'), body },
      { authorization: 'Bearer nope', body },
      { authorization: undefined, body },
    ]
    for (const options of cases) {
      assert.equal(
        validateVonageSignature({ signatureSecret: secret, ...options }),
        false
      )
    }
  })
})

describe('validatePlivoSignature', () => {
  const authToken = 'plivo-token'
  const nonce = '12345678901234567890'
  const sign = (data: string) =>
    createHmac('sha256', authToken).update(`${data}.${nonce}`).digest('base64')

  it('accepts a POST Plivo signed, fields sorted after the address', () => {
    const url = 'https://example.com/plivo/answer'
    const params = { To: '15550000002', From: '15550000001', CallUUID: 'abc' }
    const signature = sign(`${url}?CallUUIDabcFrom15550000001To15550000002`)
    assert.equal(
      validatePlivoSignature({
        authToken,
        signature,
        nonce,
        url,
        method: 'POST',
        params,
      }),
      true
    )
    assert.equal(
      validatePlivoSignature({
        authToken,
        signature,
        nonce,
        url,
        method: 'POST',
        params: { ...params, To: '1' },
      }),
      false
    )
  })

  it('signs the query string of a POST before its fields', () => {
    const url = 'https://example.com/plivo/answer?b=2&a=1'
    const signature = sign(
      'https://example.com/plivo/answer?a=1&b=2.CallUUIDabc'
    )
    assert.equal(
      validatePlivoSignature({
        authToken,
        signature,
        nonce,
        url,
        method: 'POST',
        params: { CallUUID: 'abc' },
      }),
      true
    )
  })

  it('accepts a GET, and any of several signatures', () => {
    const url = 'https://example.com/plivo/transfer?to=1555'
    const signature = `${sign('x')},${sign(url)}`
    assert.equal(
      validatePlivoSignature({
        authToken,
        signature,
        nonce,
        url,
        method: 'GET',
      }),
      true
    )
    assert.equal(
      validatePlivoSignature({
        authToken,
        signature: sign(url),
        nonce: 'other',
        url,
        method: 'GET',
      }),
      false
    )
  })
})
