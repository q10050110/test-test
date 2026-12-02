import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  wbUserAgent,
  configureWbBrowser,
} from '../../electron/services/wb/browser-profile.services.js'

const engine = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
test('WB removes application and Electron product identifiers while retaining the real Chromium and OS versions', () => {
  const original = `${engine} electron_template/1.0.30 Chrome/142.0.7444.61 Electron/39.2.7 Safari/537.36`
  const normalized = wbUserAgent(original, 'electron_template')
  assert.equal(normalized, `${engine} Chrome/142.0.7444.61 Safari/537.36`)
  assert.equal(wbUserAgent(normalized, 'electron_template'), normalized)
})

test('WB handles packaged application names literally and does not invent a Chromium version', () => {
  assert.equal(
    wbUserAgent(
      `${engine} 上品帮-测试/1.0.30 Chrome/142.0.1.2 Electron/39.2.7 Safari/537.36`,
      '上品帮-测试',
    ),
    `${engine} Chrome/142.0.1.2 Safari/537.36`,
  )
  assert.equal(wbUserAgent('custom-browser/1', 'electron_template'), 'custom-browser/1')
  assert.equal(
    wbUserAgent(`${engine} shop.bang+/1 Chrome/142.0 Electron/39.2.7 Safari/537.36`, 'shop.bang+'),
    `${engine} Chrome/142.0 Safari/537.36`,
  )
})

test('WB applies the same user agent to the existing page and its Session before navigation without changing cookies', () => {
  const calls: string[] = []
  const contents: any = {
    getUserAgent: () =>
      `${engine} electron_template/1.0.30 Chrome/142.0 Electron/39.2.7 Safari/537.36`,
    setUserAgent: (value: string) => calls.push('page:' + value),
    session: {
      setUserAgent: (value: string) => calls.push('session:' + value),
      cookies: { remove: () => assert.fail('must not clear cookies') },
    },
  }
  const normalized = configureWbBrowser(contents, 'electron_template')
  assert.deepEqual(calls, ['session:' + normalized, 'page:' + normalized])
})
