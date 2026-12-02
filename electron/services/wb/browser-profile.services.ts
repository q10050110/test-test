import type { WebContents } from 'electron'

/** 保留内置 Chromium 的真实引擎版本，仅去掉 Electron 和本应用附加的产品标识。 */
export function wbUserAgent(userAgent: string, applicationName: string) {
  if (!/\bChrome\/[\d.]+/.test(userAgent)) return userAgent
  const application = applicationName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return userAgent
    .replace(/(?:^|\s)Electron\/[^\s]+/gi, '')
    .replace(new RegExp(`(?:^|\\s)${application}/[^\\s]+`, 'g'), '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

export function configureWbBrowser(
  contents: Pick<WebContents, 'getUserAgent' | 'setUserAgent' | 'session'>,
  applicationName: string,
) {
  const userAgent = wbUserAgent(contents.getUserAgent(), applicationName)
  // Electron 的 Session 设置不影响已创建的 WebContents，两处都必须在 loadURL 前设置。
  contents.session.setUserAgent(userAgent)
  contents.setUserAgent(userAgent)
  return userAgent
}
