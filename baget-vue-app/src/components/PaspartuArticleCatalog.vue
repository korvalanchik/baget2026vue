<script setup>
import { computed, onMounted, ref } from 'vue'
import {
  createPaspartuArticle,
  listPaspartuArticles,
  updatePaspartuArticle,
} from '../services/paspartuArticles.js'

const props = defineProps({ session: { type: Object, required: true } })
const admin = computed(() => props.session.roles?.includes('ROLE_ADMIN') === true)
const rows = ref([])
const loading = ref(false)
const saving = ref(false)
const error = ref('')
const message = ref('')
const form = ref({ partNo: '5160', articleCode: '', name: '', sortOrder: 0 })
const typeName = partNo => Number(partNo) === 5160 ? 'Звичайне' : 'Металізоване'

async function load() {
  if (!admin.value) return
  loading.value = true
  error.value = ''
  try { rows.value = await listPaspartuArticles(props.session.token) }
  catch (e) { error.value = e.message }
  finally { loading.value = false }
}

async function create() {
  if (saving.value) return
  const articleCode = form.value.articleCode.trim()
  const name = form.value.name.trim()
  const sortOrder = Number(form.value.sortOrder)
  if (!articleCode || articleCode.length > 64) {
    error.value = 'Вкажіть артикул довжиною до 64 символів.'
    return
  }
  if (!name || name.length > 120) {
    error.value = 'Вкажіть назву або колір довжиною до 120 символів.'
    return
  }
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
    error.value = 'Порядок сортування має бути цілим числом від 0 до 100000.'
    return
  }
  saving.value = true
  error.value = ''
  message.value = ''
  try {
    const created = await createPaspartuArticle(props.session.token, {
      partNo: Number(form.value.partNo), articleCode, name, active: true, sortOrder,
    })
    rows.value = [...rows.value, created].sort((a, b) =>
      a.partNo - b.partNo || a.sortOrder - b.sortOrder || a.articleCode.localeCompare(b.articleCode, 'uk'),
    )
    form.value = { ...form.value, articleCode: '', name: '', sortOrder: 0 }
    message.value = `Артикул «${created.articleCode} — ${created.name}» додано до каталогу.`
  } catch (e) { error.value = e.message }
  finally { saving.value = false }
}

async function save(row) {
  if (saving.value) return
  const sortOrder = Number(row.sortOrder)
  if (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 100000) {
    error.value = 'Порядок сортування має бути цілим числом від 0 до 100000.'
    return
  }
  saving.value = true
  error.value = ''
  message.value = ''
  try {
    const updated = await updatePaspartuArticle(props.session.token, row.id, {
      active: row.active, sortOrder,
    })
    Object.assign(row, updated)
    message.value = `Зміни для «${row.articleCode}» збережено.`
    rows.value.sort((a, b) =>
      a.partNo - b.partNo || a.sortOrder - b.sortOrder || a.articleCode.localeCompare(b.articleCode, 'uk'),
    )
  } catch (e) {
    error.value = e.message
    await load()
  } finally { saving.value = false }
}

onMounted(load)
</script>

<template>
  <section class="paspartu-catalog">
    <h1>Каталог паспарту</h1>
    <p>Довідник артикулів і кольорів для звичайного та металізованого паспарту. Записи не є складськими матеріалами й не змінюють ціну або залишки.</p>
    <p v-if="!admin" role="alert">Керування каталогом доступне лише адміністратору.</p>
    <template v-else>
      <p v-if="error" class="error" role="alert">{{ error }}</p>
      <p v-if="message" class="message" role="status">{{ message }}</p>
      <form class="catalog-form" @submit.prevent="create">
        <h2>Додати артикул</h2>
        <div class="catalog-grid">
          <label>Тип паспарту
            <select v-model="form.partNo" :disabled="saving">
              <option value="5160">Звичайне</option>
              <option value="28010">Металізоване</option>
            </select>
          </label>
          <label>Артикул виробника
            <input v-model="form.articleCode" maxlength="64" required autocomplete="off" placeholder="Наприклад, 1234">
          </label>
          <label>Назва / колір
            <input v-model="form.name" maxlength="120" required autocomplete="off" placeholder="Наприклад, Слонова кістка">
          </label>
          <label>Порядок сортування
            <input v-model.number="form.sortOrder" type="number" min="0" max="100000" step="1" required>
          </label>
        </div>
        <div class="actions">
          <button type="submit" :disabled="saving">Додати до каталогу</button>
          <button type="button" :disabled="loading || saving" @click="load">Оновити список</button>
        </div>
      </form>
      <h2>Наявні артикули</h2>
      <p v-if="loading">Завантаження каталогу…</p>
      <p v-else-if="!rows.length">Каталог поки порожній. Додайте перші артикули з фактичного переліку виробника.</p>
      <div v-else class="catalog-table">
        <table>
          <thead><tr><th>Тип</th><th>Артикул</th><th>Назва / колір</th><th>Порядок</th><th>Статус</th><th></th></tr></thead>
          <tbody>
            <tr v-for="row in rows" :key="row.id">
              <td>{{ typeName(row.partNo) }}</td>
              <td>{{ row.articleCode }}</td>
              <td>{{ row.name }}</td>
              <td><input v-model.number="row.sortOrder" type="number" min="0" max="100000" step="1" :disabled="saving" aria-label="Порядок сортування"></td>
              <td><label class="active-toggle"><input v-model="row.active" type="checkbox" :disabled="saving">{{ row.active ? 'Активний' : 'Неактивний' }}</label></td>
              <td><button type="button" :disabled="saving" @click="save(row)">Зберегти</button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="hint">Артикул і назву після створення не редагуємо, щоб не змінювати історичні замовлення. Непотрібні позиції деактивуйте — вони залишаться доступними для перегляду старих замовлень.</p>
    </template>
  </section>
</template>

<style scoped>
.paspartu-catalog{padding:24px;min-width:0}
.catalog-form{margin:18px 0 28px;padding:18px;border:1px solid #d5c7ad;border-radius:9px;background:#faf7f0}
.catalog-form h2{margin-top:0}
.catalog-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,210px),1fr));gap:12px}
.catalog-grid label{display:grid;gap:6px}
.catalog-grid input,.catalog-grid select{width:100%;box-sizing:border-box}
.actions{display:flex;gap:10px;flex-wrap:wrap;margin-top:14px}
.catalog-table{overflow:auto}
table{width:100%;border-collapse:collapse}
th,td{text-align:left;padding:9px;border-bottom:1px solid #ddd;white-space:nowrap}
td input[type=number]{width:90px}
.active-toggle{display:flex;align-items:center;gap:7px}
button,input,select{font:inherit;padding:8px;border:1px solid #ccd5dd;border-radius:6px}
button{cursor:pointer}
button:disabled{opacity:.5}
.error{color:#a22}.message{color:#276039}.hint{font-size:13px;color:#526875}
</style>
