<script setup>
import { onMounted, ref } from 'vue'
import { loadPendingWorkshopStops } from '../services/production.js'
const props = defineProps({ session: { type: Object, required: true } })
const emit = defineEmits(['open-order'])
const rows = ref([]), loading = ref(false), error = ref('')
const date = value => value ? new Date(value).toLocaleString('uk-UA') : '—'
async function refresh() {
  if (loading.value) return
  loading.value = true; error.value = ''
  try { rows.value = await loadPendingWorkshopStops(props.session.token) }
  catch (e) { error.value = e.message }
  finally { loading.value = false }
}
onMounted(refresh)
</script>

<template>
 <section class="stop-requests">
  <header><div><h2>Неврегульовані припинення</h2><p>Спільний список запитів менеджерів і майстерні.</p></div><button type="button" :disabled="loading" @click="refresh">{{ loading ? 'Оновлення…' : 'Оновити' }}</button></header>
  <p v-if="error" role="alert">{{ error }}</p>
  <p v-else-if="loading && !rows.length" role="status">Завантаження…</p>
  <p v-else-if="!rows.length" class="empty">Неврегульованих припинень немає.</p>
  <article v-for="row in rows" :key="row.id" class="stop-row">
   <div class="stop-main">
    <strong>Замовлення № {{ row.order_no }}</strong>
    <span>{{ row.initiator === 'MANAGER' ? 'Ініціатор: менеджер' : 'Ініціатор: майстерня' }}</span>
    <span>{{ row.reason_type === 'CLIENT_REFUSAL' ? 'Відмова клієнта' : 'Неможливість виконання підприємством' }}</span>
    <span class="muted">{{ row.note || 'Причину не уточнено' }}</span>
    <small>{{ row.actor }} · {{ date(row.created_at) }}</small>
    <ul><li v-for="product in row.products || []" :key="product.id">
      {{ product.client_product_id || ('Виріб #' + product.id) }} —
      виробництво: {{ product.productionStarted ? 'було розпочато' : 'не розпочиналося' }},
      фінанси: {{ product.financialSettled ? 'врегульовано' : 'очікує' }}
    </li></ul>
   </div>
   <button type="button" @click="emit('open-order', Number(row.order_no))">Відкрити замовлення</button>
  </article>
 </section>
</template>

<style scoped>
.stop-requests{display:grid;gap:14px}.stop-requests>header{display:flex;justify-content:space-between;align-items:center;gap:12px}.stop-requests h2{margin:0}.stop-requests header p{margin:4px 0;color:#687681}.stop-row{display:flex;justify-content:space-between;gap:16px;align-items:flex-start;padding:14px;border:1px solid #dce4e9;border-radius:10px;background:#fff}.stop-main{display:grid;gap:4px}.stop-main>span,.stop-main small{font-size:13px}.stop-main ul{margin:6px 0 0;padding-left:20px;font-size:13px}.muted{color:#687681}.empty{padding:24px;text-align:center;color:#687681}@media(max-width:650px){.stop-row{flex-direction:column}.stop-row>button{width:100%}}
</style>