<script setup>
import WorkshopProductOverview from './WorkshopProductOverview.vue'
import { consumptionDifference, workshopPrintHtml } from '../calculation/workshopDocument.js'
import ProductTracking from './ProductTracking.vue'
import { branchDimensions, historyActualLabel } from '../calculation/workshopHistory.js'
import ProductRework from './ProductRework.vue'
import MeasurementResult from './MeasurementResult.vue'
import { measurementRequest, measurementStale, applyMeasurement } from '../calculation/measurement.js'
import { computed, onMounted, ref, watch } from 'vue'
import { productWorkshop } from '../services/production.js'
import { productStates, productEditable, productActions, correctionPayload, productDraft, draftKey } from '../calculation/workshop.js'
const props = defineProps({ session: { type: Object, required: true }, orderNo: { type: Number, required: true }, orderHeader: { type: Object, default: () => ({}) } })
const emit = defineEmits(['changed', 'dirty', 'busy'])
const view = ref(null), products = ref([]), baselines = ref({}), working = ref(false), error = ref(''), message = ref('')
const measurements = ref({}), stoppedMaterialDrafts = ref({}), stopFinanceOptions = ref({}), stopFinanceDrafts = ref({})
const activeProductId = ref(null)
const reworkDirty = ref({}), childBusy = ref({})
const busy = computed(() => working.value || Object.values(childBusy.value).some(Boolean))
const changed = p => draftKey(p) !== baselines.value[p.id]
const dirty = computed(() => products.value.some(changed) || Object.values(reworkDirty.value).some(Boolean))
const completed = computed(() => products.value.filter(p => p.confirmed).length)
const activeProducts = computed(() => activeProductId.value == null ? products.value.slice(0, 1) : products.value.filter(product => product.id === activeProductId.value))
const productNumber = product => products.value.findIndex(item => item.id === product.id) + 1
const units = { METER: 'м', SQUARE_METER: 'м²', PIECE: 'шт' }
const date = value => value ? String(value).replace('T', ' ').slice(0, 19) : '—'
const actions = { REWORK_OPEN: 'Відкрито доопрацювання', REWORK_SAVE: 'Збережено додаткові витрати', REWORK_COMPLETE: 'Завершено доопрацювання', CORRECTION: 'Збережено обмір і витрати', COMPLETE: 'Підтверджено завершення', STATE_ACCEPTED: 'Прийнято від філії', STATE_IN_PROGRESS: 'В роботі', STATE_PAUSED: 'Призупинено', STATE_STOPPED: 'Виконання припинено', MATERIAL_SETTLEMENT: 'Врегульовано матеріали' }
watch(dirty, value => emit('dirty', value))
watch(busy, value => emit('busy', value), { flush: 'sync' })
function accept(data) {
  reworkDirty.value = {}
  measurements.value = {}
  stoppedMaterialDrafts.value = {}
  stopFinanceOptions.value = {}
  stopFinanceDrafts.value = {}
  view.value = data
  products.value = data.products.map(productDraft)
  baselines.value = Object.fromEntries(products.value.map(p => [p.id, draftKey(p)]))
  if (!products.value.some(product => product.id === activeProductId.value)) activeProductId.value = products.value[0]?.id ?? null
  emit('changed', data)
}
async function run(task) {
  if (busy.value) return
  working.value = true; error.value = ''; message.value = ''
  try { await task() } catch (e) { error.value = e.message } finally { working.value = false }
}
function reload() {
  if (dirty.value && !window.confirm('Відкинути незбережені зміни та оновити картку?')) return
  return run(async () => accept(await productWorkshop(props.session.token, props.orderNo)))
}
function othersDirty(p) { return products.value.some(other => other.id !== p.id && (changed(other) || reworkDirty.value[other.id])) }
function save(p) {
  if (othersDirty(p)) { error.value = 'Завершіть редагування одного виробу перед зміною іншого.'; return }
  return run(async () => {
    if (measurementStale(measurements.value[p.id], p)) throw new Error('Обмір змінено. Перерахуйте витрати перед збереженням.')
    const payload = correctionPayload(view.value, p)
    accept(await productWorkshop(props.session.token, props.orderNo, `/${p.id}`, 'PUT', payload))
    message.value = 'Обмір, розміри позицій і витрати збережено; резерв матеріалів оновлено. Списання — при завершенні виробу.'
  })
}
function transition(p, state) {
  let note = null
  if (state === 'STOPPED') {
    note = window.prompt('Причина припинення виконання виробу:')
    if (!note?.trim()) return
    if (!window.confirm('Припинити саме цей виріб? Інші вироби цього замовлення продовжать роботу.')) return
  } else if (state === 'PAUSED' || p.state === 'PAUSED') {
    note = window.prompt('Причина призупинення або відновлення роботи:')
    if (!note?.trim()) return
  }
  return run(async () => accept(await productWorkshop(props.session.token, props.orderNo, `/${p.id}/state`, 'POST', { expectedRevision: view.value.revision, state, note })))
}
function stopOrder() {
  const note = window.prompt('Причина припинення всього замовлення:')
  if (!note?.trim()) return
  if (!window.confirm('Припинити всі незавершені вироби цього замовлення? Уже завершені вироби залишаться без змін.')) return
  return run(async () => {
    accept(await productWorkshop(props.session.token, props.orderNo, '/stop', 'POST', {
      expectedRevision: view.value.revision, note: note.trim(),
    }))
    message.value = 'Усі незавершені вироби замовлення припинено. Для кожного окремо потрібно врегулювати матеріали.'
  })
}
function stopMaterialDraft(p) {
  if (stoppedMaterialDrafts.value[p.id]) return stoppedMaterialDrafts.value[p.id]
  const grouped = new Map()
  for (const line of p.lines.filter(item => item.material)) {
    if (!grouped.has(line.partNo)) grouped.set(line.partNo, {
      partNo: line.partNo, description: line.description, unit: line.unit,
      taken: '0', used: '0', returned: '0', scrapped: '0', note: '',
    })
  }
  stoppedMaterialDrafts.value[p.id] = [...grouped.values()]
  return stoppedMaterialDrafts.value[p.id]
}
function saveStoppedMaterials(p) {
  const lines = stopMaterialDraft(p).map(line => ({
    partNo: Number(line.partNo), taken: Number(line.taken), used: Number(line.used),
    returned: Number(line.returned), scrapped: Number(line.scrapped), note: line.note || '',
  }))
  for (const line of lines) {
    if (![line.taken, line.used, line.returned, line.scrapped].every(value => Number.isFinite(value) && value >= 0))
      { error.value = 'Кількості матеріалів мають бути невід’ємними числами.'; return }
    if (Math.abs(line.taken - line.used - line.returned - line.scrapped) > 0.0000001)
      { error.value = `Для матеріалу ${line.partNo}: узяте має дорівнювати використаному + повернутому + списаному.`; return }
  }
  return run(async () => {
    accept(await productWorkshop(props.session.token, props.orderNo, `/${p.id}/stop/materials`, 'POST', {
      expectedRevision: view.value.revision, lines,
    }))
    delete stoppedMaterialDrafts.value[p.id]
    message.value = 'Матеріали врегульовано. Невикористаний придатний залишок не оприбутковувався повторно.'
  })
}

function prepareStopFinanceDraft(p, data) {
  stopFinanceOptions.value[p.id] = data
  const source = data.sources?.[0]
  if (source) stopFinanceDrafts.value[p.id] = {
    sourceTransactionId: String(source.sourceTransactionId),
    decision: source.sourceType === 'ADVANCE' ? 'KEEP_ADVANCE' : 'KEEP_PAYMENT',
    amount: String(source.maxSettlementAmount), reasonCode: 'COMPANY_FAULT',
    paymentInstrument: source.paymentInstrument || '',
    refundCashAccountId: String((['BRANCH_CASH', 'CENTRAL_CASH'].includes(source.accountKind) ? data.cashRefundAccounts : data.nonCashRefundAccounts)?.[0]?.id || ''),
    note: '',
  }
  else if (data.canRecordNoPayment) stopFinanceDrafts.value[p.id] = {
    sourceTransactionId: '', decision: 'NO_PAYMENT', amount: '0',
    reasonCode: 'COMPANY_FAULT', paymentInstrument: '', refundCashAccountId: '', note: '',
  }
  else delete stopFinanceDrafts.value[p.id]
}
function loadStopFinance(p) {
  return run(async () => prepareStopFinanceDraft(p, await productWorkshop(props.session.token, props.orderNo, `/${p.id}/stop/finance-options`)))
}
function stopFinanceSources(p) { return (stopFinanceOptions.value[p.id]?.sources || []).filter(x => Number(x.maxSettlementAmount) > 0) }
function stopRefundIsCash(p) { return ['BRANCH_CASH', 'CENTRAL_CASH'].includes(selectedStopFinanceSource(p)?.accountKind) }
function stopRefundAccounts(p) {
  const o = stopFinanceOptions.value[p.id]
  return stopRefundIsCash(p) ? (o?.cashRefundAccounts || []) : (o?.nonCashRefundAccounts || [])
}
function selectedStopFinanceSource(p) {
  return stopFinanceOptions.value[p.id]?.sources?.find(x => String(x.sourceTransactionId) === String(stopFinanceDrafts.value[p.id]?.sourceTransactionId))
}
function financePrroStatusLabel(status) {
  return ({ NOT_REQUIRED: 'ПРРО не потрібен', PENDING: 'Очікує фіскалізації', FISCALIZED: 'Фіскалізовано', REJECTED: 'Відхилено ДПС', UNKNOWN_RESULT: 'Потрібна звірка з ДПС' })[status] || status
}
function selectedStopFinanceRequiresPrro(p) {
  const source = selectedStopFinanceSource(p), draft = stopFinanceDrafts.value[p.id]
  if (!source) return false
  return source.requiresPaymentInstrument ? true : !!source.requiresPrro
}
function resetStopFinanceInstrument(p) {
  const source = selectedStopFinanceSource(p), draft = stopFinanceDrafts.value[p.id]
  if (!draft) return
  draft.decision = source?.sourceType === 'ADVANCE' ? 'KEEP_ADVANCE' : 'KEEP_PAYMENT'
  draft.amount = String(source?.maxSettlementAmount ?? '0')
  draft.paymentInstrument = source?.paymentInstrument || ''
  const accounts = ['BRANCH_CASH', 'CENTRAL_CASH'].includes(source?.accountKind) ? stopFinanceOptions.value[p.id]?.cashRefundAccounts : stopFinanceOptions.value[p.id]?.nonCashRefundAccounts
  draft.refundCashAccountId = String(accounts?.[0]?.id || '')
}
function saveStoppedFinance(p) {
  const draft = stopFinanceDrafts.value[p.id], source = selectedStopFinanceSource(p)
  const noPayment = draft?.decision === 'NO_PAYMENT', amount = Number(draft?.amount)
  const requiresPrro = selectedStopFinanceRequiresPrro(p)
  if (noPayment && !stopFinanceOptions.value[p.id]?.canRecordNoPayment) { error.value = 'Не можна підтвердити відсутність надходжень: є джерела або попередні записи.'; return }
  if (!noPayment) {
    if (!source || !Number.isFinite(amount) || amount !== Number(source.maxSettlementAmount)) { error.value = 'Врегулюйте весь залишок обраного джерела.'; return }
    if (source.requiresPaymentInstrument && !draft.paymentInstrument) { error.value = 'Вкажіть фактичний засіб початкової оплати.'; return }
    if (draft.decision === 'REFUND' && !stopRefundAccounts(p).some(x => String(x.id) === String(draft.refundCashAccountId))) { error.value = 'Оберіть рахунок виплати відповідного типу.'; return }
    if (draft.decision === 'REFUND' && requiresPrro && source.originalPrroStatus !== 'FISCALIZED') { error.value = 'Спочатку фіскалізуйте початкове надходження.'; return }
  }
  return run(async () => {
    const data = await productWorkshop(props.session.token, props.orderNo, `/${p.id}/stop/finance`, 'POST', {
      expectedRevision: view.value.revision, sourceTransactionId: noPayment ? null : Number(draft.sourceTransactionId),
      decision: draft.decision, amount: noPayment ? '0.00' : amount.toFixed(2), reasonCode: draft.reasonCode,
      paymentInstrument: source?.requiresPaymentInstrument ? draft.paymentInstrument : null,
      refundCashAccountId: draft.decision === 'REFUND' ? Number(draft.refundCashAccountId) : null, note: draft.note || '',
    })
    accept(data)
    const current = data.products.find(x => x.id === p.id)
    if (current && !current.financialSettled && !noPayment) {
      const options = await productWorkshop(props.session.token, props.orderNo, `/${p.id}/stop/finance-options`)
      prepareStopFinanceDraft(current, options)
      message.value = options.sources?.length ? 'Джерело врегульовано. Опрацюйте наступне надходження.' : 'Очікується підтвердження фіскалізації повернення.'
    } else message.value = noPayment ? 'Зафіксовано відсутність надходжень.' :
      draft.decision === 'KEEP_ADVANCE' ? 'Аванс залишено на балансі клієнта.' :
      draft.decision === 'KEEP_PAYMENT' ? 'Оплату залишено; право клієнта забрати виріб збережено.' :
      requiresPrro ? 'Повернення проведено. Чек повернення потрібно фіскалізувати.' : 'Повернення проведено без ПРРО за початковим способом оплати.'
  })
}
function finish(p) {
  if (!window.confirm('Завершити цей виріб і підтвердити його фактичні витрати? Матеріали буде списано, редагування закриється.')) return
  return run(async () => {
    accept(await productWorkshop(props.session.token, props.orderNo, `/${p.id}/complete`, 'POST', { expectedRevision: view.value.revision }))
    message.value = 'Виріб завершено. Його витрати підтверджені; рахунок оформлюється окремо.'
  })
}
function calculate(p) {
  if (othersDirty(p)) return
  if (!window.confirm('Перерахувати й заповнити витрату та розміри позицій за новим обміром? Поточні ручні значення в таблиці буде замінено розрахунковими.')) return
  return run(async () => {
    const result = await productWorkshop(props.session.token, props.orderNo, `/${p.id}/calculate`, 'POST', measurementRequest(view.value.revision, p))
    measurements.value[p.id] = result
    p.lines = applyMeasurement(p.lines, result)
    message.value = 'Розрахунок заповнив таблицю. Перевірте фактичну витрату та збережіть.'
  })
}
function fill(p) {
  if (busy.value || !productEditable(p, view.value?.canEdit) || othersDirty(p)) return
  const hasActual = value => value !== '' && value != null
  if ((hasActual(p.widthMm) || hasActual(p.heightMm) || p.lines.some(l => [l.actual, l.widthMm, l.heightMm].some(hasActual))) &&
      !window.confirm('Замінити введені фактичні розміри й витрати плановими? Незбережені ручні значення буде замінено.')) return
  return run(async () => {
    const sizes = branchDimensions(p.configuration)
    if (!sizes.length || sizes.some(s => !s.widthMm || !s.heightMm) || sizes.some(s => s.widthMm !== sizes[0].widthMm || s.heightMm !== sizes[0].heightMm))
      throw new Error('Первісні розміри відсутні або відрізняються між складовими. Введіть обмір вручну.')
    if (!p.lines.length || p.lines.some(l => l.planned == null || String(l.planned).trim() === '' || !Number.isFinite(Number(l.planned)) || Number(l.planned) < 0))
      throw new Error('Для частини позицій немає коректної планової витрати. Перевірте склад виробу.')
    const draft = { ...p, widthMm: sizes[0].widthMm, heightMm: sizes[0].heightMm }
    const result = await productWorkshop(props.session.token, props.orderNo, `/${p.id}/calculate`, 'POST', measurementRequest(view.value.revision, draft))
    // Validate every mapping before changing the editable draft. Keep the original saved plan quantities.
    const lines = applyMeasurement(p.lines, result).map(line => ({ ...line, actual: line.planned }))
    p.widthMm = draft.widthMm; p.heightMm = draft.heightMm; p.lines = lines
    if (!p.note?.trim()) p.note = 'Обмір підтвердив розміри філії. Витрати заповнено за первісним планом.'
    delete measurements.value[p.id]
    message.value = 'Планові розміри й витрати перенесено у форму. Перевірте таблицю та натисніть «Зберегти обмір і витрати». Матеріали ще не списано.'
  })
}
async function printDocument(p, mode) {
  if (busy.value || dirty.value) return
  const popup = window.open('', '_blank')
  if (!popup) { error.value = 'Дозвольте відкриття вікна для друку.'; return }
  popup.opener = null; popup.document.body.textContent = 'Формування виробничої картки…'
  await run(async () => {
    try {
      const document = await productWorkshop(props.session.token, props.orderNo, `/${p.id}/document`)
      const html = workshopPrintHtml(document, mode)
      if (!popup.closed) { popup.document.open(); popup.document.write(html); popup.document.close() }
    } catch (e) { if (!popup.closed) popup.close(); throw e }
  })
}
onMounted(reload)
</script>
<template>
  <section class="product-workshop">
    <header><h3>Вироби майстерні</h3><div class="document-actions"><button v-if="view?.canEdit && products.some(p => !p.confirmed && p.state !== 'STOPPED')" type="button" :disabled="busy || dirty" @click="stopOrder">Припинити все замовлення</button><button type="button" :disabled="busy" @click="reload">Оновити</button></div></header>
    <p v-if="error" role="alert">{{ error }}</p><p v-if="message" role="status">{{ message }}</p>
    <template v-if="view">
      <p>Завершено {{ completed }} із {{ products.length }} виробів. Приймання, обмір і завершення ведуться окремо для кожного виробу.</p>
      <section v-if="view.stopRequests?.length" class="stop-request-notices" aria-label="Ініціації припинення">
        <article v-for="request in view.stopRequests" :key="request.id">
          <strong>{{ request.initiator === 'MANAGER' ? 'Менеджер ініціював відмову клієнта' : 'Майстерня ініціювала припинення' }}</strong>
          <span>{{ request.reasonType === 'CLIENT_REFUSAL' ? 'Відмова клієнта' : 'Неможливість виконання підприємством' }}</span>
          <span>{{ request.note || 'Без додаткового коментаря' }}</span>
          <small>{{ request.actor }} · {{ date(request.at) }} · {{ request.status === 'COMPLETED' ? 'Врегульовано' : 'Очікує матеріального та фінансового врегулювання' }}</small>
        </article>
      </section>
      <p v-if="!view.canEdit">Доступний перегляд. Виробничі дії виконує майстер або адміністратор.</p>
      <p v-if="dirty" class="notice">Є незбережені зміни.</p>
      <nav v-if="products.length > 1" class="product-tabs" aria-label="Вироби замовлення"><button v-for="(product, index) in products" :key="product.id" type="button" :class="{ active: activeProductId === product.id, changed: changed(product) }" @click="activeProductId = product.id"><span>Виріб {{ index + 1 }}</span><small>{{ product.name || 'Без назви' }}</small><i v-if="changed(product)" aria-label="Є незбережені зміни"></i></button></nav>
      <article v-for="p in activeProducts" :key="p.id" class="product">
        <header><h4>{{ p.name || `Виріб ${productNumber(p)}` }} · Замовлення № {{ orderNo }}</h4><strong>{{ productStates[p.state] || p.state }}</strong></header>
        <p>Майстер: {{ p.master || 'ще не прийнято' }} · Прийнято: {{ date(p.acceptedAt) }}<span v-if="p.completedAt"> · Завершено: {{ date(p.completedAt) }}</span></p>
        <div class="document-actions"><button type="button" :disabled="busy || dirty" @click="printDocument(p, 'sheet')">Друк робочого листа / PDF</button><button v-if="p.confirmed && p.state === 'COMPLETED' && !p.rework?.active" type="button" :disabled="busy || dirty" @click="printDocument(p, 'label')">Етикетка з QR</button><small>Друк збережених даних. Етикетка — після завершення виробу.</small></div>
        <WorkshopProductOverview :product="p" :header="orderHeader" :dirty="changed(p)" />
        <div class="measurements">
          <label>Обмір роботи без полів паспарту: ширина, мм<input v-model="p.widthMm" type="number" min="0.001" max="999999" step="0.001" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></label>
          <label>Висота роботи без полів паспарту, мм<input v-model="p.heightMm" type="number" min="0.001" max="999999" step="0.001" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></label>
        </div>
        <details class="work-help"><summary>Підказка з обміру та витрати</summary><p>Внесіть обмір, за потреби заповніть витрати за планом або перерахунком, потім перевірте факт і збережіть.</p><p>Погодження ціни виконує менеджер у картці замовлення; майстерня не показує ціни та оплату.</p></details>
        <details v-if="productEditable(p, view.canEdit)" class="advanced-actions"><summary>Заповнити за планом або перерахувати</summary><button type="button" :disabled="busy || othersDirty(p)" @click="calculate(p)">Розрахувати за обміром</button><MeasurementResult :result="measurements[p.id]" :stale="measurementStale(measurements[p.id], p)" /><button v-if="measurements[p.id]" type="button" :disabled="busy || othersDirty(p)" @click="delete measurements[p.id]">Ручна витрата</button><button type="button" :disabled="busy || othersDirty(p)" @click="fill(p)">Заповнити за планом</button></details>
        <h4 class="consumption-title">Матеріали та роботи</h4>
        <div class="table-wrap"><table><thead><tr><th>Матеріал / робота</th><th>План</th><th>Факт</th><th>Відхилення</th><th>Ширина, мм</th><th>Висота, мм</th></tr></thead><tbody>
          <tr v-for="line in p.lines" :key="line.itemNo" :class="{ 'quantity-changed': consumptionDifference(line)?.value }"><td data-label="Матеріал / робота">{{ line.description }}<small>{{ line.material ? 'Матеріал' : 'Робота' }} · {{ units[line.unit] || line.unit }}</small></td><td data-label="План">{{ line.planned ?? '—' }}</td>
            <td data-label="Факт"><input v-model="line.actual" type="number" min="0" :step="line.unit === 'PIECE' ? 1 : 0.000001" :aria-label="`Факт: ${line.description}`" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></td>
            <td data-label="Відхилення">{{ consumptionDifference(line)?.text ?? '—' }}</td><td data-label="Ширина, мм"><input v-model="line.widthMm" type="number" min="0.001" step="0.001" :aria-label="`Ширина: ${line.description}`" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></td>
            <td data-label="Висота, мм"><input v-model="line.heightMm" type="number" min="0.001" step="0.001" :aria-label="`Висота: ${line.description}`" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></td></tr>
        </tbody></table></div>
        <details v-if="!p.rework?.active && p.rework?.reservations?.length"><summary>Потреба й резерв після останнього збереження</summary><p v-for="m in p.rework.reservations" :key="m.partNo">{{ m.description }}: потрібно {{ m.demand }}, зарезервовано {{ m.reserved }}, нестача {{ m.shortage }} {{ units[m.unit] }}<span v-if="!m.stockKnown"> · залишок складу невідомий</span>.</p></details>
        <label class="note">Примітка до обміру / причина коригування<textarea v-model="p.note" rows="2" maxlength="2000" :disabled="busy || !productEditable(p, view.canEdit) || othersDirty(p)"></textarea></label>
        <section v-if="p.state === 'STOPPED' && !p.materialSettled && view.canEdit" class="stop-settlement">
          <h4>Врегулювання матеріалів</h4>
          <p>Вкажіть фактично взяту кількість і розподіліть її між використаним, придатним до повернення та списаним. Резерв не є фактом видачі.</p>
          <div v-for="line in stopMaterialDraft(p)" :key="line.partNo" class="stop-material-row">
            <strong>{{ line.description }} · {{ units[line.unit] || line.unit }}</strong>
            <label>Узято<input v-model="line.taken" type="number" min="0" step="0.000001"></label>
            <label>Використано<input v-model="line.used" type="number" min="0" step="0.000001"></label>
            <label>Повертається<input v-model="line.returned" type="number" min="0" step="0.000001"></label>
            <label>Списати<input v-model="line.scrapped" type="number" min="0" step="0.000001"></label>
            <label class="stop-note">Коментар<input v-model="line.note" maxlength="1000" type="text"></label>
          </div>
          <button type="button" :disabled="busy || dirty" @click="saveStoppedMaterials(p)">Зберегти врегулювання матеріалів</button>
        </section>
        <section v-else-if="p.state === 'STOPPED' && p.materialSettled" class="stop-settlement settled">
          <strong>Матеріали врегульовано.</strong>
          <p v-for="line in p.materialSettlements" :key="line.partNo">{{ line.partNo }}: узято {{ line.taken }}, використано {{ line.used }}, повернуто {{ line.returned }}, списано {{ line.scrapped }}.</p>
          <p>Наступний крок — фінансове врегулювання клієнта.</p>
        </section>

        <section v-if="p.state === 'STOPPED' && p.materialSettled && !p.financialSettled && view.canSettleFinance" class="stop-settlement finance-settlement">
          <h4>Фінансове врегулювання</h4>
          <p>Опрацюйте кожне джерело окремо. Готівка повертається готівкою, безготівкова оплата — безготівково; ПРРО визначається початковою операцією.</p>
          <button v-if="!stopFinanceOptions[p.id]" type="button" :disabled="busy || dirty" @click="loadStopFinance(p)">Завантажити джерела надходжень</button>
          <template v-else-if="stopFinanceDrafts[p.id]">
            <p v-if="stopFinanceSources(p).length">Доступний аванс клієнта: <strong>{{ Number(stopFinanceOptions[p.id].availableAdvance).toFixed(2) }} грн</strong>.</p>
            <label v-if="stopFinanceSources(p).length">Джерело надходження
              <select v-model="stopFinanceDrafts[p.id].sourceTransactionId" @change="resetStopFinanceInstrument(p)">
                <option v-for="source in stopFinanceSources(p)" :key="source.sourceTransactionId" :value="String(source.sourceTransactionId)">
                  {{ source.documentLabel }} · №{{ source.sourceTransactionId }} · {{ source.accountName }} · залишок {{ Number(source.maxSettlementAmount).toFixed(2) }} грн
                </option>
              </select>
            </label>
            <label v-if="selectedStopFinanceSource(p)?.requiresPaymentInstrument">Початковий засіб безготівкової оплати
              <select v-model="stopFinanceDrafts[p.id].paymentInstrument">
                <option value="">Оберіть засіб оплати</option>
                <option value="CARD_POS">Картка через POS</option><option value="INTERNET_ACQUIRING">Інтернет-еквайринг</option><option value="QR_TRANSFER">QR-переказ</option>
              </select>
            </label>
            <label v-if="stopFinanceSources(p).length">Рішення
              <select v-model="stopFinanceDrafts[p.id].decision">
                <option v-if="selectedStopFinanceSource(p)?.sourceType === 'ADVANCE'" value="KEEP_ADVANCE">Залишити аванс на балансі клієнта</option>
                <option v-if="selectedStopFinanceSource(p)?.sourceType !== 'ADVANCE'" value="KEEP_PAYMENT">Залишити оплату; право на виріб за клієнтом</option>
                <option value="REFUND">Повернути це надходження клієнту</option>
              </select>
            </label>
            <p v-if="selectedStopFinanceRequiresPrro(p) && selectedStopFinanceSource(p)?.originalPrroStatus !== 'FISCALIZED'" class="notice">Спочатку потрібно фіскалізувати початкове надходження.</p>
            <p v-if="stopFinanceDrafts[p.id].decision === 'REFUND' && selectedStopFinanceRequiresPrro(p)" class="notice">Після виплати потрібно сформувати й фіскалізувати чек повернення.</p>
            <label v-if="stopFinanceDrafts[p.id].decision === 'REFUND'">Рахунок виплати
              <select v-model="stopFinanceDrafts[p.id].refundCashAccountId"><option value="">Оберіть рахунок виплати</option>
                <option v-for="account in stopRefundAccounts(p)" :key="account.id" :value="String(account.id)">{{ account.name }}</option>
              </select>
              <small>{{ stopRefundIsCash(p) ? 'Готівкове повернення.' : 'Безготівкове повернення.' }}</small>
            </label>
            <label v-if="stopFinanceSources(p).length">Сума, грн
              <input v-model="stopFinanceDrafts[p.id].amount" type="number" min="0.01" step="0.01" :max="selectedStopFinanceSource(p)?.maxSettlementAmount || 0" readonly>
            </label>
            <p v-if="!stopFinanceSources(p).length && stopFinanceOptions[p.id].canRecordNoPayment">Надходжень коштів не знайдено. Можна зафіксувати їх відсутність.</p>
            <p v-else-if="!stopFinanceSources(p).length && stopFinanceOptions[p.id].hasPriorSettlements">Усі джерела опрацьовано. Очікується підтвердження ПРРО для повернення.</p>
            <label>Причина
              <select v-model="stopFinanceDrafts[p.id].reasonCode"><option value="COMPANY_FAULT">Вина підприємства</option><option value="CLIENT_REQUEST">Звернення клієнта</option><option value="OTHER">Інша причина</option></select>
            </label>
            <label>Коментар<input v-model="stopFinanceDrafts[p.id].note" type="text" maxlength="1000"></label>
            <button type="button" :disabled="busy || dirty || (!selectedStopFinanceSource(p) && stopFinanceDrafts[p.id].decision !== 'NO_PAYMENT')" @click="saveStoppedFinance(p)">
              {{ stopFinanceDrafts[p.id].decision === 'NO_PAYMENT' ? 'Підтвердити: коштів не надходило' : stopFinanceDrafts[p.id].decision === 'REFUND' ? 'Повернути це надходження' : stopFinanceDrafts[p.id].decision === 'KEEP_PAYMENT' ? 'Залишити оплату за клієнтом' : 'Залишити аванс клієнта' }}
            </button>
          </template>
          <p v-else-if="stopFinanceOptions[p.id]?.unlinkedAdvanceAllocations > 0" class="notice">Є історичні зарахування авансу без зв'язку з початковим надходженням. Бухгалтер має звірити їх вручну; підтверджувати відсутність платежів або повертати кошти без такої звірки не можна.</p>
          <p v-else-if="stopFinanceOptions[p.id]?.hasPriorSettlements">Усі джерела опрацьовано. Очікується підтвердження фіскалізації повернення.</p>
          <p v-else-if="stopFinanceOptions[p.id]?.hasAnySources" class="notice">Історичні надходження є, але доступний залишок для цього виробу не визначився. Потрібна бухгалтерська звірка; це не можна позначити як «кошти не надходили».</p>
        </section>
        <section v-if="p.state === 'STOPPED' && p.financialSettlements?.length" class="stop-settlement settled">
          <h4>Фінансові рішення за джерелами</h4>
          <div v-for="settlement in p.financialSettlements" :key="settlement.id" class="settlement-source">
            <strong>{{ settlement.decision === 'KEEP_ADVANCE' ? 'Аванс залишено на балансі клієнта.' : settlement.decision === 'KEEP_PAYMENT' ? 'Оплату залишено; право на виріб за клієнтом.' : settlement.decision === 'NO_PAYMENT' ? 'Підтверджено відсутність надходжень.' : 'Повернення коштів проведено.' }}</strong>
            <p v-if="settlement.sourceTransactionId">Джерело: {{ settlement.sourceType === 'ADVANCE' ? 'Аванс' : settlement.sourceType === 'ADVANCE_ALLOCATION' ? 'Зарахований аванс' : 'Оплата рахунку' }} №{{ settlement.sourceTransactionId }}</p>
            <p>Сума: {{ Number(settlement.amount).toFixed(2) }} грн · Причина: {{ settlement.reasonCode }}</p>
            <p v-if="settlement.decision === 'REFUND' && settlement.requiresPrro">Статус ПРРО: {{ financePrroStatusLabel(settlement.prroStatus) }}</p>
            <p v-if="settlement.note">{{ settlement.note }}</p>
          </div>
          <p v-if="!p.financialSettled">Виріб залишатиметься у списку неврегульованих до підтвердження всіх повернень у ПРРО.</p>
        </section>
        <footer v-if="view.canEdit" class="actions">
          <button v-for="[state, label] in productActions(p)" :key="state" type="button" :disabled="busy || dirty" @click="transition(p, state)">{{ label }}</button>
          <button v-if="productEditable(p, view.canEdit)" type="button" :disabled="busy || !changed(p) || othersDirty(p)" @click="save(p)">Зберегти</button>
          <button v-if="p.state === 'IN_PROGRESS' && !p.confirmed && !p.rework?.active" class="primary-action" type="button" :disabled="busy || dirty || !p.widthMm || !p.heightMm || p.lines.some(l => l.actual === '')" @click="finish(p)">Завершити виріб</button>
        </footer>
        <p v-if="p.confirmed"><strong>Виробничі дані зафіксовано.</strong></p>
        <ProductTracking v-if="p.confirmed || p.rework?.active" :key="`${p.id}-${p.revision}`" :session="session" :product-id="p.id" :disabled="busy || dirty" @transferred="reload" />
        <ProductRework :session="session" :order-no="orderNo" :revision="view.revision" :product="p" :can-edit="view.canEdit" :disabled="busy || othersDirty(p) || changed(p)" @updated="accept" @dirty="reworkDirty[p.id] = $event" @busy="childBusy[p.id] = $event" />
        <details><summary>Історія дій ({{ p.events.length }})</summary>
          <p v-if="!p.events.length">Дій у новій майстерні ще немає.</p>
          <ol><li v-for="event in p.events" :key="event.revision"><strong>{{ actions[event.action] || event.action }}</strong> · {{ event.actor }} · {{ date(event.at) }}<p>{{ event.note }}</p>
            <details v-if="event.snapshot?.lines?.length"><summary>План і збережений обмір на момент події</summary>
              <p v-for="(size, si) in branchDimensions(event.snapshot.configuration)" :key="si">Від філії<span v-if="branchDimensions(event.snapshot.configuration).length > 1"> ({{ size.label }})</span>: {{ size.widthMm ?? '—' }} × {{ size.heightMm ?? '—' }} мм · Кількість: {{ size.quantity ?? 'не вказана' }}</p>
              <p v-if="event.snapshot.widthMm != null && event.snapshot.heightMm != null">Обмір майстра: {{ event.snapshot.widthMm }} × {{ event.snapshot.heightMm }} мм</p><p v-else>Обмір майстра на момент цієї події ще не збережений.</p>
              <ul><li v-for="line in event.snapshot.lines" :key="line.itemNo"><strong>{{ line.description }}</strong>: план — {{ line.planned ?? 'не вказано' }} {{ units[line.unit] || line.unit }}; {{ historyActualLabel(event.action) }} — <template v-if="line.actual != null">{{ line.actual }} {{ units[line.unit] || line.unit }}</template><template v-else>ще не внесена</template>.</li></ul>
              <p v-if="event.action === 'COMPLETE'">Матеріали списано при підтвердженні завершення.</p>
              <p v-else-if="!event.action.startsWith('REWORK_')">Збереження обміру та приймання самі по собі не списують матеріали зі складу.</p>
            </details>
            <details v-if="event.snapshot?.additionalLines?.length"><summary>Додаткові витрати на цей момент</summary><ul><li v-for="(line, li) in event.snapshot.additionalLines" :key="li">{{ line.description }}: {{ line.quantity }} {{ units[line.unit] || line.unit }}</li></ul></details>
          </li></ol>
        </details>
      </article>
    </template>
  </section>
</template>
<style scoped>
.branch-dimensions{background:#eef5fa;border:1px solid #cbdde9;border-radius:8px;padding:12px;margin:12px 0}.branch-dimensions p{margin:6px 0}
.product-workshop{font-size:13px}.product-tabs{display:flex;gap:8px;overflow:auto;margin:14px 0}.product-tabs button{position:relative;min-width:145px;text-align:left;background:#f5f7fa;color:#526278}.product-tabs button.active{background:#e7f1f2;border-color:#185c63;color:#163d43}.product-tabs button.changed{border-color:#cf943f}.product-tabs button span,.product-tabs button small{display:block}.product-tabs button small{margin-top:3px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:180px}.product-tabs button i{position:absolute;right:8px;top:8px;width:7px;height:7px;border-radius:50%;background:#cf943f}.product-workshop header,.actions{display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap}.work-help,.advanced-actions{margin:14px 0;padding:10px 12px;border:1px solid #dfe5eb;border-radius:8px;background:#f8fafc}.work-help summary,.advanced-actions summary{cursor:pointer;font-weight:700}.work-help p{margin:8px 0 0}.advanced-actions button{margin:10px 8px 0 0}.actions{position:sticky;bottom:0;z-index:2;background:#fff;border-top:1px solid #dfe5eb;padding:12px;margin:18px -16px -16px}.primary-action{background:#185c63!important;color:#fff}.product{border:1px solid #dfe5eb;border-radius:10px;padding:16px;margin:18px 0}.product h4{margin:0}.product p{line-height:1.6;color:#526278}.measurements{display:flex;gap:12px;flex-wrap:wrap;margin:14px 0}label{display:grid;gap:6px}.note textarea{width:100%;box-sizing:border-box;resize:vertical}input,textarea,button{font:inherit;padding:8px;border:1px solid #cbd5df;border-radius:6px}input{width:105px}button{background:#f5f7fa;cursor:pointer}button:disabled,input:disabled{opacity:.6;cursor:default}.actions{justify-content:flex-start;margin:14px 0}.table-wrap{overflow:auto;margin:14px 0}table{border-collapse:collapse;width:100%}th,td{text-align:left;padding:8px;border-bottom:1px solid #e2e8ee}small{display:block;color:#69798a}details{margin:12px 0}summary{cursor:pointer}pre{white-space:pre-wrap;overflow-wrap:anywhere;max-height:200px;overflow:auto}[role=alert]{color:#a32929}[role=status]{color:#22663b}.notice{color:#97601c}li{margin-bottom:10px}input:focus-visible,button:focus-visible,textarea:focus-visible{outline:2px solid #cf943f;outline-offset:2px}

.stop-request-notices{display:grid;gap:8px;margin:12px 0}.stop-request-notices article{display:grid;gap:4px;padding:10px 12px;border-left:4px solid #b76767;background:#fff7f4;border-radius:6px}.stop-request-notices small{color:#687681}.stop-settlement{border:1px solid #d7b8a0;background:#fff8f1;border-radius:8px;padding:12px;margin:16px 0}.stop-settlement h4{margin:0 0 8px}.stop-settlement p{font-size:12px}.stop-material-row{display:grid;grid-template-columns:repeat(4,minmax(100px,1fr));gap:8px;padding:10px 0;border-top:1px solid #ead8c9}.stop-material-row strong{grid-column:1/-1}.stop-material-row input{width:100%;box-sizing:border-box}.stop-material-row .stop-note{grid-column:1/-1}.stop-settlement.settled{background:#f1f7f3;border-color:#bfd5c5}.finance-settlement label{margin:10px 0}.finance-settlement select,.finance-settlement input{width:100%;max-width:520px;box-sizing:border-box}.finance-settlement button{margin-top:8px}@media(max-width:650px){.stop-material-row{grid-template-columns:1fr 1fr}}.document-actions{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:12px 0}.document-actions button{min-height:44px;background:#185c63;color:white}.document-actions small{flex-basis:100%}.consumption-title{margin-top:20px!important}.quantity-changed{background:#fff5df}.difference-help{font-size:12px}.table-wrap input{box-sizing:border-box;max-width:100%}
@media(max-width:650px){.product-tabs{margin:12px 0}.product-tabs button{min-width:130px}.product{padding:10px}.product-workshop button{min-height:44px}.measurements{display:grid;grid-template-columns:1fr;width:100%}.measurements input{width:100%;box-sizing:border-box}.table-wrap{overflow:visible}.table-wrap table,.table-wrap tbody{display:block}.table-wrap thead{display:none}.table-wrap tr{display:grid;grid-template-columns:1fr 1fr;gap:8px;border:1px solid #d8e2e8;border-radius:8px;padding:10px;margin-bottom:10px}.table-wrap td{display:block;padding:0;border:0;min-width:0}.table-wrap td:first-child{grid-column:1/-1;font-weight:600}.table-wrap td::before{content:attr(data-label);display:block;font-size:11px;color:#526571;font-weight:400;margin-bottom:4px}.table-wrap td:first-child::before{display:none}.table-wrap input{width:100%;min-height:44px;font-size:16px}.document-actions button{flex:1 1 180px}}
</style>
