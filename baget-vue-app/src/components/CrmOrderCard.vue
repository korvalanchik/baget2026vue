<script setup>
import { computed } from 'vue'
import OrderHistory from './OrderHistory.vue'
import CrmIssuePanel from './CrmIssuePanel.vue'
import PickupActions from './PickupActions.vue'
import { locations, productionStates, orderStates } from '../calculation/crm.js'
const props = defineProps({
 order: { type: Object, required: true }, session: { type: Object, required: true }, customer: { type: Object, required: true },
 pickup: { type: Object, default: null }, stopRequests: { type: Array, default: () => [] },
 issueOpen: { type: Boolean, default: false }, saving: { type: Boolean, default: false }, issueLocked: { type: Boolean, default: false },
 financeAllowed: { type: Boolean, default: false }, canInitiateClientStop: { type: Boolean, default: false },
})
const emit = defineEmits(['issue', 'contact', 'stop', 'busy', 'locked', 'issued', 'close', 'pickup-saved'])
const pickupLabels = { NEEDS_NOTICE: 'потрібно повідомити', NO_ANSWER: 'не відповів', AGREED: 'домовлено про отримання', OVERDUE: 'дата отримання минула', NOTIFIED: 'повідомлено' }
const canOpenIssue = computed(() => props.financeAllowed && (props.order.products.length || (props.order.pickupOnly && !props.order.legacy)) && (props.order.branchReadyCount > 0 || (props.order.pickupOnly && !props.order.legacy)))
const issueLabel = computed(() => props.order.allReadyAtBranch || (props.order.pickupOnly && !props.order.legacy) ? 'Видача / оплата' : 'Оформити видачу готових')
function productWord(count) {
 const lastTwo = count % 100, last = count % 10
 if (lastTwo >= 11 && lastTwo <= 14) return 'виробів'
 if (last === 1) return 'виріб'
 if (last >= 2 && last <= 4) return 'вироби'
 return 'виробів'
}
function dateLabel(value) {
 if (!value) return 'Дата не вказана'
 const raw = String(value)
 const date = new Date(raw.length === 10 ? raw + 'T12:00:00' : raw)
 return Number.isNaN(date.getTime()) ? raw : date.toLocaleDateString('uk-UA', { day: '2-digit', month: 'long', year: 'numeric' })
}
function issue(event) { emit('issue', { orderNo: props.order.orderNo, event }) }
</script>
<template>
 <article class="crm-order-card" :class="{ 'is-open': issueOpen }">
  <header class="order-heading">
   <div class="order-title"><strong>Замовлення № {{ order.orderNo }}</strong><span class="order-date">{{ dateLabel(order.saleDate) }}</span></div>
   <OrderHistory :session="session" :order-no="order.orderNo" />
   <span v-if="order.partial" class="badge partial-badge">Частково готове</span>
  </header>
  <p v-if="order.commerceMode === 'RESELLER'" class="reseller-note">Розрахунки через {{ order.partnerName || 'фірму-посередника' }} · довідковий облік оплати клієнта</p>
  <div v-if="order.products.length" class="order-overview">
   <span class="overview-count">{{ order.products.length }} {{ productWord(order.products.length) }}</span>
   <span v-if="order.branchReadyCount" class="overview-ready">{{ order.branchReadyCount }} готово на філії</span>
   <span v-if="order.awaitingTransferCount" class="overview-transfer">{{ order.awaitingTransferCount }} очікує передачі</span>
   <span v-if="order.workingCount" class="overview-working">{{ order.workingCount }} у роботі</span>
   <span v-if="order.stoppedCount" class="overview-stopped">{{ order.stoppedCount }} зупинено</span>
  </div>
  <p v-if="!order.products.length" class="legacy-note">{{ order.pickupOnly && !order.legacy ? 'Склад виробів — у формі видачі нижче.' : `Старе замовлення: ${orderStates[order.status] || 'готовність і місце видачі потрібно уточнити'}.` }}</p>
  <div v-for="product in order.products" :key="product.productId" class="order-product">
   <div class="product-main"><strong>{{ product.productName || 'Виріб без назви' }}</strong><span v-if="product.widthMm != null && product.heightMm != null" class="product-size">{{ product.widthMm }} × {{ product.heightMm }} мм</span></div>
   <span class="product-state" :class="'state-' + String(product.state || '').toLowerCase()">{{ productionStates[product.state] || product.state || 'Стан не вказано' }}</span>
   <div class="product-location"><span>{{ locations[product.location] || product.location || 'Місце не вказано' }}</span><strong v-if="product.pending"> → {{ locations[product.pending] || product.pending }} (очікує передачі)</strong></div>
  </div>
  <div v-if="stopRequests.length" class="stop-request-history">
   <strong>Припинення замовлення</strong>
   <p v-for="request in stopRequests" :key="request.id">{{ request.initiator === 'MANAGER' ? 'Ініційовано менеджером' : 'Ініційовано майстернею' }} · {{ request.reasonType === 'CLIENT_REFUSAL' ? 'Відмова клієнта' : 'Неможливість виконання підприємством' }} · {{ request.status === 'COMPLETED' ? 'Врегульовано' : 'Очікує врегулювання' }}</p>
  </div>
  <div class="order-actions">
   <button v-if="canOpenIssue && !issueOpen" class="primary" :disabled="saving || issueLocked" :aria-expanded="false" :aria-controls="`issue-order-${order.orderNo}`" @click="issue($event)">{{ issueLabel }}</button>
   <button v-else-if="!canOpenIssue && !issueOpen" type="button" :disabled="saving" @click="emit('contact', order.orderNo)">Зв’язатися</button>
   <details v-if="(canInitiateClientStop && order.products.some(p => !['COMPLETED','STOPPED'].includes(p.state))) || pickup" class="order-more-actions">
    <summary>Інші дії</summary>
    <button v-if="canInitiateClientStop && order.products.some(p => !['COMPLETED','STOPPED'].includes(p.state))" type="button" class="danger" :disabled="saving" @click="emit('stop', order)">Ініціювати відмову клієнта</button>
    <section v-if="pickup" class="order-pickup"><p class="muted small">Зв’язок щодо отримання · {{ pickupLabels[pickup.pickupStatus] || 'дії з клієнтом' }}</p><PickupActions :session="session" :customer="customer" :order="pickup" :disabled="saving || issueLocked" @busy="emit('busy', $event)" @saved="emit('pickup-saved', $event)" /></section>
   </details>
  </div>
  <div v-if="issueOpen" :id="`issue-order-${order.orderNo}`" class="inline-issue">
   <CrmIssuePanel :show-history="false" :key="`${customer.customerId}-${customer.branchNo}-${order.orderNo}`" :session="session" :customer="customer" :order-no="Number(order.orderNo)" @busy="emit('busy', $event)" @locked="emit('locked', $event)" @issued="emit('issued')" @close="emit('close')" />
  </div>
 </article>
</template>
<style scoped>
.crm-order-card{border:1px solid var(--line,#dce4e9);border-radius:10px;margin:10px 0;padding:13px;background:#fff;min-width:0;overflow-wrap:anywhere}
.crm-order-card.is-open{border-color:#81a9ad}
.order-heading{display:flex;gap:9px;align-items:center;flex-wrap:wrap;font-size:13px}
.order-title{display:flex;gap:10px;align-items:baseline;flex-wrap:wrap;min-width:0}
.order-date{font-size:12px;color:var(--muted,#62717d);font-weight:400}
.partial-badge{margin-left:auto}
.reseller-note,.legacy-note{font-size:12px;color:var(--muted,#62717d);margin:8px 0}
.order-overview{display:flex;gap:7px;flex-wrap:wrap;margin:10px 0}
.order-overview span{font-size:11px;padding:5px 8px;border-radius:6px;background:#f0f3f5;color:#40515c}
.order-overview .overview-ready{background:#e5f2e9;color:#24593d}
.order-overview .overview-transfer{background:#fff3dc;color:#805a17}
.order-overview .overview-stopped{background:#fbeceb;color:#8c3b35}
.order-product{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:5px 12px;padding:10px 0;border-bottom:1px solid #eef1f3;align-items:start}
.order-product:last-of-type{border-bottom:0}
.product-main{display:grid;gap:3px;min-width:0}
.product-main strong{font-size:13px}
.product-size{font-size:12px;color:var(--muted,#62717d);font-variant-numeric:tabular-nums}
.product-state{font-size:11px;font-weight:600;border-radius:5px;padding:5px 7px;background:#edf1f4;color:#465661;white-space:nowrap}
.state-completed{background:#e5f2e9;color:#24593d}
.state-stopped{background:#fbeceb;color:#8c3b35}
.product-location{grid-column:1/-1;font-size:12px;color:var(--muted,#62717d)}
.product-location strong{color:#805a17}
.stop-request-history{margin:8px 0;padding:8px 10px;border-left:3px solid #b76767;background:#fff7f4;border-radius:5px;font-size:12px}
.stop-request-history p{margin:4px 0}
.order-actions{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}
.order-actions button{font:inherit;min-height:42px;padding:9px 12px;border:1px solid #bdccd4;border-radius:8px;background:#fff;color:inherit;cursor:pointer;font-size:13px;font-weight:600}.order-actions button:disabled{opacity:.5;cursor:default}.order-actions .primary{background:#185c63;border-color:#185c63;color:#fff}.order-actions .primary:hover:not(:disabled){background:#12474c}.order-more-actions .danger{color:#963d3d;border-color:#d9b2b2}
.order-actions .primary{min-width:190px}
.order-more-actions{position:relative;min-width:160px;margin:0;border:0;padding:0}
.order-more-actions>summary{min-height:42px;display:flex;align-items:center;padding:0 12px;border:1px solid var(--line,#dce4e9);border-radius:8px;cursor:pointer;font-size:13px;font-weight:600}
.order-more-actions[open]>summary{margin-bottom:8px}
.order-more-actions>button{width:100%;text-align:left}
.order-pickup{margin:10px 0 0!important}
.order-pickup :deep(.pickup){margin-bottom:0}
.inline-issue{margin-top:12px}
.inline-issue :deep(.issue-panel){margin-bottom:0}
.badge{font-size:11px;background:#e8edf8;color:#41568a;border-radius:5px;padding:4px 7px}
.muted{color:var(--muted,#62717d)}
.small{font-size:12px}
@media(max-width:700px){.crm-order-card{padding:10px}.order-actions{display:grid;grid-template-columns:1fr}.order-actions button{width:100%;white-space:normal}.order-product{grid-template-columns:minmax(0,1fr) auto}.partial-badge{margin-left:0}}
@media(max-width:420px){.order-product{grid-template-columns:1fr}.product-state{justify-self:start}.product-location{grid-column:auto}}
</style>