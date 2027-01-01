<script setup>
import CashAccountPicker from './CashAccountPicker.vue'
import { computed, nextTick, ref, watch } from 'vue'
import { customerPayments } from '../services/customerPayments.js'
import { newRequestKey } from '../services/requestKey.js'
import { paymentAmounts, paymentRemainder } from '../calculation/customerPayment.js'
import { normalizeInvoicePaymentPayload } from '../calculation/billing.js'
const props = defineProps({ session: { type: Object, required: true }, customerId: { type: Number, default: null }, branchNo: { type: Number, default: null }, orderNo: { type: Number, default: null }, invoiceId: { type: Number, default: null } })
const emit = defineEmits(['paid', 'busy'])
const context = ref(null), data = ref(null), busy = ref(false), error = ref(''), notice = ref(''), opened = ref(false)
const ledgerItems = ref([]), ledgerLoaded = ref(false), ledgerBusy = ref(false), ledgerHasMore = ref(false), ledgerPage = ref(0), ledgerDetailsOpen = ref(false)
const LEDGER_PAGE_SIZE = 50
const cashAccount = ref(null), cashAccountKind = ref(null), paymentInstrument = ref(''), cashAccounts = ref([]), advancedOpen = ref(false)
const invoice = ref(null), amount = ref('0'), allocation = ref('0'), note = ref(''), pending = ref(null)
const money = value => new Intl.NumberFormat('uk-UA', { style: 'currency', currency: 'UAH' }).format(Number(value || 0))
const key = computed(() => `baget.payment.${props.session.nickname || props.session.username || 'session'}.${context.value?.customerId}.${context.value?.branchNo}`)
const preferenceKey = computed(() => `baget.payment-preferences.${props.session.nickname || props.session.username || 'session'}.${context.value?.branchNo || props.branchNo || props.session.branch?.id || 'default'}`)
const paymentForm = ref(null)
const advanceInfoOpen = ref(false)
let initialPaymentOpened = false
const highlighted = computed(() => data.value?.invoices?.find(i => i.id === props.invoiceId))
async function refresh() { data.value = await customerPayments(props.session.token, `/${context.value.customerId}?branch=${context.value.branchNo}`) }
async function loadLedger(reset = false) {
  if (!context.value || ledgerBusy.value || (!reset && ledgerLoaded.value && !ledgerHasMore.value)) return
  ledgerBusy.value = true
  try {
    const page = reset ? 0 : ledgerPage.value + 1
    const result = await customerPayments(
      props.session.token,
      `/${context.value.customerId}/ledger?branch=${context.value.branchNo}&page=${page}&size=${LEDGER_PAGE_SIZE}`,
    )
    ledgerItems.value = reset ? result.content : [...ledgerItems.value, ...result.content]
    ledgerPage.value = result.number
    ledgerHasMore.value = !result.last
    ledgerLoaded.value = true
  } catch (e) {
    error.value = e.message
  } finally { ledgerBusy.value = false }
}
async function onLedgerToggle(event) {
  ledgerDetailsOpen.value = event.target.open
  if (ledgerDetailsOpen.value && !ledgerLoaded.value && !ledgerBusy.value) {
    try { await loadLedger(true) } catch (e) { error.value = e.message }
  }
}
async function load() {
  if (busy.value) return
  busy.value = true; error.value = ''; emit('busy', true)
  try {
    // CRM issue context already provides the customer and branch. Reuse it instead of fetching order context again.
    context.value = { customerId: props.customerId, branchNo: props.branchNo || props.session.branch.id }
    const saved = sessionStorage.getItem(key.value)
    pending.value = saved ? normalizeInvoicePaymentPayload(JSON.parse(saved)) : null
    ledgerItems.value = []; ledgerLoaded.value = false; ledgerHasMore.value = false; ledgerPage.value = 0
    await refresh()
    // The details element stays open when the finance card is refreshed.
    // Reload its first page as well, otherwise the visible history becomes empty.
    if (ledgerDetailsOpen.value) await loadLedger(true)
  } catch (e) { error.value = e.message } finally { busy.value = false; emit('busy', false) }
  if (!initialPaymentOpened && highlighted.value && !pending.value) { initialPaymentOpened = true; if (Number(highlighted.value.debt) > 0) open(highlighted.value, false) }
}
function readPaymentPreferences() {
  try { return JSON.parse(localStorage.getItem(preferenceKey.value) || 'null') } catch { return null }
}
function onCashOptions(rows) {
  cashAccounts.value = Array.isArray(rows) ? rows : []
  const selected = cashAccounts.value.find(item => String(item.id) === String(cashAccount.value))
  if (selected) cashAccountKind.value = selected.kind
  else if (cashAccount.value != null) { cashAccount.value = null; cashAccountKind.value = null; paymentInstrument.value = '' }
}
function selectQuickAccount(account) {
  cashAccount.value = Number(account.id)
  cashAccountKind.value = account.kind
  paymentInstrument.value = account.kind === 'BANK' ? 'CARD_POS' : ''
}
watch([cashAccount, cashAccountKind, paymentInstrument], () => {
  if (cashAccountKind.value === 'CASH' && paymentInstrument.value) paymentInstrument.value = ''
  if (!cashAccount.value) return
  try { localStorage.setItem(preferenceKey.value, JSON.stringify({ cashAccountId: Number(cashAccount.value), paymentInstrument: paymentInstrument.value })) } catch { /* Preferences are optional; payment must remain available. */ }
})
function open(i = null, focus = true) {
  if (busy.value || pending.value) return
  const preferences = readPaymentPreferences()
  cashAccounts.value = []
  invoice.value = i; allocation.value = String(i ? Math.min(Number(i.debt), Number(data.value.availableAdvance)) : 0)
  amount.value = String(i ? paymentRemainder(i.debt, allocation.value) : 0)
  cashAccount.value = preferences?.cashAccountId ?? null; cashAccountKind.value = null; paymentInstrument.value = preferences?.paymentInstrument || ''
  note.value = ''; error.value = ''; notice.value = ''; opened.value = true; advancedOpen.value = !i
  if (focus) nextTick(() => paymentForm.value?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
}
function remainder() { if (invoice.value) amount.value = String(paymentRemainder(invoice.value.debt, allocation.value || '0')) }
async function save() {
  if (busy.value) return
  busy.value = true; error.value = ''; emit('busy', true)
  try {
    if (!pending.value) {
      const sums = paymentAmounts(amount.value, invoice.value ? allocation.value : 0, invoice.value?.debt, data.value.availableAdvance)
      if (Number(sums.amount) > 0 && !cashAccount.value) throw new Error('Оберіть касу або рахунок для нових коштів')
      const request = { cashAccountId: Number(sums.amount) > 0 ? cashAccount.value : null, paymentInstrument: Number(sums.amount) > 0 && cashAccountKind.value === 'BANK' ? paymentInstrument.value : null, requestKey: newRequestKey(), branchNo: Number(context.value.branchNo), invoiceId: invoice.value?.id || null, ...sums, note: note.value.trim() }
      // Persist BEFORE sending. A lost response can be retried with the same key/body.
      sessionStorage.setItem(key.value, JSON.stringify(request)); pending.value = request
    }
    await customerPayments(props.session.token, `/${context.value.customerId}`, pending.value)
    pending.value = null; sessionStorage.removeItem(key.value); opened.value = false
    notice.value = 'Кошти проведено. Залишок авансу доступний для наступних оплат.'
    emit('paid')
    await refresh()
    if (ledgerLoaded.value) await loadLedger(true)
  } catch (e) {
    error.value = e.message
    // Only a definitive application rejection allows editing a new request.
    if ([400, 403, 404, 409, 422].includes(e.status)) { sessionStorage.removeItem(key.value); pending.value = null }
  } finally { busy.value = false; emit('busy', false) }
}
watch(() => [props.customerId, props.branchNo, props.orderNo, props.invoiceId], () => { initialPaymentOpened = false; data.value = null; opened.value = false; pending.value = null; load() }, { immediate: true })
</script>
<template>
  <section class="customer-finance">
    <header><h3>Фінанси клієнта<span v-if="data"> · {{ data.customerName }}</span></h3><button type="button" :disabled="busy" @click="load">Оновити</button></header>
    <p v-if="busy" role="status">Виконуємо операцію…</p><p v-if="error" role="alert">{{ error }}</p><p v-if="notice" role="status">{{ notice }}</p>
    <div v-if="pending" class="pending"><p>Результат платежу ще не підтверджено. Нові гроші: {{ money(pending.amount) }}; з авансу: {{ money(pending.allocationAmount) }}. Повторний запит не створить другий платіж.</p><button type="button" :disabled="busy" @click="save">Перевірити / повторити цей платіж</button></div>

    <template v-if="data">
      <div class="metrics"><p class="advance-metric"><span>Доступний аванс <span class="info-symbol" role="button" tabindex="0" aria-label="Пояснення про доступний аванс" :aria-expanded="advanceInfoOpen" title="Пояснення про доступний аванс" @click="advanceInfoOpen = !advanceInfoOpen" @keydown.enter.prevent="advanceInfoOpen = !advanceInfoOpen" @keydown.space.prevent="advanceInfoOpen = !advanceInfoOpen">ⓘ</span><small v-if="advanceInfoOpen">Аванс належить клієнту й доступний для оплати його рахунків. До виставлення остаточного рахунку прийняті гроші залишаються авансом.</small></span><strong>{{ money(data.availableAdvance) }}</strong></p><p>Борг за рахунками<strong>{{ money(data.totalDebt) }}</strong></p><p>Баланс (плюс — кошти клієнта)<strong>{{ money(-Number(data.balance || 0)) }}</strong></p></div>
      <button type="button" :disabled="busy || !!pending" @click="open()">Прийняти аванс на баланс клієнта</button>
      <p v-if="invoiceId && !highlighted && !busy">Рахунок виробу відсутній у списку відкритих рахунків. Перевірте стан оплати у картці видачі.</p>
      <p v-if="highlighted">За цим виробом: рахунок № {{ highlighted.invoiceNo }}, до сплати {{ money(highlighted.debt) }}.</p>
      <form ref="paymentForm" v-if="opened && !pending" @submit.prevent="save"><fieldset :disabled="busy"><legend>{{ invoice ? `Оплата рахунку № ${invoice.invoiceNo}` : 'Аванс на баланс клієнта' }}</legend>
        <template v-if="invoice">
          <p>Рахунок може охоплювати кілька виробів. Оплата зараховується на весь рахунок.</p>
          <div class="quick-summary"><div><span>До сплати</span><strong>{{ money(invoice.debt) }}</strong></div><div><span>Зарахувати з авансу</span><strong>{{ money(allocation) }}</strong></div><div><span>Новими коштами</span><strong>{{ money(amount) }}</strong></div></div>
        </template>
        <template v-if="invoice && Number(amount) > 0">
          <p class="payment-method-label">Як отримано кошти?</p>
          <div class="quick-methods">
            <button v-for="account in cashAccounts" :key="account.id" type="button" :class="{ chosen: Number(cashAccount) === Number(account.id) }" @click="selectQuickAccount(account)">
              {{ account.kind === 'BANK' ? 'Картка / POS' : 'Готівка' }} · {{ account.name }}
            </button>
          </div>
          <CashAccountPicker v-model="cashAccount" v-model:kind="cashAccountKind" :session="session" :branch-no="context.branchNo" :disabled="busy" :show-select="advancedOpen" @options="onCashOptions" />
          <p v-if="cashAccountKind === 'BANK' && paymentInstrument" class="muted">Засіб оплати: {{ paymentInstrument === 'CARD_POS' ? 'Картка через POS' : paymentInstrument === 'INTERNET_ACQUIRING' ? 'Інтернет-еквайринг' : paymentInstrument === 'QR_TRANSFER' ? 'QR-переказ' : 'Банківський переказ' }}.</p>
          <p v-if="cashAccountKind === 'BANK' && !paymentInstrument" class="muted">Оберіть фактичний засіб оплати в розширених налаштуваннях.</p>
        </template>
        <details v-if="invoice" class="advanced-payment" :open="advancedOpen" @toggle="advancedOpen = $event.target.open">
          <summary>Розширені налаштування платежу</summary>
          <label>Використати з авансу<input v-model="allocation" type="number" min="0" :max="Math.min(Number(invoice.debt), Number(data.availableAdvance))" step="0.01" required></label>
          <button type="button" @click="remainder">Розрахувати доплату автоматично</button>
          <label>Прийняти нових коштів<input v-model="amount" type="number" min="0" step="0.01" required></label>
          <label v-if="Number(amount) > 0 && cashAccountKind === 'BANK'">Засіб оплати
            <select v-model="paymentInstrument" required>
              <option disabled value="">Оберіть фактичний засіб оплати</option>
              <option value="CARD_POS">Картка через POS-термінал (ЕПЗ)</option>
              <option value="INTERNET_ACQUIRING">Інтернет-еквайринг</option>
              <option value="QR_TRANSFER">Переказ через QR-код</option>
              <option value="BANK_TRANSFER">Переказ на банківський рахунок</option>
            </select>
          </label>
          <label>Примітка<input v-model="note" maxlength="2000" placeholder="Спосіб оплати / номер платежу"></label>
        </details>
        <template v-else>
          <label>Сума авансу<input v-model="amount" type="number" min="0" step="0.01" required></label>
          <div v-if="Number(amount) > 0" class="quick-methods">
            <button v-for="account in cashAccounts" :key="account.id" type="button" :class="{ chosen: Number(cashAccount) === Number(account.id) }" @click="selectQuickAccount(account)">{{ account.kind === 'BANK' ? 'Картка / POS' : 'Готівка' }} · {{ account.name }}</button>
          </div>
          <CashAccountPicker v-if="Number(amount) > 0" v-model="cashAccount" v-model:kind="cashAccountKind" :session="session" :branch-no="context.branchNo" :disabled="busy" :show-select="true" @options="onCashOptions" />
          <label v-if="Number(amount) > 0 && cashAccountKind === 'BANK'">Засіб оплати
            <select v-model="paymentInstrument" required>
              <option disabled value="">Оберіть фактичний засіб оплати</option>
              <option value="CARD_POS">Картка через POS-термінал (ЕПЗ)</option>
              <option value="INTERNET_ACQUIRING">Інтернет-еквайринг</option>
              <option value="QR_TRANSFER">Переказ через QR-код</option>
              <option value="BANK_TRANSFER">Переказ на банківський рахунок</option>
            </select>
          </label>
          <label>Примітка<input v-model="note" maxlength="2000" placeholder="Спосіб оплати / номер платежу"></label>
        </template>
        <p v-if="invoice" class="payment-total">До проведення: {{ money(Number(amount || 0) + Number(allocation || 0)) }}. Після операції залишиться: {{ money(Math.max(0, Number(invoice.debt) - Number(amount || 0) - Number(allocation || 0))) }}.</p>
        <button type="submit" class="pay-submit" :disabled="busy || (Number(amount || 0) + (invoice ? Number(allocation || 0) : 0) <= 0) || (Number(amount) > 0 && (!cashAccount || !cashAccountKind || (cashAccountKind === 'BANK' && !paymentInstrument)))">{{ Number(amount) > 0 ? `Прийняти ${money(amount)}` : 'Зарахувати аванс' }}</button>
        <button type="button" @click="opened = false">Скасувати</button>
      </fieldset></form>
      <details :open="!invoiceId"><summary>Рахунки клієнта · {{ data.invoices.length }}</summary>
        <article v-for="i in data.invoices" :key="i.id" class="invoice-card" :class="{ selected: i.id === invoiceId }">
          <strong>Рахунок № {{ i.invoiceNo }}</strong>
          <dl><div><dt>Сума</dt><dd>{{ money(i.total) }}</dd></div><div><dt>Оплачено</dt><dd>{{ money(i.paid) }}</dd></div><div><dt>До сплати</dt><dd>{{ money(i.debt) }}</dd></div></dl>
          <button type="button" :disabled="busy || !!pending || Number(i.debt) <= 0" @click="open(i)">Оплатити / зарахувати аванс</button>
        </article>
      </details>
      <p v-if="!data.invoices.length">Відкритих рахунків немає. Це не означає, що всі замовлення вже розраховано.</p>

      <details @toggle="onLedgerToggle"><summary>Історія руху коштів</summary>
        <p v-if="ledgerBusy && !ledgerItems.length" role="status">Завантажуємо історію…</p>
        <div v-if="ledgerItems.length" class="table-scroll"><table><thead><tr><th>Дата</th><th>Напрям</th><th>Сума</th><th>Операція</th><th>Примітка</th></tr></thead><tbody><tr v-for="(e, index) in ledgerItems" :key="index"><td>{{ new Date(e.date).toLocaleString('uk-UA') }}</td><td>{{ e.direction === 'IN' ? 'Надходження' : 'Списання / нарахування' }}</td><td>{{ money(e.amount) }}</td><td>{{ e.sourceType }}</td><td>{{ e.comment }}</td></tr></tbody></table></div>
        <p v-if="ledgerLoaded && !ledgerItems.length">Історія руху коштів порожня.</p>
        <button v-if="ledgerHasMore" type="button" :disabled="ledgerBusy" @click="loadLedger()"> {{ ledgerBusy ? 'Завантажуємо…' : 'Завантажити ще' }} </button>
        <button v-if="ledgerLoaded && !ledgerHasMore && ledgerItems.length" type="button" :disabled="ledgerBusy" @click="loadLedger(true)">Оновити історію</button>
      </details>
    </template>
  </section>
</template>
<style scoped>
.quick-summary{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:12px 0}.quick-summary>div{padding:10px;background:#f1f6f6;border-radius:7px}.quick-summary span{display:block;font-size:12px;color:#62717d}.quick-summary strong{display:block;margin-top:4px}.payment-method-label{font-weight:600}.quick-methods{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:8px}.quick-methods button{margin:0;min-height:48px}.quick-methods button.chosen{border-color:#185c63;background:#e7f2f1;color:#124b50;font-weight:700}.advanced-payment{margin-top:12px;padding:10px;border:1px solid #d7e0e5;border-radius:8px}.advanced-payment summary{font-weight:600}.payment-total{padding:10px;background:#f1f6f6;border-radius:7px}.pay-submit{background:#185c63;color:white;width:100%;font-weight:700}.customer-finance{border:1px solid #ccd8e0;border-radius:10px;padding:16px;margin:12px 0;background:#fff;color:#23313d}header,.metrics{display:flex;justify-content:space-between;gap:16px;flex-wrap:wrap}h3{margin:0}.metrics strong{display:block;margin-top:6px}.advance-metric>span{display:block}.advance-metric small{display:block;max-width:340px;margin-top:6px;line-height:1.4;color:#526278}.info-symbol{display:inline-block;margin:0 0 0 4px;color:#2476c7;font-size:19px;font-weight:700;line-height:1;cursor:pointer;user-select:none}.info-symbol:hover{color:#14589b}.info-symbol:focus-visible{outline:2px solid #2476c7;outline-offset:3px;border-radius:2px}button,input{font:inherit;padding:9px;border:1px solid #a8bac8;border-radius:6px}button{cursor:pointer;margin:4px}button:disabled{opacity:.5}label{display:grid;gap:6px;margin:12px 0}fieldset{border:1px solid #ccd8e0;margin-top:16px;min-width:0}.table-scroll{overflow:auto}table{width:100%;border-collapse:collapse;margin:12px 0}td,th{text-align:left;padding:10px;border-bottom:1px solid #e1e8ed;white-space:nowrap}details{margin-top:16px}[role=alert]{color:#b3261e}.pending{padding:12px;background:#fff3cd}.selected{background:#edf6ff}input{min-width:0;max-width:100%;box-sizing:border-box}
.invoice-card{padding:12px;border:1px solid #dce4e9;border-radius:8px;margin:10px 0}dl{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}dt{font-size:12px;color:#62717d}dd{margin:4px 0;font-weight:600;overflow-wrap:anywhere}.customer-finance{min-width:0;overflow-wrap:anywhere}button{min-height:44px;white-space:normal;max-width:100%;box-sizing:border-box}summary{cursor:pointer;padding:10px 0}form{background:#f3f8f7;border-radius:8px;padding:8px}form button[type=submit]{background:#185c63;color:white;width:100%}@media(max-width:600px){.customer-finance{padding:10px}.quick-summary{grid-template-columns:1fr}.metrics{display:grid;grid-template-columns:1fr;gap:0}.metrics p{margin:6px 0;display:flex;justify-content:space-between;gap:10px}input{font-size:16px;width:100%}button{width:100%;margin:5px 0}header{display:block}dl{grid-template-columns:1fr}dl div{display:flex;justify-content:space-between;gap:8px}dd{margin:0}}
</style>
