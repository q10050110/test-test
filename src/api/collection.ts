import type { Params, Response } from '@/types/index'
import request from '@/utils/request'
import type { TaskList, Task, LogisticsSimpleList } from '@/types/selectGoods'
import { sourceServicePayload } from '../../electron/services/collection/source-settings'
export const getTaskListAPI = (data: Params & { platform?: 'OZON' | 'WB' }) =>
  request<Response<TaskList>, Response<TaskList>>({
    url: '/auto/autoTask/getTaskList',
    method: 'post',
    data: { ...data, platform: data.platform ?? 'OZON' },
  })

export const getTaskDetailAPI = (data: { taskId: string; token: string }) =>
  request<Response<Task>, Response<Task>>({
    url: '/auto/autoTask/getTaskById',
    method: 'post',
    data,
  })

export const createTaskAPI = (data: Task) =>
  request<Response<null>, Response<null>>({
    url: '/auto/autoTask/createTask',
    method: 'post',
    data: { ...sourceServicePayload(data), platform: data.platform ?? 'OZON' },
  })

export const editTaskAPI = (data: Task) =>
  request<Response<null>, Response<null>>({
    url: '/auto/autoTask/editTask',
    method: 'post',
    data: sourceServicePayload(data),
  })

export const deleteTaskAPI = (data: string[]) =>
  request<Response<null>, Response<null>>({
    url: '/auto/autoTask/deleteBatchTask',
    method: 'post',
    data,
  })

export const getLogisticsSimpleAPI = () =>
  request<Response<LogisticsSimpleList>, Response<LogisticsSimpleList>>({
    url: '/auto/other/getLogisticsSimple',
    method: 'post',
  })
