# WB 采集客户端与服务端联调约定

参考原型：<https://test-plus.shopbang.cn/prototype-web/#/prototypes/wb-auto-selection?platform=wb>

客户端已接入平台切换、任务表单、WB 列表卡片采集、滚动与显式下一页、商品去重、1688 图搜、筛选和现有任务生命周期。创建、查询、利润率区间和 WB 物流已按提供的接口约定接入；其余平台分支仍需与服务端联调确认。当前只做本地模拟与回归验证，未执行真实保存或上架。

WB 数据结构参考本地插件 `chrome-v3/src/content-scripts/wb/utils/common.js` 的 `getWbExportListRow`、`loadWbExportSpus`、`formatWbExportSpuRow`、`loadWbListSkus`、`dataFormatToApi`。保存按插件采集格式，立即上架按插件一键上架格式；WB 数据直接传对象和数组，不压缩。接口响应异常不再触发自动会话刷新。

## SPU 采集和风控恢复

首屏及后续分页先检测“Подозрительная активность / Новая попытка через”风控页面。HTTP 错误状态下仍保留网站返回的页面，读取倒计时并在任务状态显示“等待 WB 页面重试（N秒）”；等待网站自己自动重试，期间不主动刷新、不触发 token 刷新、不发采集请求。等待最长 3 分钟，正常页面恢复后继续；持续受限则明确报错。页面自动导航造成的短暂框架销毁按加载中处理，不能把风控页解析成空列表并完成任务。

WB 窗口在首次导航之前配置 User-Agent：保留当前内置 Chromium 和操作系统的真实版本，仅移除 Electron 和应用名称附加的产品标识。Session 和已创建的 WebContents 同时配置，因为 Session 的设置不会作用于现有页面；后续请求窗口使用相同配置。该设置仅作用于 WB，不修改全应用默认值，也不清理现有 Cookie。启动时记录不含 Cookie/风控 ID 的浏览器版本信息，方便与普通 Chrome 对比。

这个兼容调整针对“同网络 Chrome 正常、Electron 客户端持续受限”的差异，不能单凭本地测试认定它就是 WB 风控的原因或保证网站放行；实际效果需重启主进程后验证。

请求窗口使用同一套页面等待逻辑，页面准备时间与接口的 12 秒网络时限分开计算；首屏倒计时不会引发额外的接口网络重试。取消任务会立即结束页面等待、释放计时器和窗口。改动涉及 Electron 主进程，运行中的客户端需要重启才能使用该逻辑。

列表卡片中的 `id` 是 SKU ID。客户端先读取 `card.json`，以 `imt_id` 识别 SPU，递归展开 `colors`（去重并排除其他 SPU），再按每批最多 1000 个 ID 调用 WB 原生批量详情。只有有价格且有库存的尺寸进入 SKU 明细；缺失详情的 SKU 写入 `missing_sku_ids`。任务发现数、处理中数、保存目标均按 SPU 计数，不能按颜色或 SKU 数量增加。同一个 SPU 在不同分页以不同 SKU 出现时也只交付一次。

公共 `basket-xx.wbcontent.net` 的 `card.json` 使用 WB Session 的 `fetch`（Chromium 网络栈）读取，设置 `credentials: 'omit'`，与插件不附带跨域 Cookie 的请求保持一致；不依赖隐藏首页，也不经过原站页面的 fetch 包装器。404 作为缺失商品卡片处理；HTTP 错误或无效内容明确报出接口地址，不触发站内会话刷新。网络失败和超时记录请求地址及可取得的底层错误，支持取消及最后一个任务释放时中止。

`card.json` 只按商品 SKU ID 计算篮子分片并拼接为 `https://basket-xx.wbcontent.net/vol.../part.../{sku}/info/ru/card.json`，不从商品链接或列表图片地址推导。相同 SKU 的卡片请求地址固定；请求窗口不再对内部生成的地址做额外的域名白名单校验。

WB 原生 SKU 详情仍在独立 WB Session 的页面内执行，保留原站 Cookie，附带同一页面的 `wbx__sessionID` 作为 `Deviceid`。相同 Session 的任务共用请求窗口。站内接口出现 401/403/429、200 HTML 或缺少有效 `products` 时，直接返回包含 URL、HTTP 状态及内容类型的请求错误，不推断为风控，不刷新会话或重放该请求，也不锁住同一 Session 的后续请求。408、5xx 和网络异常仍最多重试两次，使用递增等待且支持取消。

已移除自动会话恢复及相关 token 脚本。风控仅由页面的明确文案、倒计时或可见验证码识别，等待网站恢复；页面风控等待超时会终止任务。最后一个任务释放后关闭请求窗口。

## SPU 采集内存结构

| 字段 | 含义 |
| --- | --- |
| `id`, `spuId` | 代表 SKU ID、SPU 的 `imt_id` 字符串；按 `spuId` 去重 |
| `category`, `name`, `nameZh` | 商品类目、原文名称、中文名称 |
| `url`, `image`, `brand` | 商品链接、图片和品牌 |
| `price`, `rating`, `ratingCount` | 卢布价格、评分、评论数 |
| `weight`, `length`, `width`, `height` | 包装重量 kg、长宽高 cm |
| `sales`, `gmv`, `salesDynamics` | 可选销量、销售额、销售动态；未获取时留空 |
| `skuCount`, `missingSkuCount` | 可导出 SKU 数、缺失 SKU 明细数 |
| `formData` | 未压缩的 WB 原始 SPU 对象，保留同 SPU 的 `goods_arr`；旧本地结果的压缩串仍可读取 |

内存 `formData` 为 `{collect_type:'WB',collect_url,currency_code:'RUB',imt_id,goods_arr,missing_sku_ids?}`。每个 `goods_arr` 元素保留 `goods_id/nm_id/imt_id/subject_id/subject_root_id/name/description/brand_name/images/video/colors/options/sizes_table/price/origin_price/new_origin_price/dimensions/weight/goods_source_url`。颜色明细和包装单位沿用插件；保存请求会将其转换为下述采集格式。

## 任务归属

创建、编辑及分页查询请求显式传入 `platform: 'OZON' | 'WB'`。历史任务缺省归属 OZON，WB 必须持久化并在列表、详情、编辑、复制、状态更新中原样返回。任务 ID 必须跨平台唯一，客户端继续共用现有任务管理器和全局并发名额。

现有 `/api/auto/autoTask/{createTask,editTask,getTaskList,getTaskById,copyTask}` 路由不变。`getTaskList` 请求增加 `platform`，服务端必须先按平台筛选再分页，并返回该平台的 `total`。OZON 查询要包含没有 `platform` 的历史任务。客户端会隐藏异平台行以避免误操作；服务端未实现平台分页前，不能依赖 WB 列表总数。

## WB 任务字段

| 字段 | 约定 |
| --- | --- |
| `platform` | 固定 `WB` |
| `targetUrl` | HTTPS 链接的域名为 `www.wildberries.ru` 即可，不限制路径、页面类型或搜索参数，兼容中文及编码搜索词 |
| `targetCount` | 空或 0 表示不限，正整数表示实际新增保存的 SPU 目标数 |
| `isUseCategorySelect`, `aiSelectType`, `expendType` | 分别固定为 `1`, `1`, `false`；不走 OZON 热销分类、AI 与跟卖扩展流程 |
| `basePriceType` | 售价模式 WB 固定 `originSale`；OZON 可选 `originSale` / `followMin`。按利润率定价时清空为 `null` |
| `rejustType`, `rejustValue` | 售价调整单位 `fixed`（人民币）/ `precent`（百分比，沿用历史拼写）；带符号调整值，正数加价、负数减价，留空提交 `0` |
| `profitMin`, `profitMax` | 新表单两种定价模式均清空为 `null`；仅历史筛选任务运行时继续使用区间 |
| `pricingMode` | 当前表单提供 `price`（按原商品售价定价）/ `preset`（按利润率定价）；历史 `filter` 任务在未编辑前仍按区间筛选 |
| `myProfitPercent` | `preset` 模式预设利润率，单位 %；与其他费用之和需小于 100 |
| `internalExpress`, `rubExpressPrice`, `elsePercent` | WB 物流的 `_id`、国内运费（人民币）、其他费用比例（%） |
| `sourceType` | 字符串 `0` 综合、`1` 价格最低、`2` 销量最高 |
| `sourceService` | 多选字符串数组：`dropshipping` 一件代发、`freeShipping` 包邮、`freeReturn` 退货包运费；实际点击 1688 搜索页对应筛选条件，等待页面结果更新后读取商品。已移除 1件代发包邮，旧任务中的该项会在回填、提交及运行时剔除 |
| `salePriceMin/Max` | 价格范围，卢布 |
| `brandType` | `0` 有品牌、`1` 无品牌、`2` 不限 |
| `ratingMin/Max`, `numberOfCommentsMin/Max` | 评分 0～5、评论数量 |
| `weightRangeMin/Max` | 包装重量范围，kg |
| `packageLengthMin/Max`, `packageWidthMin/Max`, `packageHeightMin/Max` | 包装长宽高范围，cm |
| `isUseAutoUpGoods`, `client_id`, `warehouse_id`, `stock`, `upDataConfigId` | 自动上架开关、单店铺配置或上架配置 ID，沿用现有字段，只允许选择 WB 店铺与配置。单店铺模式开启自动上架时店铺必选，仓库和库存选填 |

WB 按原型显示内测免费，客户端不执行 OZON 会员与日选品额度的前置检查。服务端须自行实现 WB 的实际授权与额度策略。

编辑时切换定价模式或上架方式，客户端会将不再生效的利润率、店铺、仓库、库存或配置 ID 显式提交为 `null`，服务端必须清空对应旧值，不能忽略这些字段而保留过期配置。

OZON 与 WB 共用商品定价和 1688 货源表单：按原商品售价定价接回原新版的 `basePriceType/rejustType/rejustValue` 字段，支持加价、减价和人民币/百分比调整，并展示实时价格示例。WB 没有定价基准下拉选择，固定原商品售价；OZON 可选商品售价或跟卖最低价。按利润率定价使用必填 `myProfitPercent`，允许 0；国际物流在所有模式下必填。OZON 按利润率定价使用 `goodsFilter`，售价定价使用 `goodsFilter2`；WB 两种模式均使用 `goodsFilter2`。不提交 `upMode`，仅兼容读取旧任务的新版模式。历史利润率区间任务未编辑时继续原有筛选；进入新表单编辑时使用当前两种选项。两平台的任务名称均有 40 字上限和字数计数器。

两平台统一将 `sourceService` 传给 1688 图搜窗口。先应用所选综合/价格/销量优先方式并等待结果，再在用户提供的 DOM 中，通过 `[class*="bottomFilterOption"]` 容器的 `textContent` 精确匹配服务名称，点击整项控件；识别已有勾选状态，已选项不重复切换，同时清除三项中任务未勾选的遗留条件。逐项确认全部服务状态和结果就绪后读取首个非广告商品，之后不再点击排序，避免排序刷新重置服务勾选。优先方式与服务条件同时生效。商品卡片不需要展示服务文字，不再根据卡片中的服务字样过滤。找不到勾选控件、点击未生效、条件互相取消或筛选结果为空时明确失败；取消任务时回收窗口、计时器和监听器。OZON 详情处理完成后也校验实际利润率区间；设有限制而缺少有效利润率时不保存。

WB 国际物流使用 `POST /api/other/pricer/getWbLogistics`，解析服务端 `{code:0,data:[{_id,name,...}],message}`，下拉显示 `name`、值为 `_id`。OZON 继续使用 `/api/auto/other/getLogisticsSimple`。切换平台立即清空物流选项并重新加载，过期响应不能覆盖当前平台选项；主进程沿用既有物流 IPC 的 `code:400` 成功约定。

创建/编辑请求只使用单数字段 `sourceService`，统一提交数组，例如 `{"sourceService":["dropshipping","freeReturn"]}`。未勾选传 `[]` 以清空旧条件。列表/详情回填兼容数组、单个字符串、逗号分隔字符串和 JSON 数组字符串；历史 `sourceServices` 只读兼容，重新保存时转为 `sourceService`，不再提交旧字段。新字段存在时优先使用，空数组、null 或空字符串不会回退到历史勾选项。

## 筛选与保存

OZON 预设利润率调用 `POST /api/auto/filterGoods/goodsFilter`，筛选利润率调用 `POST /api/auto/filterGoods/goodsFilter2`；WB 两种模式均调用 `goodsFilter2`，不按 `upMode` 分支。定价模式仅用于客户端选路，请求顶层仍为 `taskId/reqDatas`。WB 请求示例：

```json
{
  "taskId": "wb-task-id",
  "reqDatas": [{
    "id": "12345678",
    "spuId": "90001",
    "platform": "WB",
    "url": "https://www.wildberries.ru/catalog/12345678/detail.aspx",
    "name": "商品原名",
    "image": "https://example.com/image.webp",
    "price": 1299,
    "rating": 4.8,
    "ratingCount": 120,
    "skuCount": 2,
    "missingSkuCount": 0,
    "formData": {"collect_type":"WB","imt_id":"90001","goods_arr":[]},
    "skus": [],
    "1688link": "https://detail.1688.com/offer/12345678.html",
    "sourcePrice": 12.5
  }]
}
```

服务端根据 `taskId` 对应的任务平台分派 WB 的商品详情、佣金、物流与定价逻辑，不能将 WB 商品 ID 送到 OZON。详情请求顶层为 `taskId/reqDatas`；WB 为每个商品补充 `reqDatas[i].skus = reqDatas[i].formData.goods_arr`，直接传原始 SKU 数组，包含 `options/dimensions/sizes_table` 等完整字段，不压缩、不按 SPU 展平合并。示例中的空数组仅为结构占位。旧本地压缩明细读取后也以数组传入 `skus`；缺少有效 `goods_arr` 时在请求前明确失败。OZON 入参不增加此字段。任务持久化字段是定价与条件的依据。返回格式沿用 `{code:0,data:[商品],message:''}`；被过滤返回空数组，真实错误返回非零 code。

客户端已从 WB 取得 SPU/SKU 明细和包装信息。返回商品须保留 `id/spuId/formData`（此处为未压缩的原始 SPU 对象），补齐 `myActualProfitPercent`（%）和 `resMoney`（沿用现有人民币售价换算输入）。中文名保存在 `nameZh`。客户端校验包装及利润率范围；有条件而缺少对应数值时不保存。未设置的字段不参与筛选。

筛选利润率模式在调用商品保存接口前校验当前商品的实际利润率。WB 若返回逐 SKU 的 `skus`，按列表商品 `id` 与 `goods_id/nm_id/nmID/id` 匹配当前 SKU，使用该 SKU 的 `myActualProfitPercent` 判断；不能用其他颜色或外层汇总利润代替。列表 SKU 符合区间时保留整个 SPU 的全部 SKU，其他颜色不再逐个剔除；不符合、缺少该 SKU 或缺少有效利润时不调用保存接口。旧响应未提供逐 SKU 数组时兼容外层当前商品利润。预设利润率模式不执行区间筛选。

保存继续调用 `POST /api/goods/autoTask/saveAutoPickRecords`，以 `taskId` 关联任务平台。服务端需保留上述 WB 字段，按 `taskId + spuId` 去重，每次请求保存一个 SPU，返回 `{code:0,data:{newCount:1}}`。重复 SPU 新增为 0 不计入目标。客户端每个保存成功的 SPU 至多累计 1，不按返回的 SKU 数量累加。

保存请求仍为 `{taskId,datas}`。WB 在实际发送前转换为 ERP 选品记录兼容格式，补充以下字段：

| 采集字段 | ERP 保存字段 |
| --- | --- |
| `url` | `link` |
| `image` | `cover`、`cover3` |
| `name` | `nameLabel` |
| `nameZh` | `chineseName` |
| `category` | `category3` |
| `id` | `sku` |
| `ratingCount` | `reviewCountLabel` |
| `length/width/height`（cm） | 同名字段乘 10，保存为 mm |
| `weight`（kg） | 同名字段乘 1000，保存为 g |

保存时调用 `POST /api/goods/batchUpGoods/wb/getAttrBySubjectID`，请求 `{subjectID: 当前SKU.subject_id}`。按照类目字典将 `options` 的属性名称转换为 `charcID`：相同属性放入保存记录的 `formData` 公共属性对象，差异属性放入各条 `skus`；非首个 SKU 独有的属性也保留。数值属性为 number，文本属性按分号分成数组。公共标题、描述及相同包装尺寸上移至 `formData`。无论尺寸是否相同，每个 SKU 仍显式携带厘米单位的 `length/width/height`，从原始 `dimensions` 写入，避免 ERP 按厘米显示时误用外层的毫米值。合并筛选响应时以采集到的 `dimensions/weight`（cm/kg）为准；`origin_data.skus` 同步保留。`skus` 包含 `primary_image/images/goods_id/nmID/sizes_table/video?/weight/origin_price/create_sku_id`，直接传数组。

`goodsFilter2` 返回的 SPU 外层业务字段通过合并原样进入保存请求。逐 SKU 结果先按 `goods_id/nm_id/nmID/id` 匹配原始 `formData.goods_arr` 后合并，不按数组下标匹配，也不将 SPU 的代表售价复制给其他 SKU。保存封装保留 SKU 的全部业务字段，包括 `resMoney/estimateMoney/estimateMoneyRub/myProfit/myActualProfitPercent/logisticsMoney/fbsPrice/fbsPercent`、成本/汇率、`calcError/commissionMatched/commissionError/isBad` 及后续新增字段；`0/null/false` 不被清空。原始 `options/dimensions` 也保留在各条 `skus` 中，`origin_data.skus` 同步记录独立快照。只拆分图片字段及上移公共标题/描述，不再用固定 SKU 字段列表丢弃计算结果。接口未返回某 SKU 的计算值时不编造，出现未采集或重复的 SKU ID 时明确失败。

合并之前的选品数据后，每条保存记录包含 `images/goods_source_url/goods_source_remark/goods_purchase_cost/goods_id/skus/collect_type/collect_url/name/formData/origin_data/des/up_price/spb_site`，对应用户提供的采集记录示例。`origin_data` 是独立深拷贝的 `{skus,name,formData,des}`，不会被后续修改污染。主记录没有公共标题时 `name` 为 null，ERP 的 `nameLabel/chineseName` 仍保留代表商品名称。服务端生成的 `_id/user_id/create_time/update_time/expire_time` 不由客户端仿造。

完整保存请求示例见 [wb-save-data.example.json](./wb-save-data.example.json)。`formData`、`skus`、`origin_data` 均为普通对象/数组，不传压缩串和 `compressSkus`。转换仅生成网络请求副本；本地筛选、结果缓存及自动上架对象继续使用原始 WB 数据和 cm/kg，避免重复换算。筛选接口返回空元数据时保留采集值，原始 SPU 标识及包装信息也不被通用筛选返回值覆盖。货源、售价、利润、佣金、物流费用等服务端计算字段原样保留，0 保持为 0，缺失值不伪造为 0。既有 OZON 记录不经过该转换。

本地 `goods-api/service/autoTask/index.js` 的 `saveAutoPickRecords` 使用字段白名单。上述 ERP 展示字段已在其白名单内；`spuId/formData/skus/origin_data/skuCount/missingSkuCount` 以及 WB 采集记录元数据仍需后端显式放行，并按 SPU 去重。客户端完整发送这些字段，但不能保证未更新的服务端会持久化。已保存缺失数据的历史记录不会因客户端更新自动补齐，需要重新采集或由服务端回填。

## 店铺、配置与上架

WB 配置使用 `POST /api/goods/upGoodsConfig/getConfig`，请求 `{platform:'WB',pageNo:1,pageSize:99999999}`；兼容返回 `data` 数组或 `data.data` 数组，对前端统一返回配置列表包装。WB 店铺使用 `POST /api/other/shop/getAllShopList`，请求 `{platform:'WB',nameAndClientId:'',status:null,account_ids:[当前登录用户._id],pageNo:1,pageSize:99999}`，读取 `data.list`。Token 由现有请求拦截器从当前登录状态注入，不使用固定账号或 Token。

服务端已按请求范围筛选时，缺少 `platform/user_id/account_id` 元数据的条目仍可显示；明确标注异平台或异账号的条目排除。未登录不发无账号范围的 WB 查询，格式异常明确返回失败。前端重新加载时清空旧选项，过期响应不能覆盖当前平台数据；WB 查询失败清空对应运行时缓存，避免自动上架继续使用旧选择数据。OZON 店铺保留 `/api/other/shop/getShopList`，配置保留既有请求参数。

WB 采集窗口使用独立 `persist:wb-collection` 会话。ERP 跳转根据平台指向 `test-wb.shopbang.cn` / `wb.shopbang.cn`。

店铺列表沿用客户端规范：`client_id`、`shop_name`、`currency_code` 和 `warehouse: [{warehouse_id,name}]`。客户端兼容 WB 仓库的 `id`、`warehouseId`，选择首个非空 ID 映射到 `warehouse_id`。管理列表只有名称而没有可用仓库 ID 时，从 `/api/other/shop/getShopList` 补齐同平台、同账号、同店铺的真实仓库，避免直接过滤后丢失选项；店铺与仓库 ID 比较兼容字符串和数字。不使用名称或下标伪造 ID，避免空值匹配到第一个仓库。未选仓库或库存时，创建、编辑明确传 `null` 清空旧值；编辑回填不默认选择仓库。实际上架时空的仓库、库存字段省略。

WB 上架由独立的 `wb/upload.services.ts` 处理，对齐插件 `wb/components/batchUpGoods.vue` 的 SPU 循环：一个 SPU 一次请求，`goods` 只包含该 SPU 的完整 SKU 数组，不能跨 SPU 拼批或按 100 个 SKU 截断。接口为 `POST /api/goods/batchUpGoods/wb/batchWBCreateGoods`，不压缩，`is_compress:false`；逐 SKU 合并 filter2 定价，保留原始 `options/dimensions/sizes_table`，使用 `warehouseId` 字段。上架配置模式传 `upDataConfigId`、`client_id:-1`；单店铺仓库和库存选填。失败或取消停止后续 SPU 提交。OZON 仍单独压缩后每 100 个商品提交。真实商品定价和上架须待 WB 筛选返回字段与该接口联调后验证。客户端不会在本地模拟测试中调用真实上架接口。

选择上架配置后，配置中的有效 `dimensions.length/width/height`（cm）会覆盖本次上架的所有 SPU、所有 SKU 对应尺寸。例如 `{length:11,width:11,height:11}` 会让每个提交的 SKU 使用 `11 × 11 × 11 cm`。只设置部分尺寸时保留其余原值；空、非正或非数值配置不覆盖。覆盖仅作用于上架请求副本，不修改采集、筛选或选品记录的原始尺寸。

## 验证与限制

逐 SKU 关联与去重优先使用 `nm_id/nmID`，再兼容旧记录的 `goods_id/id`。当前 `goods_id` 可保存 SPU 的 `imt_id`，同 SPU 的多个颜色共用该值时不能据此判为重复 SKU；不同 `nm_id` 的独立价格和利润仍分别保留。只有真正重复的 SKU 身份才拒绝保存当前商品。

任务列表的“最近执行”只展示服务端 `lastRunningTime`。本地实时任务快照不包含该字段，进度和状态事件也不更新它。任务启动的 running 状态成功同步至服务端后，单独调用 `getTaskById` 读取时间，再通过 `task-execution-time-update` 只更新对应行的时间字段，不刷新任务列表；未显示的任务或其他平台事件忽略。原有状态筛选刷新逻辑独立保留。

WB 滚动仍可推进时不会因为连续十次没有新 SPU 而结束；触底后解析到新卡片会重置连续触底次数。

WB 商品卡片请求失败（例如 `net::ERR_QUIC_PROTOCOL_ERROR`）记录单品失败并跳过，其他商品继续采集、筛选和保存。颜色 SKU 请求失败时保留同 SPU 的成功 SKU，并在 `missing_sku_ids` 中记录缺失项。批量 SKU 详情请求失败后逐个获取，单个 SPU 数据解析失败也不会中断其余 SPU。保存队列同样隔离 WB 单品失败：重复或未知 SKU、属性封装异常、单商品保存异常只标记该 SPU 失败，不计入保存数量、不加入自动上架集合，不中止其他 SPU 或后续分页。重复 SKU 继续严格拒绝，不任意选取一条覆盖。额度不足、取消任务、关闭窗口以及明确的页面风控等待超时仍会终止任务。

`npm run test:collection` 覆盖 WB URL 校验、金额与评分解析、去重、取消、无 OZON 跟卖请求、货源服务、包装/利润率筛选与生命周期。`npm run type-check` 和 Electron TypeScript 检查验证类型。

WB 页面采集基于列表 DOM 卡片，尚未在真实 WB 登录会话中验证。页面结构变化可能需要调整选择器。无价格或无可用图片的卡片不进入图搜；连续三次触底且没有新列表卡片时收尾，停止原因并不表示已经按网站总数核验店铺全量商品。页面登录或验证未完成会超时并在任务中报错，不会绕过验证。服务端实现后仍需验证真实类目、店铺、搜索分页、筛选定价、记录保存、自动上架及多平台并行运行。
