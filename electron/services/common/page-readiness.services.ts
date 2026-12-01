import type { WebContents } from 'electron'
import { TaskScope } from './task-scope.services.js'

/** 直接在当前主框架执行，不经过 WebContents 等待加载停止的封装。 */
export async function executePageJavaScript<T = any>(wc: WebContents, script: string): Promise<T> {
  if (wc.isDestroyed()) throw new Error('窗口已关闭')
  return await wc.mainFrame.executeJavaScript(script) as T
}

/** DOM 可用即可，不要求图片、广告等资源全部加载结束。 */
export async function waitForPageDOM(wc: WebContents, signal?: AbortSignal, timeoutMs = 120_000) {
  const scope = new TaskScope(signal)
  try {
    await scope.run(innerSignal => new Promise<void>((resolve, reject) => {
      let settled = false
      const cleanup = () => {
        wc.removeListener('dom-ready', ready)
        wc.removeListener('did-fail-load', failed)
        wc.removeListener('destroyed', closed)
        wc.removeListener('render-process-gone', crashed)
        innerSignal.removeEventListener('abort', aborted)
      }
      const finish = (error?: unknown) => {
        if (settled) return
        settled = true
        cleanup()
        if (error) reject(error)
        else resolve()
      }
      const ready = () => finish()
      const failed = (_event: unknown, code: number, description: string, url: string, isMainFrame: boolean) => {
        if (isMainFrame && code !== -3 && code !== -379)
          finish(new Error(`页面加载失败：${description} (${code})，${url}`))
      }
      const closed = () => finish(new Error('窗口已关闭'))
      const crashed = () => finish(new Error('窗口渲染进程退出'))
      const aborted = () => finish(innerSignal.reason)
      innerSignal.throwIfAborted()
      if (wc.isDestroyed()) { closed(); return }
      // 先注册事件再检查，既支持尚未就绪的 DOM，也不会漏掉已经触发的 dom-ready。
      wc.on('dom-ready', ready)
      wc.on('did-fail-load', failed)
      wc.once('destroyed', closed)
      wc.once('render-process-gone', crashed)
      innerSignal.addEventListener('abort', aborted, { once: true })
      void executePageJavaScript<boolean>(wc,
        'location.href !== "about:blank" && document.readyState !== "loading" && Boolean(document.body)',
      ).then(domReady => { if (domReady === true) ready() }).catch(() => {
        // 导航可能使旧框架失效，等待新文档的 dom-ready；关闭和崩溃单独处理。
      })
    }), timeoutMs, '等待页面 DOM 就绪')
  } finally { scope.stop() }
}
