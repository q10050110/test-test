/** 基础数据请求失败只影响本批商品；与响应处理中的程序错误分开。 */
export class BaseDataRequestError extends Error {
  constructor(cause: unknown) {
    const reason = cause instanceof Error ? cause.message : String(cause)
    super(`获取基础数据失败：${reason}`, { cause })
    this.name = 'BaseDataRequestError'
  }
}
