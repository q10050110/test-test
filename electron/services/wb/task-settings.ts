import {
  pricingForForm,
  pricingForDialog,
  pricingPayload,
  type PricingSettings,
} from '../collection/pricing-settings.js'

export const wbPricingForForm = (task: PricingSettings) =>
  pricingForForm({ ...task, platform: 'WB' })
export const wbPricingForDialog = (task: PricingSettings) =>
  pricingForDialog({ ...task, platform: 'WB' })
export const wbPricingPayload = (task: PricingSettings) =>
  pricingPayload({ ...task, platform: 'WB' })
