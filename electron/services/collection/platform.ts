export type CollectionPlatform = 'OZON' | 'WB'

/** 旧任务没有 platform，保持归属 OZON。 */
export const taskPlatform = (task: { platform?: string }): CollectionPlatform =>
  task.platform === 'WB' ? 'WB' : 'OZON'

export function isWbListUrl(value: string): boolean {
  try {
    const url = new URL(value.trim())
    return url.protocol === 'https:' && url.hostname === 'www.wildberries.ru' && !url.username && !url.password
  } catch {
    return false
  }
}
