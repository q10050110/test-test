<script lang="ts" setup>
import { useUserStore } from '@/stores'
import { QuestionCircleOutlined, LoadingOutlined } from '@ant-design/icons-vue'
import type { Response } from '@/types'
import type { VipInfo, VipPayInfo, VipResult, VipPayResult } from '@/types/user'
import { Modal, message as AntMessage } from 'ant-design-vue'
import dayjs from 'dayjs'
import feedback from '@/utils/feedback'
import VueQrcode from 'vue-qrcode'
const userStore = useUserStore()
const loading = ref(false)
const hasAgreed = ref(false)
// 当前选中的会员类型（不是配置数组下标）
const selectedCard = ref(1)
const tableList = ref<VipInfo[]>([])

const agreementUrl = ref('https://ozon.shopbang.cn/#/vipAgreement')
const agreementVisible = ref(false)
const agreementLoading = ref(false)
const agreementLoadFailed = ref(false)
const agreementLoadKey = ref(0)

const goAgreement = () => {
  agreementUrl.value = `https://ozon.shopbang.cn/?_t=${Date.now()}#/vipAgreement`
  agreementLoading.value = true
  agreementLoadFailed.value = false
  agreementVisible.value = true
}

const checkAgreement = () => {
  if (hasAgreed.value) return true
  AntMessage.warning(
    h('span', [
      '请阅读并勾选我已阅读并同意',
      h(
        'a',
        {
          href: agreementUrl.value,
          onClick: (event: MouseEvent) => {
            event.preventDefault()
            goAgreement()
          },
        },
        '《会员服务协议》',
      ),
    ]),
  )
  return false
}

const retryAgreement = () => {
  agreementUrl.value = `https://ozon.shopbang.cn/?_t=${Date.now()}#/vipAgreement`
  agreementLoading.value = true
  agreementLoadFailed.value = false
  agreementLoadKey.value++
}

const handleAgreementLoadError = (event: Event) => {
  const { isMainFrame, errorCode } = event as Event & {
    isMainFrame: boolean
    errorCode: number
  }
  if (!isMainFrame || errorCode === -3) return
  agreementLoading.value = false
  agreementLoadFailed.value = true
}

// 选择会员
const selectHandle = (type: number) => {
  hasPay.value = false
  payInfo.value = undefined
  clearInterval(timer.value)
  timer.value = undefined
  clearInterval(resultTimer.value)
  resultTimer.value = undefined
  clearInterval(payExpireTimer.value)
  payExpireTimer.value = undefined
  selectedCard.value = type
}

// 获取配置
const getVipOption = async () => {
  const { data, code } = await window.electronAPI.invoke<Response<VipInfo[]>>('get-vip-info', {})
  if (!code)
    tableList.value = [
      {
        vip_name: '会员权益对比',
        day_pick_count: '每日选品额度',
        device_limit: '同时登录设备数',
        auto_vip_type: 99,
        days: 0,
        price: 0,
        original_price: 0,
      },
      ...data,
    ]
  else throw new Error('会员信息加载失败，请稍后重试')
}

// 获取支付信息
const hasPay = ref(false)
const payInfo = ref<VipResult>()
const getPayLoading = ref(false)
const currentSelectVipInfo = computed(() =>
  tableList.value.find((item) => item.auto_vip_type === selectedCard.value),
)

const paySuccess = () => {
  userStore.setShowVipModal(false)
  userStore.getUser()
  feedback.success('开通会员成功！')
}

const resultTimer = ref<number | undefined>(undefined)
const queryPayResult = async () => {
  if (resultTimer.value) return
  resultTimer.value = setInterval(async () => {
    const { code, data } = await window.electronAPI.invoke<Response<VipPayResult>>(
      'get-vip-pay-result',
      {
        mchOrderNo: payInfo.value?.mchOrderNo,
      },
    )
    if (!code && data?.state === 3) {
      clearInterval(resultTimer.value)
      resultTimer.value = undefined
      paySuccess()
    }
  }, 1000)
}

const payExpireTimer = ref<number | undefined>(undefined)
const hasPayExpire = ref(false)
const payExpire = (expireTime: string) => {
  hasPayExpire.value = false
  clearInterval(payExpireTimer.value)
  payExpireTimer.value = setInterval(() => {
    if (dayjs(expireTime).isBefore(dayjs())) {
      clearInterval(payExpireTimer.value)
      payExpireTimer.value = undefined
      hasPayExpire.value = true
    }
  })
}
const payHandle = async () => {
  if (!checkAgreement()) return
  if (!userStore.checkVipPurchase()) return
  const { data, code, message } = await window.electronAPI.invoke<Response<VipResult>>('pay-vip', {
    auto_vip_type: selectedCard.value,
  })
  if (!code) {
    if (selectedCard.value === 1) return paySuccess()
    payExpire(data.time_expire)
    hasPay.value = true
    payInfo.value = data
    queryPayResult()
  } else if (code === 403) {
    feedback.warning(message)
  } else {
    feedback.error(message)
  }
}
const getPayInfo = async () => {
  if (!checkAgreement()) return
  if (!userStore.checkVipPurchase()) return
  if (userStore.user?.auto_vip_type && selectedCard.value === 1)
    return feedback.warning('您已经是会员，不能开通体验卡会员')
  getPayLoading.value = true
  try {
    const {
      code,
      data: VipInfo,
      message,
    } = await window.electronAPI.invoke<Response<VipPayInfo>>('get-vip-pay-info', {
      auto_vip_type: selectedCard.value,
    })
    if (code === 403) return feedback.warning(message)
    if (code !== 0) return feedback.error(message)
    const contentVNode = h('div', {}, [
      h(
        'div',
        { style: 'margin-bottom: 8px;' },
        `即将开通自动化会员-${currentSelectVipInfo.value?.vip_name}${currentSelectVipInfo.value?.auto_vip_type === 0 ? '（每个账号只允许开通一次' : ''}`,
      ),
      VipInfo.exchangeDay > 0
        ? h('div', {}, `原月卡剩余时长兑换天数：${VipInfo.exchangeDay}天`)
        : '',

      h(
        'div',
        { style: 'margin-bottom: 8px;' },
        `此次充值会员时长：${currentSelectVipInfo.value?.days}天`,
      ),
      VipInfo.activeDay
        ? h('div', { style: 'margin-bottom: 8px;' }, `此次活动赠送时长：${VipInfo.activeDay}天`)
        : '',
      h(
        'div',
        {},
        `到期时间：${
          selectedCard.value === 1
            ? dayjs().add(1, 'day').format('YYYY-MM-DD HH:mm:ss')
            : dayjs(VipInfo.expect_expire_time).format('YYYY-MM-DD HH:mm:ss')
        }`,
      ),
    ])
    Modal.confirm({
      title: '开通/续费确认',
      content: contentVNode,
      onOk: async () => {
        await payHandle()
      },
    })
  } catch {
    userStore.setShowVipModal(false)
  } finally {
    getPayLoading.value = false
  }
}

// 刷新二维码
const timer = ref<number | undefined>(undefined)
const countDown = ref(0)
const refreshQrcode = async () => {
  if (timer.value) return
  countDown.value = 60
  timer.value = setInterval(() => {
    countDown.value--
    if (countDown.value <= 0) {
      clearInterval(timer.value)
      timer.value = undefined
      countDown.value = 0
    }
  }, 1000)
  await payHandle()
}

watch(
  () => userStore.hasShowVipModal,
  async (val, _oldVal, onCleanup) => {
    hasAgreed.value = false
    if (val) {
      let active = true
      onCleanup(() => {
        active = false
      })
      loading.value = true
      selectHandle(userStore.user?.auto_vip_type || 1)
      try {
        // 等待最新会员信息与套餐配置，避免沿用上一次打开时的选择。
        await Promise.all([userStore.getUser(), getVipOption()])
        if (active) {
          if (!userStore.checkVipPurchase(true)) {
            userStore.setShowVipModal(false)
            return
          }
          const currentType = userStore.user?.auto_vip_type || 1
          selectHandle(
            tableList.value.some((item) => item.auto_vip_type === currentType) ? currentType : 1,
          )
        }
      } catch {
        userStore.setShowVipModal(false)
      } finally {
        if (active) loading.value = false
      }
    } else {
      agreementVisible.value = false
      clearInterval(timer.value)
      timer.value = undefined
      clearInterval(resultTimer.value)
      resultTimer.value = undefined
      clearInterval(payExpireTimer.value)
      payExpireTimer.value = undefined
    }
  },
)

// 会员格式化
const vipMap = [
  {
    name: '体验会员',
    value: 1,
  },
  {
    name: '月卡会员',
    value: 2,
  },
  {
    name: '季卡会员',
    value: 3,
  },
  {
    name: '年卡会员',
    value: 4,
  },
]
const formatVip = (type: number | undefined) => {
  return vipMap.find((item) => item.value === type)?.name || '免费会员'
}

const formatData = (date: number | string) => {
  const res = date === -1 ? '无' : dayjs(date).format('YYYY-MM-DD HH:mm:ss')
  return res
}
</script>
<template>
  <div>
    <div class="vip-modal">
      <div v-if="loading" class="vip-loading">
        <LoadingOutlined />
        会员加载中...
      </div>
      <div v-else>
        <!-- 模态框头部 -->
        <div class="modal-header">
          <div class="user-info">
            <img src="@/assets/layout/avatar.png" alt="用户头像" class="avatar" />
            <div class="info-text">
              <div class="nickname">{{ userStore.user?.name }}</div>
              <div class="version">
                <img
                  src="@/assets/view/vip.png"
                  alt=""
                  style="width: 16px; height: 16px; margin-right: 5px"
                />
                {{ formatVip(userStore.user?.auto_vip_type) }} | 到期时间:
                {{ userStore.user?.expire_time ? formatData(userStore.user?.expire_time) : '无' }}
              </div>
            </div>
          </div>
          <span class="close-btn" @click="userStore.setShowVipModal(false)">×</span>
        </div>

        <div class="vip-main">
          <div class="left">
            <!-- 会员卡选项 -->
            <div class="card-options">
              <template v-for="(card, index) in tableList" :key="index">
                <div
                  class="card-item"
                  @click="selectHandle(card.auto_vip_type)"
                  :class="[card.auto_vip_type === selectedCard ? 'vip-active' : '']"
                  v-if="index !== 0"
                >
                  <div class="discount-tag">
                    {{ card.auto_vip_type === 1 ? '新人福利' : '75折特惠' }}
                  </div>
                  <div class="card-title">{{ card.vip_name }}</div>
                  <div class="current-price">¥{{ card.price }}</div>
                  <div class="original-price" v-if="index !== 0">
                    原价 ¥{{ card.original_price }}
                  </div>
                  <div class="original-price" style="text-decoration: none" v-else>免费开通</div>
                </div>
              </template>
            </div>

            <!-- 会员权益对比表 -->
            <div class="benefits-comparison">
              <div
                class="benefits-comparison-item"
                v-for="(item, i) in tableList"
                :key="i"
                :class="[selectedCard === item.auto_vip_type ? 'vip-active2' : '']"
              >
                <div class="header">
                  {{ item.vip_name }}
                  <a-tooltip v-if="item.auto_vip_type === 1">
                    <template #title>每个账号只可开通一次体验卡会员</template>
                    <QuestionCircleOutlined />
                  </a-tooltip>
                </div>
                <div class="body">
                  <div class="body-item">
                    {{ item.day_pick_count === -1 ? '不限' : item.day_pick_count }}
                    <template v-if="item.auto_vip_type === 99">
                      <a-tooltip :trigger="['hover', 'focus']">
                        <template #title>主子账号共用选品额度</template>
                        <QuestionCircleOutlined
                          class="device-limit-help"
                          tabindex="0"
                          aria-label="主子账号共用选品额度"
                        />
                      </a-tooltip>
                    </template>
                  </div>
                  <div class="body-item">
                    {{ item.auto_vip_type == 99 ? '每日巡查店铺数' : '不限' }}
                  </div>
                  <div class="body-item">
                    <template v-if="item.auto_vip_type === 99">
                      {{ item.device_limit }}
                      <a-tooltip :trigger="['hover', 'focus']">
                        <template #title>每个账号只允许登录一台设备</template>
                        <QuestionCircleOutlined
                          class="device-limit-help"
                          tabindex="0"
                          aria-label="每个账号只允许登录一台设备"
                        />
                      </a-tooltip>
                    </template>
                    <template v-else>1</template>
                  </div>
                </div>
              </div>
            </div>
          </div>
          <!-- 支付区域 -->
          <div class="payment-section">
            <div class="total-price">
              ¥<span class="price">{{ currentSelectVipInfo?.price }}</span>
            </div>
            <div class="qr-code-container" v-if="!hasPay">
              <a-button
                type="primary"
                @click="getPayInfo"
                style="margin-bottom: 20px"
                :loading="getPayLoading"
              >
                {{ currentSelectVipInfo?.auto_vip_type !== 1 ? '立即支付' : '立即开通' }}</a-button
              >
              <div class="payment-instructions">
                <a-checkbox v-model:checked="hasAgreed">我已阅读并同意</a-checkbox>
                <a :href="agreementUrl" class="agreement-link" @click.prevent="goAgreement"
                  >《会员服务协议》</a
                >
              </div>
            </div>
            <div class="qr-code-container" v-else>
              <div style="position: relative; display: inline-block">
                <VueQrcode
                  v-if="payInfo?.payInfo"
                  :value="payInfo?.payInfo"
                  alt="支付二维码"
                  class="qr-code"
                  :color="{ dark: '#000000', light: '#ffffff' }"
                  type="image/png"
                />

                <div v-show="hasPayExpire" class="qr-mask">
                  <span class="mask-text">二维码已过期，请刷新</span>
                </div>
              </div>
              <div class="refresh-btn" @click="refreshQrcode">
                <img
                  src="@/assets/view/vip-refresh.png"
                  alt=""
                  style="width: 16px; height: 16px"
                  :class="[countDown > 0 ? 'rotate' : '']"
                />
                刷新二维码 &nbsp;
                {{ countDown ? `${countDown}后重新获取` : '' }}
              </div>

              <div class="payment-instructions">
                使用
                <span style="color: #333; font-size: 14px; font-weight: 500">微信/支付宝</span>
                扫码支付<br />
                已阅读并同意
                <a :href="agreementUrl" class="agreement-link" @click.prevent="goAgreement"
                  >《会员服务协议》</a
                >
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="mask"></div>
    <a-modal
      v-if="agreementVisible"
      v-model:open="agreementVisible"
      title="会员服务协议"
      :footer="null"
      :maskClosable="false"
      centered
      style="width: 900px; max-width: 90vw; -webkit-app-region: no-drag"
    >
      <div class="agreement-content">
        <webview
          :key="agreementLoadKey"
          :src="agreementUrl"
          class="agreement-webview"
          partition="vip-agreement"
          @did-start-loading="agreementLoading = true"
          @did-stop-loading="agreementLoading = false"
          @did-fail-load="handleAgreementLoadError"
        ></webview>
        <div v-if="agreementLoadFailed" class="agreement-status">
          <span>协议加载失败，请检查网络后重试</span>
          <a-button @click="retryAgreement">重新加载</a-button>
        </div>
        <div v-else-if="agreementLoading" class="agreement-status">
          <LoadingOutlined />
          <span>协议加载中...</span>
        </div>
      </div>
    </a-modal>
  </div>
</template>

<style lang="scss" scoped>
.vip-modal {
  -webkit-app-region: no-drag;
  width: 100%;
  padding: 20px;
  max-width: 1100px;
  margin: 0 auto;
  background: url('@/assets/view/vip-bg.png');
  background-size: cover;
  border-radius: 12px;
  box-shadow: 0 4px 20px rgba(0, 0, 0, 0.1);
  overflow: hidden;
  position: fixed;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
  height: 652px;
  z-index: 100;
}

.modal-header {
  display: flex;
  justify-content: space-between;
  margin-bottom: 20px;
}

.user-info {
  display: flex;
  align-items: center;
  gap: 12px;
}

.avatar {
  width: 50px;
  height: 50px;
  border-radius: 50%;
  object-fit: cover;
}

.nickname {
  font-size: 16px;
  font-weight: 500;
  color: #333;
  margin-bottom: 10px;
}

.version {
  display: flex;
  align-items: center;
  font-size: 12px;
  color: #1f5fff;
  font-weight: 500;
}

.close-btn {
  background: none;
  border: none;
  font-size: 32px;
  cursor: pointer;
  color: #666;
  line-height: 0;
}

.card-options {
  display: flex;
  gap: 26px;
  padding: 30px 20px;
  background: #ffffff;
  border-radius: 5px;
  box-shadow: 0px 2px 10px 0px rgba(0, 0, 0, 0.1);
}

.card-item {
  padding-top: 30px;
  width: 161px;
  height: 191px;
  background: url('@/assets/view/vip-item.png');
  background-size: cover;
  text-align: center;
  cursor: pointer;
  transition: all 0.3s ease;
  position: relative;
  border-radius: 5px;
  .discount-tag {
    position: absolute;
    left: -4px;
    top: 16px;
    font-weight: 500;
    font-size: 0.875rem;
    color: #ffffff;
    transform: rotate(-46deg);
  }
}

.card-item.active {
  border-color: #007bff;
  background: #e6f7ff;
}

.card-title {
  font-weight: 600;
  font-size: 25px;
  color: #333333;
}

.current-price {
  font-weight: 600;
  font-size: 30px;
  color: #333333;
  line-height: 56px;
  height: 56px;
  margin-bottom: 5px;
}

.original-price {
  font-weight: 400;
  font-size: 16px;
  color: #999999;
  line-height: 22px;
  height: 22px;
  margin-bottom: 10px;
  text-decoration: line-through;
}

.monthly-price {
  width: 100%;
  position: absolute;
  left: 0;
  bottom: 0;
  height: 30px;
  background: #e8efff;
  font-weight: 400;
  font-size: 14px;
  color: #1f5fff;
  line-height: 30px;
  border-bottom-left-radius: 5px;
  border-bottom-right-radius: 5px;
}

.benefits-comparison {
  width: 760px;
  height: 268px;
  background: url('@/assets/view/vip-table-bg.png');
  margin-top: 20px;
  background-size: contain;
  border-radius: 5px;
  box-shadow: 0px 2px 10px 0px rgba(0, 0, 0, 0.1);
  display: flex;
  text-align: center;
  &-item {
    flex: 1;
    min-width: 0;
    border-radius: 5px;
    .header {
      height: 85px;
      line-height: 85px;
      font-weight: 600;
      font-size: 18px;
      color: #333333;
    }

    .body {
      height: 180px;
      display: flex;
      flex-direction: column;
      justify-content: space-evenly;
      align-items: center;
      .body-item {
        font-weight: 500;
        font-size: 14px;
        color: #666666;
      }
      .device-limit-help {
        margin-left: 4px;
        cursor: help;
      }
    }

    &:first-child {
      text-align: left;

      .header,
      .body {
        padding-inline-start: 20px;
      }

      .body {
        align-items: flex-start;
      }
    }
  }
}

.payment-section {
  width: 280px;
  padding: 60px 0 80px 0;
  background: #fff;
  text-align: center;
  box-shadow: 0px 2px 10px 0px rgba(0, 0, 0, 0.1);
  border-radius: 5px;
}

.total-price {
  height: 58px;
  line-height: 58px;
  font-weight: bold;
  color: #fa1c1e;
  font-size: x;
  margin-bottom: 32px;
  .price {
    font-weight: 600;
    font-size: 40px;
  }
}

.qr-code-container {
  display: flex;
  flex-direction: column;
  align-items: center;

  > div {
    position: relative;
  }
}

.qr-code {
  width: 212px;
  height: 212px;
  margin-bottom: 20px;
  border: 1px solid #ccc;
  display: block;
}

.qr-mask {
  position: absolute;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  background-color: rgba(255, 255, 255, 0.8);
  backdrop-filter: blur(2px);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 10;
  border-radius: 4px;

  .mask-text {
    font-size: 14px;
    color: #666;
    font-weight: 500;
  }
}

.refresh-btn {
  display: flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  font-weight: 600;
  font-size: 12px;
  color: #1f5fff;
  margin-bottom: 15px;
}

.payment-instructions {
  font-size: 14px;
  color: #666;
  line-height: 1.5;
}

.agreement-link {
  color: #1f5fff;
}

.agreement-content {
  position: relative;
  height: 65vh;
}

.agreement-webview {
  display: flex;
  width: 100%;
  height: 100%;
}

.agreement-status {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  background: #fff;
  color: #666;
}

.vip-main {
  display: flex;
  .left {
    flex: 1;
    margin-right: 20px;
  }
}

.mask {
  position: fixed;
  inset: 0;
  background-color: rgba(51, 51, 51, 0.3);
  z-index: 99;
}

.vip-active {
  background: url('@/assets/view/vip-active.png');
  background-size: 100% 100%;
  box-shadow: inset 0 0 0 2px #1f5fff;

  .card-title,
  .current-price {
    color: #1f5fff;
  }
}

.vip-active2 {
  background: url('@/assets/view/vip-active2.png');
  background-size: 100% 100%;
  box-shadow: inset 0 0 0 2px #1f5fff;

  .header,
  .body .body-item {
    color: #1f5fff;
  }
}

.vip-loading {
  width: 100%;
  height: 100%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  align-items: center;
  font-size: 20px;
}

.rotate {
  transform: rotate(360deg);
  transition: all 1s ease;
}
</style>
