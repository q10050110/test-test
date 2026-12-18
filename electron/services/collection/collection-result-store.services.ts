import type { CollectionResult, CollectionResultSummary } from './type.js'

/** 仅保存本次软件运行的结果，不写磁盘；退出或切换账号即清空。 */
export class CollectionResultStore {
  private results = new Map<string, { summary: CollectionResultSummary; goods: any[] }>()
  constructor(private readonly limit = 200) {}
  async save(
    taskId: string,
    result: CollectionResult,
    signal?: AbortSignal,
  ): Promise<CollectionResultSummary> {
    signal?.throwIfAborted()
    const { upGoodsList, ...summary } = result
    this.results.delete(taskId)
    this.results.set(taskId, { summary, goods: upGoodsList })
    while (this.results.size > this.limit) this.results.delete(this.results.keys().next().value!)
    return summary
  }
  async summary(taskId: string): Promise<CollectionResultSummary | undefined> {
    return this.results.get(taskId)?.summary
  }
  async goods(taskId: string): Promise<any[]> {
    const result = this.results.get(taskId)
    if (!result) throw new Error('本次运行没有该任务的上架商品缓存，请重新执行采集')
    return result.goods
  }
  async remove(taskId: string) {
    this.results.delete(taskId)
  }
  clear() {
    this.results.clear()
  }
}
