export type CollectionPlatform = 'OZON' | 'WB'

/** 旧任务没有 platform，保持归属 OZON。 */
export const taskPlatform = (task: { platform?: string }): CollectionPlatform =>
  task.platform === 'WB' ? 'WB' : 'OZON'

export function isWbListUrl(value: string): boolean {
  return value.startsWith('https://www.wildberries.ru/')
}
