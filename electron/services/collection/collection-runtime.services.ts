import { MainWindowService } from './main-window.services.js'
import { WindowService } from './1688-window.services.js'
import { ExcelService } from './excel.services.js'
import { DataProcessService } from './data-filter.services.js'
import { ParseService } from './parse.services.js'
import request from '../../utils/request.js'
import log from '../../log/business.js'
import { autoSaveData, autoUpGoods } from './interface.services.js'
import { memoryMonitor } from '../common/memory-monitor.services.js'
import type { CollectionDependencies } from './collection.services.js'
import { WbWindowService } from '../wb/main-window.services.js'
import { WbParseService } from '../wb/parse.services.js'
import { taskPlatform } from './platform.js'

/** Electron 依赖留在组装层，生命周期和队列可直接在 Node 中测试。 */
export const collectionDependencies: CollectionDependencies = {
  createServices(onClosed, tableName, onVerification, task) {
    const platform = taskPlatform(task ?? {})
    const main = platform === 'WB' ? new WbWindowService(onClosed, onVerification) : new MainWindowService(onClosed, onVerification)
    const parse = platform === 'WB' ? new WbParseService(main, log, task?.sourceServices) : new ParseService(main, log)
    return {
      main,
      parse,
      source: new WindowService(parse),
      data: new DataProcessService(platform),
      excel: new ExcelService(tableName),
    }
  },
  request: (config) => request(config),
  save: autoSaveData,
  upload: autoUpGoods,
  log,
  metrics: (data) => memoryMonitor.trackBusinessMetrics(data),
}
