<script setup lang="ts">
import type {
  ConfigList,
  LogisticsSimpleList,
  ShopList,
  Task,
  TaskList,
  CategoryList,
  Category,
} from '@/types/selectGoods'
import type { Response } from '@/types'
import type { TableColumnsType, TableProps } from 'ant-design-vue'
import { useVipCheck } from '@/hooks/index'
import { h } from 'vue'
import {
  CaretRightOutlined,
  EditOutlined,
  CopyOutlined,
  DownloadOutlined,
  PauseCircleFilled,
  SearchOutlined,
  EyeOutlined,
  InfoCircleFilled,
  QuestionCircleOutlined,
} from '@ant-design/icons-vue'
import TaskDialog from './components/taskDialog.vue'
import WbTaskDialog from './components/wbTaskDialog.vue'
import { useAppStore } from '@/stores'
import feedback from '@/utils/feedback'
import cLogTab from '@/components/c-log-tab.vue'
import dayjs from 'dayjs'
import { useTableHeight } from '@/hooks'
import {
  taskStatusOptions,
  getTaskViewStatus,
  isTaskBusy,
  isTaskClosing,
  type TaskViewState,
} from './task-state'
const { check } = useVipCheck()
const appStore = useAppStore()
const isWb = computed(() => appStore.platform === 'WB')
const checkPlatform = (callback: () => void | Promise<void>) =>
  isWb.value ? callback() : check(callback)
// 表单参数
const initParams = ref<{ pageNo: number; pageSize: number; taskName: string; taskStatus?: Task['taskStatus'] }>({
  pageNo: 1,
  pageSize: 10,
  taskName: '',
  taskStatus: undefined,
})
const params = ref({ ...initParams.value })
const knownTaskStatuses = new Map<string, Task['taskStatus']>()

const taskStatusList = ref(taskStatusOptions)
// 本地请求标记只负责点击后的即时反馈，最终结果由主进程确认。
const cancellingTaskIds = ref(new Set<string>())
const isCancelRequested = (task: TaskViewState) =>
  !!task._id && cancellingTaskIds.value.has(task._id)
const taskClosing = (task: TaskViewState) => isTaskClosing(task, isCancelRequested(task))
const taskBusy = (task: TaskViewState) => isTaskBusy(task, isCancelRequested(task))
const taskViewStatus = (task: TaskViewState) => getTaskViewStatus(task, isCancelRequested(task))
// 任务队列数量
const taskQueueCount = ref(4)
const taskNumberList = [4, 6, 8, 10, 12]
// 表格数据&配置
const tableData = ref<Task[]>()
const total = ref(0)
const columns = ref([
  {
    title: '任务名称',
    dataIndex: 'taskName',
    key: 'taskName',
    width: '28%',
  },
  {
    title: '任务状态',
    dataIndex: 'status',
    key: 'status',
  },
  {
    title: '进度详情',
    dataIndex: 'progress',
    key: 'progress',
  },
  {
    title: '操作',
    dataIndex: 'action',
    key: 'action',
  },
])
const { width, height } = useTableHeight('.table', 60, columns.value)
const selectData = ref<string[]>()
const rowSelection: TableProps['rowSelection'] = {
  get selectedRowKeys() {
    return selectData.value
  },
  onChange: (selectedRowKeys, selectedRows) => {
    selectData.value = selectedRowKeys as string[]
  },
}
let listTimer: number | undefined = undefined
let taskListRequest = 0
let statusRefreshTimer: number | undefined
const loading = ref(false)
const getTaskList = async (reset?: boolean, resetPage?: boolean, isThrottle: boolean = false): Promise<void> => {
  if (isThrottle) {
    if (listTimer) return
    listTimer = setTimeout(() => (listTimer = undefined), 500)
  }
  const version = ++taskListRequest
  loading.value = true
  const requestedPlatform = appStore.platform
  if (reset) params.value = { ...initParams.value }
  if (resetPage) params.value.pageNo = 1
  try {
    const { data, code, message } = await window.electronAPI.invoke<Response<TaskList>>(
      'collection-get-all-tasks',
      { ...toRaw(params.value), platform: requestedPlatform },
    )
    if (version !== taskListRequest || requestedPlatform !== appStore.platform) return
    if (code == 200) {
      tableData.value = data.list.filter((item) => (item.platform ?? 'OZON') === requestedPlatform)
      total.value = tableData.value.length === data.list.length ? data.total : tableData.value.length
      for (const task of tableData.value) if (task._id) knownTaskStatuses.set(task._id, task.taskStatus)
      const visibleIds = new Set(tableData.value.map(task => task._id))
      selectData.value = selectData.value?.filter(id => visibleIds.has(id))
      const lastPage = Math.max(1, Math.ceil(total.value / params.value.pageSize))
      if (params.value.pageNo > lastPage) {
        params.value.pageNo = lastPage
        return getTaskList()
      }
      return
    }
    feedback.error(message)
  } catch (error) {
    if (version === taskListRequest && requestedPlatform === appStore.platform)
      feedback.error(error instanceof Error ? error.message : '获取任务列表失败')
  } finally {
    if (version === taskListRequest) loading.value = false
  }
}
const scheduleTaskStatusRefresh = () => {
  if (!params.value.taskStatus || statusRefreshTimer !== undefined) return
  statusRefreshTimer = setTimeout(() => {
    statusRefreshTimer = undefined
    void getTaskList()
  }, 150)
}
getTaskList()
watch(
  () => appStore.platform,
  () => {
    selectData.value = []
    tableData.value = []
    total.value = 0
    knownTaskStatuses.clear()
    getTaskList(true)
    shopList.value = []
    configList.value = []
    getShopList()
    getConfigList()
    getLogisticsSimpleList()
    if (!isWb.value && !categoryList.value.length) getCategoryList()
    nextTick(getRunningTask)
  },
)

const pageChange = (page: number, pageSize: number) => {
  params.value.pageNo = page
  params.value.pageSize = pageSize
  getTaskList()
}

// 开始任务
let startTimer: number | undefined = undefined
const taskId = ref()
const startTask = async (task: Task, isThrottle = false) => {
  if (taskBusy(task)) return feedback.warning('任务正在执行或结束中，请稍候')
  if (task.platform !== 'WB') {
    const { data: countData } = await window.electronAPI.invoke<
      Response<{ remain_day_pick_count: number }>
    >('get-today-balance', {})
    if (!countData?.remain_day_pick_count) return feedback.error('选品额度已达上限，任务无法执行')
  }
  if (isThrottle) {
    if (startTimer && taskId.value == task._id) return feedback.error('请勿频繁点击！')
    taskId.value = task._id
    startTimer = setTimeout(() => {
      startTimer = undefined
    }, 3000)
  }
  const { phase, ...data } = toRaw(task)
  if (data.progress) data.progress = toRaw(data.progress)
  const { code, message } = await window.electronAPI.invoke<any>('collection-create-and-start', {
    data,
    type: 'execute',
  })
  if (code === 200) return feedback.success('执行任务成功')
  feedback.error(message)
}
// 批量开始任务
const isStart = ref(false)
const route = useRoute()
const batchStartHandle = async () => {
  if (!isWb.value) {
    const { data: countData } = await window.electronAPI.invoke<
      Response<{ remain_day_pick_count: number }>
    >('get-today-balance', {})
    if (!countData?.remain_day_pick_count) return feedback.error('选品额度已达上限，任务无法执行')
  }
  if (isStart.value) return feedback.error('批量执行任务中，请勿频繁点击')
  if (!selectData.value?.length || !tableData.value?.length) {
    feedback.error('请选择要开始的任务！')
    return
  }
  const isRunning = selectData.value.some((taskId) =>
    tableData.value?.some((task) => task._id === taskId && taskBusy(task)),
  )
  if (isRunning) return feedback.error('当前选中的任务中存在执行的任务，请稍后重试')
  isStart.value = true
  try {
    const results = await Promise.allSettled(
      selectData.value.map(async (item) => {
        const task = tableData.value?.find((task) => task._id === item)
        if (!task || route.fullPath.includes('login')) return
        await startTask(task)
      }),
    )
    if (results.some((result) => result.status === 'rejected'))
      feedback.error('部分任务启动失败，请检查任务状态')
    selectData.value = []
  } finally {
    isStart.value = false
  }
}

// 复制任务
const timer = ref<number | undefined>(undefined)
const copyHandle = async (task: Task) => {
  if (timer.value) return feedback.error('请勿频繁点击！')
  timer.value = setTimeout(() => {
    timer.value = undefined
  }, 1000)
  task.lastRunningTime = undefined
  const newTask = JSON.parse(JSON.stringify(task))
  const { code, message } = await window.electronAPI.invoke<any>('collection-copy', {
    data: toRaw(newTask),
  })
  await getTaskList(undefined, true)
  if (code === 200) return feedback.success('复制成功')
  feedback.error(message)
}
// 取消任务
const cancelTask = async (taskId: string) => {
  const task = tableData.value?.find((item) => item._id === taskId)
  if (!task || taskClosing(task)) return
  cancellingTaskIds.value.add(taskId)
  try {
    const { code, message, data } = await window.electronAPI.invoke<Response<Task>>(
      'collection-cancel-task',
      taskId,
    )
    if (code !== 200) {
      feedback.error(message)
      return
    }
    getTaskStatus({ task: data })
    feedback.success(data.taskStatus === 'cancelled' ? '任务已终止' : '任务已结束')
  } catch (error) {
    feedback.error(error instanceof Error ? error.message : '终止任务失败，请重试')
  } finally {
    cancellingTaskIds.value.delete(taskId)
  }
}
// 批量删除任务
const deleteTask = async () => {
  if (!selectData.value?.length || !tableData.value?.length)
    return feedback.error('请选择要删除的任务！')
  const isAlive = tableData.value
    .filter((item) => selectData.value?.includes(item._id!))
    .some(taskBusy)
  if (isAlive) return feedback.error('请将执行、待执行的任务终止后，在删除！')
  const res = await feedback.confirm('确定要删除吗，删除以后数据不可再恢复？')
  if (!res) return
  const { code, message } = await window.electronAPI.invoke<any>(
    'collection-delete-task',
    toRaw(selectData.value),
  )
  await getTaskList(undefined, true)
  if (code === 200) {
    selectData.value = []
    return feedback.success('删除成功')
  }
  feedback.error(message)
}
// 获取任务进度
const tabsRef = ref<InstanceType<typeof cLogTab>>()
const getProgress = async (data?: any) => {
  const { collectionTask, log } = data
  if ((collectionTask.platform ?? 'OZON') !== appStore.platform) return
  const previousStatus = knownTaskStatuses.get(collectionTask._id)
  knownTaskStatuses.set(collectionTask._id, collectionTask.taskStatus)
  let obj = tableData.value?.find((item) => item._id === collectionTask._id)
  const { lastRunningTime: _lastRunningTime, ...progress } = collectionTask
  if (obj) Object.assign(obj, progress)
  if (previousStatus !== collectionTask.taskStatus) {
    if (params.value.taskStatus && collectionTask.taskStatus !== params.value.taskStatus) {
      tableData.value = tableData.value?.filter(item => item._id !== collectionTask._id)
      selectData.value = selectData.value?.filter(id => id !== collectionTask._id)
    }
    scheduleTaskStatusRefresh()
  }
  if (log) tabsRef.value?.writeLog(collectionTask._id, log)
}
// 列表行也订阅状态事件，不能只依赖进度日志或刷新接口。
const getTaskStatus = (data?: { task?: Task; status?: Task['taskStatus'] }) => {
  const task = data?.task
  if (!task?._id) return
  if ((task.platform ?? 'OZON') !== appStore.platform) return
  const status = data?.status ?? task.taskStatus
  knownTaskStatuses.set(task._id, status)
  const row = tableData.value?.find((item) => item._id === task._id)
  const { lastRunningTime: _lastRunningTime, ...snapshot } = task
  if (row) Object.assign(row, snapshot, data?.status ? { taskStatus: data.status } : {})
  if (params.value.taskStatus && status !== params.value.taskStatus) {
    tableData.value = tableData.value?.filter(item => item._id !== task._id)
    selectData.value = selectData.value?.filter(id => id !== task._id)
  }
  scheduleTaskStatusRefresh()
}

// 单独应用服务端确认的执行时间，不合并任务快照，也不刷新列表。
const getTaskExecutionTime = (data?: { taskId: string; platform?: 'WB' | 'OZON'; lastRunningTime?: string }) => {
  if (!data || (data.platform ?? 'OZON') !== appStore.platform || data.lastRunningTime == null) return
  const row = tableData.value?.find(item => item._id === data.taskId)
  if (row) row.lastRunningTime = data.lastRunningTime
}

// 获取分类列表
const categoryList = ref<CategoryList>([])
const getCategoryList = async () => {
  const { data, code } = await window.electronAPI.invoke<any>('get-category-list', {})
  if (code !== 400) return
  categoryList.value = data
}
// 获取物流信息
const logisticsSimpleList = ref<LogisticsSimpleList>([])
let logisticsRequest = 0
const getLogisticsSimpleList = async () => {
  const version = ++logisticsRequest
  logisticsSimpleList.value = []
  try {
    const { data, code, message } = await window.electronAPI.invoke<any>('get-logistics-list', {
      platform: appStore.platform,
    })
    if (version !== logisticsRequest) return
    if (code !== 400) return feedback.error(message || '获取物流失败')
    logisticsSimpleList.value = data
  } catch (error) {
    if (version === logisticsRequest)
      feedback.error(error instanceof Error ? error.message : '获取物流失败')
  }
}
getLogisticsSimpleList()

const formatDate = (date: string) => {
  if (date) return dayjs(date).format('YYYY-MM-DD HH:mm:ss')
  return '-'
}

// 获取店铺信息
const shopList = ref<ShopList>([])
let shopRequest = 0
const getShopList = async () => {
  const version = ++shopRequest
  const platform = appStore.platform
  shopList.value = []
  try {
    const { data, code, message } = await window.electronAPI.invoke<any>('get-shop-list', {
      platform,
    })
    if (version !== shopRequest || platform !== appStore.platform) return
    if (code !== 400) return feedback.error(message || '获取店铺失败')
    shopList.value = data
  } catch (error) {
    if (version === shopRequest && platform === appStore.platform)
      feedback.error(error instanceof Error ? error.message : '获取店铺失败')
  }
}
getShopList()

// 获取配置信息
const configList = ref<ConfigList>([])
let configRequest = 0
const getConfigList = async () => {
  const version = ++configRequest
  const platform = appStore.platform
  configList.value = []
  try {
    const { data, code, message } = await window.electronAPI.invoke<any>('get-config-list', {
      platform,
    })
    if (version !== configRequest || platform !== appStore.platform) return
    if (code !== 400) return feedback.error(message || '获取上架配置失败')
    configList.value = data.data
  } catch (error) {
    if (version === configRequest && platform === appStore.platform)
      feedback.error(error instanceof Error ? error.message : '获取上架配置失败')
  }
}
getConfigList()
// 导出表格
const exportHandle = async (tableFilePath: string) => {
  try {
    await window.electronAPI.invoke('collection-download-excel', tableFilePath)
  } catch (error) {
    feedback.error(error as string)
  }
}

// 上架
const upGoods = async (task: Task) => {
  const res = await feedback.confirm('是否确认上架表格中的商品？')
  if (!res) return
  const data = toRaw(task)
  data.progress = toRaw(data.progress)
  const { code, message } = await window.electronAPI.invoke<any>('up-goods', data)
  if (code === 200) {
    task.autoResult = 'success'
    feedback.success('上架成功！')
  } else {
    task.autoResult = message
    feedback.error(message)
  }
}
// 新建任务
const dialogRef = ref<InstanceType<typeof TaskDialog> | InstanceType<typeof WbTaskDialog>>()
const openTaskDialogHandle = async (data?: Task, parentCategoryId?: number, category?: number) => {
  if (data && taskBusy(data)) return feedback.warning('任务正在执行或结束中，请稍候')
  await nextTick()
  if (data?._id && dialogRef.value) {
    if (data.isUseAutoUpGoods) dialogRef.value.mode = data.upDataConfigId ? false : true
    dialogRef.value.formData = {
      ...data,
      upMode: data.upMode ? data.upMode : 1,
      isUseCategorySelect: data.isUseCategorySelect
        ? data.isUseCategorySelect
        : data.isUseCategorySelect === 0
          ? 0
          : 1,
    }
    if (data?.aiSelectType == 1) dialogRef.value.saveOldFormdata()
  }
  if (category && parentCategoryId && dialogRef.value) {
    const targetCategory =
      categoryList.value
        .find((item) => item.category_id == parentCategoryId)
        ?.children?.find((item: Category) => item.category_id == category)
        ?.children?.map((item: Category) => [parentCategoryId, category, item.category_id]) || []
    dialogRef.value.formData.categoryIds = [
      [parentCategoryId],
      [parentCategoryId, category],
      ...targetCategory,
    ]
  }
  await getConfigList()
  await getShopList()
  dialogRef.value?.openDialog()
}

// 角标背景颜色
const bgColor = (value?: string) => {
  return value ? (value === 'success' ? '#6bb64b' : '#ff7875') : '#1a7aff'
}

const goErp = (url: string) =>
  window.electronAPI.sendMessage('go-erp', { path: url, platform: appStore.platform })

// 改变采集任务并发数量
const changeTaskQueueCount = () => {
  window.electronAPI.invoke('set-max-concurrent-task-count', taskQueueCount.value)
}

const refreshTaskList = () => {
  getTaskList()
}

// 获取执行中的任务
const getRunningTask = async () => {
  const { data } = await window.electronAPI.invoke<Response<any[]>>(
    'collection-get-running-task',
    {},
  )
  if (tabsRef.value && data.length) {
    data.forEach((item) => {
      tabsRef.value?.getTaskStackList({ task: item, status: 'running' })
    })
  }
}
onMounted(async () => {
  window.electronAPI.on('task-progress', getProgress)
  window.electronAPI.on('task-status-update', getTaskStatus)
  window.electronAPI.on('task-execution-time-update', getTaskExecutionTime)
  window.electronAPI.on('refresh-task-list', refreshTaskList)
  getRunningTask()
  if (!isWb.value) await getCategoryList()
  taskQueueCount.value = await window.electronAPI.invoke('get-current-task-count', {})
  const parentCategoryId = Number(route.query.parentCategoryId)
  const categoryId = Number(route.query.categoryId)
  if (categoryId) openTaskDialogHandle(undefined, parentCategoryId as number, categoryId as number)
})

onUnmounted(() => {
  ++taskListRequest
  clearTimeout(statusRefreshTimer)
  window.electronAPI.off('task-progress', getProgress)
  window.electronAPI.off('task-status-update', getTaskStatus)
  window.electronAPI.off('task-execution-time-update', getTaskExecutionTime)
  window.electronAPI.off('refresh-task-list', refreshTaskList)
})
</script>

<template>
  <div class="select-goods-page">
    <div class="top">
      <div class="form" layout="inline">
        <div class="form__left">
          <a-input
            placeholder="请输入任务名称"
            class="task-name-search"
            v-model:value="params.taskName"
            @pressEnter="getTaskList(false, true)"
            allowClear
          >
            <template #prefix>
              <SearchOutlined />
            </template>
          </a-input>
          <a-select
            v-model:value="params.taskStatus"
            allowClear
            style="width: 140px"
            placeholder="请选择状态"
          >
            <a-select-option v-for="item in taskStatusList" :key="item.value" :value="item.value">{{
              item.label
            }}</a-select-option>
          </a-select>
          <a-button type="primary" @click="getTaskList(false, true, true)">查询</a-button>
          <a-button type="primary" @click="checkPlatform(openTaskDialogHandle)">新建任务</a-button>
          <a-button type="primary" @click="checkPlatform(batchStartHandle)">批量开始</a-button>
          <a-button type="primary" danger @click="deleteTask">批量删除</a-button>
        </div>
        <div class="form__right">
          <a-tooltip>
            <template #title
              >为保障软件稳定流畅运行，系统已根据您的设备配置
              智能推荐可同时进行任务数，您可结合电脑运行状态
              与资源占用，手动自定义调整同时运行的任务数量。</template
            >
            <img src="@/assets/view/process.png" class="right-logo" />
          </a-tooltip>
          <a-select
            v-model:value="taskQueueCount"
            style="width: 80px; margin-left: 10px"
            @change="changeTaskQueueCount"
          >
            <a-select-option :value="item" v-for="item in taskNumberList" :key="item">{{
              item
            }}</a-select-option>
          </a-select>
        </div>
      </div>
      <a-row style="margin-top: 20px" class="table">
        <a-col :span="24">
          <a-table
            :dataSource="tableData"
            :columns="columns"
            :row-selection="rowSelection"
            :pagination="false"
            rowKey="_id"
            :loading="loading"
            :scroll="{ x: width, y: height }"
          >
            <template #bodyCell="{ column, record }">
              <template v-if="column.key === 'taskName'">
                <div style="font-weight: bold; color: #000" class="ellipsis-1">
                  <div
                    class="autoUp"
                    v-if="record.isUseAutoUpGoods"
                    :style="{ backgroundColor: bgColor(record.autoResult) }"
                    @click="goErp('batchRecord')"
                  >
                    <a-tooltip v-if="record.autoResult === undefined">
                      <template #title>任务完成后将会自动上架商品</template>
                      <span>上架</span>
                    </a-tooltip>
                    <a-tooltip v-if="record.autoResult === 'success'">
                      <template #title>自动上架成功，可前往【上品帮erp-上架记录查看】</template>
                      <span>已上架</span>
                    </a-tooltip>
                    <a-tooltip v-if="record.autoResult && record.autoResult !== 'success'">
                      <template #title>自动上架失败：{{ record.autoResult }}</template>
                      <span>失败</span>
                    </a-tooltip>
                  </div>
                  {{ record.taskName }}
                </div>
                <div>创建时间：{{ formatDate(record.createTime) }}</div>
                <div>最近执行：{{ formatDate(record.lastRunningTime) }}</div>
              </template>
              <template v-if="column.key === 'status'">
                <a-tag :color="taskViewStatus(record).color">
                  {{ taskViewStatus(record).label }}
                </a-tag>
                <div v-if="taskClosing(record)" style="color: #8c8c8c; font-size: 12px">
                  正在结束处理，请稍候
                </div>
                <div
                  v-if="record.taskStatus === 'failed' && record.hasUpLimit"
                  style="color: #ff4d4f"
                >
                  选品额度已达到上限，任务自动结束
                </div>
              </template>
              <template v-if="column.key === 'progress'">
                <div>
                  正在处理中{{ record.platform === 'WB' ? ' SPU' : '商品' }}
                  <span style="color: #2753ed">{{ record?.progress?.current || 0 }}</span> 个
                </div>
                <div>
                  累计已爬取{{ record.platform === 'WB' ? ' SPU' : '商品' }}
                  <span style="color: #2753ed">{{ record?.progress?.total || 0 }}</span> 个
                </div>
                <div>
                  符合条件{{ record.platform === 'WB' ? ' SPU' : '商品' }}
                  <span style="color: #17bd3e">{{ record?.progress?.totalCount || 0 }}</span> 个
                </div>
              </template>
              <template v-if="column.key === 'action'">
                <div class="task-actions">
                  <a-button
                    type="link"
                    :icon="h(CaretRightOutlined)"
                    v-if="!taskBusy(record)"
                    @click="checkPlatform(() => startTask(record as Task, true))"
                    >开始</a-button
                  >
                  <a-button
                    type="link"
                    v-if="taskBusy(record)"
                    :icon="h(PauseCircleFilled)"
                    :loading="taskClosing(record)"
                    :disabled="taskClosing(record)"
                    @click="cancelTask(record._id)"
                    >{{ taskClosing(record) ? taskViewStatus(record).label : '终止' }}</a-button
                  >
                  <a-tooltip placement="topRight">
                    <template #title>
                      <span>任务执行或结束过程中不允许编辑</span>
                    </template>
                    <a-button
                      type="link"
                      :icon="h(EditOutlined)"
                      @click="openTaskDialogHandle(record as Task)"
                      :disabled="taskBusy(record)"
                      >编辑</a-button
                    >
                  </a-tooltip>
                  <a-button
                    type="link"
                    :icon="h(CopyOutlined)"
                    @click="checkPlatform(() => copyHandle(record as Task))"
                    >复制</a-button
                  >
                  <!-- <a-tooltip placement="topRight">
                  <template #title>
                    <span>{{
                      record.taskStatus === 'noExecuted'
                        ? '程序意外中断，已爬取数据自动保存，请尽快导出'
                        : '导出符合条件的商品表格'
                    }}</span>
                  </template>
                  <a-button
                    type="link"
                    :icon="h(DownloadOutlined)"
                    :disabled="!record?.tableFilePath"
                    @click="exportHandle(record?.tableFilePath)"
                    :style="{
                      color:
                        record.taskStatus === 'noExecuted' && record.tableFilePath ? '#f5a23e' : '',
                    }"
                    >导出</a-button
                  >
                </a-tooltip> -->
                  <a-button
                    type="link"
                    :icon="h(EyeOutlined)"
                    @click="goErp(`purchaseRecord?taskId=${record._id}`)"
                    >查看</a-button
                  >
                  <a-tooltip placement="topRight" v-if="record.isUseAutoUpGoods">
                    <template #title>
                      <span>将表格中的商品上架至OZON后台</span>
                    </template>
                    <a-button
                      type="link"
                      :icon="h(DownloadOutlined)"
                      :disabled="
                        record?.autoResult === 'success' ||
                        !record?.tableFilePath ||
                        record?.taskStatus === 'noExecuted' ||
                        taskBusy(record)
                      "
                      @click="upGoods(record as Task)"
                      >上架</a-button
                    >
                  </a-tooltip>
                </div>
              </template>
            </template>
          </a-table>
        </a-col>
      </a-row>
      <a-row class="pagination">
        <a-pagination
          v-model:current="params.pageNo"
          :defaultPageSize="params.pageSize"
          :total="total"
          show-less-items
          :show-total="(total) => `每页10条 共${total}条记录`"
          :showSizeChanger="false"
          @change="pageChange"
        />
      </a-row>
    </div>
    <a-row class="tabs">
      <a-col :span="24">
        <c-log-tab
          :key="appStore.platform"
          :platform="appStore.platform"
          ref="tabsRef"
          event-name="task-status-update"
          name="taskName"
        />
      </a-col>
    </a-row>
  </div>
  <component
    :is="isWb ? WbTaskDialog : TaskDialog"
    :key="appStore.platform"
    ref="dialogRef"
    @refresh="getTaskList(false, false)"
    @refresh-config="getConfigList"
    :logisticsSimpleList="logisticsSimpleList"
    :shop-list="shopList"
    :config-list="configList"
    :category-list="categoryList"
  />
</template>

<style lang="scss" scoped>
.select-goods-page {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;

  .top {
    padding: 0 10px;
    display: flex;
    flex-direction: column;
    background-color: #fff;
    border-radius: 10px;
    flex: 3;
    min-height: 0;
    margin-bottom: 20px;
  }

  .form {
    flex-shrink: 0;
    margin-top: 20px;
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
    justify-content: space-between;
    &__left,
    &__right {
      display: flex;
      align-items: center;
      .right-logo {
        width: 20px;
        height: 20px;
        margin-left: 5px;
      }
    }
    &__left {
      flex-wrap: wrap;
      gap: 20px;

      > * {
        flex-shrink: 0;
      }
    }
    &__right {
      flex-shrink: 0;
      margin-left: auto;
    }

    .task-name-search {
      width: 220px;
      flex: 0 0 220px;
    }
  }
  .table {
    flex: 1;
    min-height: 0;
    overflow: hidden;
    overflow-y: auto;
  }

  .task-actions {
    display: grid;
    grid-template-columns: repeat(2, max-content);
    justify-content: start;
    align-items: center;
    column-gap: 8px;
  }

  .pagination {
    flex-shrink: 0;
    height: 60px;
    justify-content: flex-end;
    align-items: center;
    margin-bottom: 10px;
    background-color: #fff;
  }

  .tabs {
    flex: 1;
  }

  .autoUp {
    position: absolute;
    top: 0;
    left: 0;
    width: 40px;
    height: 40px;
    clip-path: polygon(0 0, 0 100%, 100% 0);

    span {
      position: absolute;
      top: 33%;
      left: 33%;
      display: inline-block;
      color: #fff;
      font-weight: 400;
      font-size: 12px;
      transform: translate(-50%, -50%) rotate(-45deg) scale(0.8);
      white-space: nowrap;
    }
  }
}

:deep(.ant-table-cell) {
  position: static !important;
}

:deep(.ant-table-row) {
  position: relative;
}
</style>
