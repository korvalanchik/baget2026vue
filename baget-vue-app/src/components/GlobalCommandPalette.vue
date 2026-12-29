<script setup>
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { crm } from '../services/crm.js'
import { orderHistory } from '../services/orderHistory.js'
import { orderStates } from '../calculation/crm.js'

const props = defineProps({
  session: { type: Object, required: true },
  canSearchOrders: Boolean,
  canSearchCustomers: Boolean,
  canCreateOrder: Boolean,
})
const emit = defineEmits(['close', 'open-order', 'open-customer', 'create-order'])
const input = ref(null)
const query = ref('')
const orders = ref([])
const customers = ref([])
const orderError = ref('')
const customerError = ref('')
const orderBusy = ref(false)
const customerBusy = ref(false)
const activeIndex = ref(0)
let debounceTimer = null
let searchGeneration = 0

const items = computed(() => [
  ...orders.value.map(row => ({
    type: 'order',
    key: `order-${row.orderNo}`,
    title: `Замовлення №${row.orderNo} · ${row.company || 'Клієнт не вказаний'}`,
    description: [row.branchName, orderStates[row.status] || row.status, row.phone].filter(Boolean).join(' · '),
    row,
  })),
  ...customers.value.map(row => ({
    type: 'customer',
    key: `customer-${row.customerId}-${row.branchNo}`,
    title: row.company || row.contact || 'Клієнт без назви',
    description: [row.mobile || row.phone, row.branchName].filter(Boolean).join(' · '),
    row,
  })),
  ...(props.canCreateOrder ? [{
    type: 'create',
    key: 'create-order',
    title: 'Створити нове замовлення',
    description: 'Відкрити калькулятор нового замовлення',
    row: null,
  }] : []),
])
const hasSearchAccess = computed(() => props.canSearchOrders || props.canSearchCustomers)
const searching = computed(() => orderBusy.value || customerBusy.value)

function clearResults() {
  orders.value = []
  customers.value = []
  orderError.value = ''
  customerError.value = ''
  orderBusy.value = false
  customerBusy.value = false
}
async function search(value) {
  const q = value.trim()
  const generation = ++searchGeneration
  if (q.length < 2 || !hasSearchAccess.value) {
    clearResults()
    activeIndex.value = 0
    return
  }
  orders.value = []
  customers.value = []
  orderError.value = ''
  customerError.value = ''
  orderBusy.value = props.canSearchOrders
  customerBusy.value = props.canSearchCustomers

  const tasks = []
  if (props.canSearchOrders) {
    tasks.push(orderHistory(props.session.token, `/search?q=${encodeURIComponent(q)}&page=0`)
      .then(data => { if (generation === searchGeneration) orders.value = Array.isArray(data.rows) ? data.rows : [] })
      .catch(error => { if (generation === searchGeneration) orderError.value = error.message })
      .finally(() => { if (generation === searchGeneration) orderBusy.value = false }))
  }
  if (props.canSearchCustomers) {
    const params = new URLSearchParams({ tab: 'READY', all: 'true', q, page: '0' })
    tasks.push(crm(props.session.token, '/customers?' + params.toString())
      .then(data => { if (generation === searchGeneration) customers.value = Array.isArray(data.rows) ? data.rows : [] })
      .catch(error => { if (generation === searchGeneration) customerError.value = error.message })
      .finally(() => { if (generation === searchGeneration) customerBusy.value = false }))
  }
  await Promise.allSettled(tasks)
  if (generation === searchGeneration) activeIndex.value = 0
}
watch(query, value => {
  searchGeneration++
  clearTimeout(debounceTimer)
  debounceTimer = setTimeout(() => { void search(value) }, 250)
})
watch(items, value => {
  if (activeIndex.value >= value.length) activeIndex.value = Math.max(0, value.length - 1)
})
function moveSelection(delta) {
  if (!items.value.length) return
  activeIndex.value = (activeIndex.value + delta + items.value.length) % items.value.length
}
function choose(item) {
  if (!item) return
  if (item.type === 'order') emit('open-order', item.row)
  else if (item.type === 'customer') emit('open-customer', item.row)
  else emit('create-order')
  emit('close')
}
function onKeydown(event) {
  if (event.key === 'ArrowDown') { event.preventDefault(); moveSelection(1) }
  else if (event.key === 'ArrowUp') { event.preventDefault(); moveSelection(-1) }
  else if (event.key === 'Enter') {
    event.preventDefault()
    choose(items.value[activeIndex.value])
  } else if (event.key === 'Escape') {
    event.preventDefault()
    emit('close')
  }
}
function onPointerDown(event) {
  if (event.target === event.currentTarget) emit('close')
}
onMounted(() => nextTick(() => input.value?.focus()))
onBeforeUnmount(() => {
  clearTimeout(debounceTimer)
  searchGeneration++
})
</script>

<template>
  <Teleport to="body">
    <div class="palette-backdrop" @mousedown="onPointerDown">
      <section class="command-palette" role="dialog" aria-modal="true" aria-label="Глобальний пошук" @keydown="onKeydown">
        <div class="palette-search">
          <span class="search-symbol" aria-hidden="true">⌕</span>
          <input
            ref="input"
            v-model="query"
            type="search"
            maxlength="100"
            autocomplete="off"
            placeholder="Замовлення, клієнт або телефон…"
            aria-label="Пошук замовлення або клієнта"
          />
          <kbd>ESC</kbd>
        </div>
        <div class="palette-body">
          <p v-if="query.trim().length < 2" class="palette-hint">Введіть щонайменше 2 символи для пошуку.</p>
          <template v-else>
            <p v-if="searching" class="palette-hint" role="status">Шукаємо замовлення та клієнтів…</p>
            <p v-if="orderError" class="palette-error" role="alert">Замовлення: {{ orderError }}</p>
            <p v-if="customerError" class="palette-error" role="alert">Клієнти: {{ customerError }}</p>
            <p v-if="!searching && !orders.length && !customers.length && !orderError && !customerError" class="palette-hint">Нічого не знайдено.</p>
          </template>

          <div v-if="orders.length" class="result-group">
            <div class="group-label">Замовлення</div>
            <button
              v-for="item in items.filter(item => item.type === 'order')"
              :key="item.key"
              type="button"
              class="result-item"
              :class="{ active: items[activeIndex]?.key === item.key }"
              role="option"
              :aria-selected="items[activeIndex]?.key === item.key"
              @mouseenter="activeIndex = items.findIndex(candidate => candidate.key === item.key)"
              @click="choose(item)"
            >
              <span class="result-icon order-icon">№</span>
              <span class="result-copy"><strong>{{ item.title }}</strong><small>{{ item.description }}</small></span>
              <span class="result-enter">↵</span>
            </button>
          </div>

          <div v-if="customers.length" class="result-group">
            <div class="group-label">Клієнти</div>
            <button
              v-for="item in items.filter(item => item.type === 'customer')"
              :key="item.key"
              type="button"
              class="result-item"
              :class="{ active: items[activeIndex]?.key === item.key }"
              role="option"
              :aria-selected="items[activeIndex]?.key === item.key"
              @mouseenter="activeIndex = items.findIndex(candidate => candidate.key === item.key)"
              @click="choose(item)"
            >
              <span class="result-icon customer-icon">♙</span>
              <span class="result-copy"><strong>{{ item.title }}</strong><small>{{ item.description }}</small></span>
              <span class="result-enter">↵</span>
            </button>
          </div>
          <div v-if="canCreateOrder" class="result-group create-group">
            <div class="group-label">Дія</div>
            <button
              type="button"
              class="result-item"
              :class="{ active: items[activeIndex]?.type === 'create' }"
              role="option"
              :aria-selected="items[activeIndex]?.type === 'create'"
              @mouseenter="activeIndex = items.findIndex(item => item.type === 'create')"
              @click="choose(items.find(item => item.type === 'create'))"
            >
              <span class="result-icon create-icon">＋</span>
              <span class="result-copy"><strong>Створити нове замовлення</strong><small>Відкрити калькулятор нового замовлення</small></span>
              <span class="result-enter">↵</span>
            </button>
          </div>
        </div>
        <footer class="palette-footer">
          <span><kbd>↑</kbd><kbd>↓</kbd> Навігація</span>
          <span><kbd>↵</kbd> Відкрити</span>
          <span><kbd>ESC</kbd> Закрити</span>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.palette-backdrop{position:fixed;inset:0;z-index:3000;display:flex;justify-content:center;align-items:flex-start;padding: min(16vh,120px) 16px 24px;background:rgba(24,25,22,.58);backdrop-filter:blur(3px)}
.command-palette{width:min(680px,100%);max-height:min(680px,78vh);display:flex;flex-direction:column;overflow:hidden;border:1px solid #b9a98f;border-radius:14px;background:#fffdf8;color:#29251f;box-shadow:0 24px 80px #0005}
.palette-search{display:flex;align-items:center;gap:12px;padding:15px 18px;border-bottom:1px solid #e7dfd2}
.search-symbol{font-size:27px;color:#76644c}
.palette-search input{flex:1;min-width:0;border:0;outline:0;background:transparent;color:inherit;font:inherit;font-size:17px}
kbd{padding:3px 7px;border:1px solid #d8cebf;border-radius:5px;background:#f7f2e9;color:#746b5e;font:inherit;font-size:11px}
.palette-body{overflow-y:auto;padding:10px 10px 14px}
.palette-hint,.palette-error{padding:10px 12px;margin:0;color:#817766;font-size:13px}
.palette-error{color:#a13d30}
.result-group{margin-top:8px}
.group-label{padding:7px 12px;color:#887b68;font-size:11px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.result-item{width:100%;display:flex;align-items:center;gap:12px;padding:10px 12px;border:0;border-radius:8px;background:transparent;color:inherit;text-align:left;cursor:pointer}
.result-item:hover,.result-item.active{background:#f1eadf}
.result-icon{width:34px;height:34px;flex:0 0 34px;display:grid;place-items:center;border-radius:8px;font-size:16px;font-weight:700}
.order-icon{background:#e8e0d1;color:#634c2e}
.customer-icon{background:#e6e9df;color:#4f5b3f}
.create-icon{background:#eee2d7;color:#875331;font-size:22px}
.result-copy{min-width:0;flex:1;display:grid;gap:3px}
.result-copy strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;font-weight:650}
.result-copy small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:#817766;font-size:12px}
.result-enter{color:#958b7d;opacity:0}
.result-item.active .result-enter{opacity:1}
.create-group{padding-top:8px;border-top:1px solid #eee6da}
.palette-footer{display:flex;justify-content:flex-end;gap:18px;flex-wrap:wrap;padding:10px 16px;border-top:1px solid #e7dfd2;color:#817766;font-size:11px}
.palette-footer span{display:flex;align-items:center;gap:5px}
@media(max-width:560px){.palette-backdrop{padding:10vh 8px 16px}.command-palette{max-height:82vh;border-radius:11px}.palette-footer{justify-content:space-between;gap:8px;padding:9px 10px}}
</style>
