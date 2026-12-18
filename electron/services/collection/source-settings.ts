type SourceSettings = { sourceService?: unknown; sourceServices?: unknown }
const labels: Record<string, string> = {
  一件代发: 'dropshipping',
  '1件代发': 'dropshipping',
  包邮: 'freeShipping',
  退货包运费: 'freeReturn',
}

/** 新字段优先，空数组/null/空字符串显式清空；兼容历史复数字段和字符串回包。 */
export function taskSourceServices(task: SourceSettings): string[] {
  let value = task.sourceService !== undefined ? task.sourceService : task.sourceServices
  if (typeof value === 'string') {
    const text = value.trim()
    if (!text) return []
    try {
      value = JSON.parse(text)
    } catch {
      value = text
    }
  }
  const values = Array.isArray(value)
    ? value
    : typeof value === 'string'
      ? value.split(/[,，;；|]/)
      : []
  return [
    ...new Set(
      values
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean)
        .filter(item => !['freeShippingDropshipping', '1件代发包邮', '一件代发包邮'].includes(item))
        .map((item) => (Object.prototype.hasOwnProperty.call(labels, item) ? labels[item]! : item)),
    ),
  ]
}

export function sourceServicePayload<T extends SourceSettings>(task: T) {
  const { sourceServices, ...fields } = task
  return { ...fields, sourceService: taskSourceServices(task) }
}
