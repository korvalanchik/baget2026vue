<script setup>
import { leadTimeSettings } from '../services/leadTimeSettings.js'
import { addWorkingDays, kyivToday, leadTime, shortageMaterials } from '../calculation/leadTime.js' 
import PriceApprovalPanel from './PriceApprovalPanel.vue'
import CustomerFinancePanel from './CustomerFinancePanel.vue'
import { canAcceptCustomerPayment } from '../services/customerPayments.js'

import { newRequestKey } from '../services/requestKey.js'
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  watch,
} from "vue";
import { searchCustomers } from "../services/orders.js";
import { customerSearchHint, CUSTOMER_SEARCH_DEBOUNCE_MS, isCustomerSearchReady, normalizeCustomerSearchQuery } from "../calculation/customerSearch.js";
import { calculatedOrder } from "../services/calculatedOrders.js";
import { paspartuArticles } from "../services/paspartuArticles.js";
import { openPreliminaryOrderInvoice } from "../services/preliminaryOrderInvoice.js";
import {
  buildOrderDraft,
  restoreOrderDraft,
} from "../calculation/orderDraft.js";
import FrameAutocomplete from "./FrameAutocomplete.vue";
import { loadOrderCatalog } from "../services/orders.js";
import { previewEstimate } from "../services/calculations.js";
import {
  buildEstimate,
  duplicateArtwork,
  groups,
  hangers,
  newArtwork,
  underframes,
  artworkTypes,
  sectionTitle,
  verifyCordChoices,
} from "../calculation/estimate.js";

const props = defineProps({ session: { type: Object, required: true }, initialCustomer: { type: Object, default: null } });
let nextId = 1;
const artworks = ref([newArtwork(`art-${nextId++}`)]);
const profiles = ref([]);
const catalogBusy = ref(false);
const catalogError = ref("");
const paspartuCatalog = ref({ 5160: [], 28010: [] });
const paspartuCatalogBusy = ref(false);
const paspartuCatalogError = ref("");
const busy = ref(false);
const error = ref("");
const result = ref(null);
const details = reactive({
  custNo: "",
  company: "",
  phone: "",
  address: "",
  notice: "",
  dueDate: "",
});
const customerMatches = ref([]);
const customerSearchQuery = ref("");
const customerSearchMessage = ref("");
const searchingCustomers = ref(false);
const activeCustomerMatch = ref(-1);
let customerSearchController = null;
const deadlineApprovalAgreed = ref(false);
const approvalCutoffDate = computed(() => addWorkingDays(deadlineStart.value, 5));
const deadlineApprovalRequired = computed(() =>
  Boolean(details.dueDate && approvalCutoffDate.value && details.dueDate < approvalCutoffDate.value),
);
let customerSearchTimer;
const orderBusy = ref(false);
const preliminaryInvoiceBusy = ref(false);
const savedOrder = ref(null);
const savedDirty = ref(false);
const deadlineStart = ref(kyivToday());
const shortages = computed(() => shortageMaterials(savedOrder.value));
const leadConfig = ref(null), leadError = ref(''), leadBusy = ref(false);
async function loadLeadSettings() {
 if (leadBusy.value) return;
 leadBusy.value = true; leadError.value = ''; leadConfig.value = null;
 try { leadConfig.value = await leadTimeSettings(props.session.token); } catch (e) { leadError.value = e.message; } finally { leadBusy.value = false; }
}
const timing = computed(() => leadConfig.value ? leadTime(details.dueDate, deadlineStart.value, shortages.value.length > 0, leadConfig.value) : {});
const shortDate = value => value ? value.split('-').reverse().join('.') : '';
function formatApprovalTime(value) {
  if (!value) return "";
  return new Intl.DateTimeFormat("uk-UA", {
    dateStyle: "short",
    timeStyle: "short",
    timeZone: "Europe/Kyiv",
  }).format(new Date(value));
}
function applySuggestedDate() {
  if (!leadConfig.value || orderBusy.value || (savedOrder.value && savedOrder.value.statusOrder !== 1)) return;
  details.dueDate = timing.value.target;
}
const openNumber = ref("");
const orderMessage = ref("");
let requestKey = newRequestKey();
let restoring = false;
const localDraftKey = `baget.order-draft.v1.${encodeURIComponent(props.session.nickname || props.session.name || "user")}.${encodeURIComponent(String(props.session.branch.id ?? props.session.branch.name ?? "branch"))}`;
let draftSaveTimer = null;
let customerSearchGeneration = 0;
watch(
  customerSearchQuery,
  (value) => {
    clearTimeout(customerSearchTimer);
    const generation = ++customerSearchGeneration;
    customerSearchController?.abort();
    customerSearchController = null;
    const query = normalizeCustomerSearchQuery(value);
    customerMatches.value = [];
    activeCustomerMatch.value = -1;
    customerSearchMessage.value = "";
    searchingCustomers.value = false;
    if (!query) return;
    if (!isCustomerSearchReady(query)) {
      customerSearchMessage.value = customerSearchHint(query);
      return;
    }
    customerSearchTimer = setTimeout(() => findCustomers(query, generation), CUSTOMER_SEARCH_DEBOUNCE_MS);
  },
);
watch(
  () => details.dueDate,
  (next, previous) => {
    if (!restoring && next !== previous) deadlineApprovalAgreed.value = false;
  },
);
watch(deadlineApprovalAgreed, () => {
  if (!restoring) changedDraft();
});
function hasMeaningfulDraft() {
  const emptyArtwork = newArtwork("empty");
  const artworkChanged = artworks.value.length !== 1 || artworks.value.some(artwork =>
    Object.keys(emptyArtwork).some(key => key !== "id" && JSON.stringify(artwork[key]) !== JSON.stringify(emptyArtwork[key])),
  );
  return artworkChanged || Object.values(details).some(value => String(value ?? "").trim()) || deadlineApprovalAgreed.value;
}
function clearLocalDraft() {
  clearTimeout(draftSaveTimer);
  draftSaveTimer = null;
  try { window.sessionStorage.removeItem(localDraftKey); } catch { /* Сховище може бути недоступним. */ }
}
function saveLocalDraft() {
  draftSaveTimer = null;
  if (savedOrder.value || !hasMeaningfulDraft()) {
    if (!savedOrder.value) clearLocalDraft();
    return;
  }
  try {
    window.sessionStorage.setItem(localDraftKey, JSON.stringify({
      version: 1,
      updatedAt: Date.now(),
      artworks: artworks.value,
      details: { ...details },
      deadlineApprovalAgreed: deadlineApprovalAgreed.value,
      openNumber: openNumber.value,
    }));
  } catch {
    // Переповнене або недоступне сховище не повинно блокувати роботу з формою.
  }
}
function scheduleLocalDraftSave() {
  if (restoring || savedOrder.value) return;
  clearTimeout(draftSaveTimer);
  draftSaveTimer = setTimeout(saveLocalDraft, 350);
}
function restoreLocalDraft() {
  let draft;
  try { draft = JSON.parse(window.sessionStorage.getItem(localDraftKey) || "null"); }
  catch { clearLocalDraft(); return; }
  if (draft?.version !== 1 || !Array.isArray(draft.artworks) || !draft.artworks.length || !draft.details) return;
  restoring = true;
  try {
    artworks.value = draft.artworks;
    Object.assign(details, {
      custNo: draft.details.custNo || "",
      company: draft.details.company || "",
      phone: draft.details.phone || "",
      address: draft.details.address || "",
      notice: draft.details.notice || "",
      dueDate: draft.details.dueDate || "",
    });
    deadlineApprovalAgreed.value = draft.deadlineApprovalAgreed === true;
    openNumber.value = draft.openNumber || "";
    nextId = Math.max(0, ...artworks.value.map(artwork => Number(String(artwork.id).replace("art-", "")) || 0)) + 1;
    orderMessage.value = "Чернетку замовлення відновлено з поточного сеансу.";
  } catch {
    clearLocalDraft();
  } finally {
    restoring = false;
  }
}
function preventOrderLeave(event) {
  if (savedDirty.value || (!savedOrder.value && hasMeaningfulDraft())) {
    event.preventDefault();
    event.returnValue = "";
  }
}
function changedDraft() {
  if (restoring) return;
  requestKey = newRequestKey();
  if (savedOrder.value) savedDirty.value = true;
  orderMessage.value = "";
  scheduleLocalDraftSave();
}
// Clear an unavailable option when its material context changes.
watch(artworks, () => {
  for (const a of artworks.value) {
    if (a.antiFrame && (a.withFrame || a.underframePartNo || !a.glass.length || !a.backings.some(x => Number(x.partNo) === 4460))) a.antiFrame = false;
  }
}, { deep: true, flush: "sync" });
watch(artworks, changedDraft, { deep: true, flush: "sync" });
watch(details, changedDraft, { deep: true, flush: "sync" });
async function findCustomers(query = customerSearchQuery.value, generation = customerSearchGeneration) {
  query = normalizeCustomerSearchQuery(query);
  if (!isCustomerSearchReady(query) || searchingCustomers.value) return;
  customerSearchController?.abort();
  const controller = new AbortController();
  customerSearchController = controller;
  searchingCustomers.value = true;
  customerSearchMessage.value = "";
  try {
    const found = await searchCustomers(props.session.token, query, controller.signal);
    if (generation === customerSearchGeneration) {
      customerMatches.value = found;
      activeCustomerMatch.value = -1;
      customerSearchMessage.value = found.length ? "" : "Клієнтів не знайдено.";
    }
  } catch (e) {
    if (generation === customerSearchGeneration && e.name !== "AbortError") {
      customerMatches.value = [];
      activeCustomerMatch.value = -1;
      customerSearchMessage.value = e.message;
    }
  } finally {
    if (generation === customerSearchGeneration) {
      searchingCustomers.value = false;
      if (customerSearchController === controller) customerSearchController = null;
    }
  }
}
function handleCustomerSearchKeydown(event) {
  if (event.key === "Escape") {
    clearTimeout(customerSearchTimer);
    customerSearchGeneration++;
    customerSearchController?.abort();
    customerSearchController = null;
    searchingCustomers.value = false;
    customerMatches.value = [];
    activeCustomerMatch.value = -1;
    return;
  }
  if (event.key === "ArrowDown" || event.key === "ArrowUp") {
    if (!customerMatches.value.length) return;
    event.preventDefault();
    const count = customerMatches.value.length;
    activeCustomerMatch.value = event.key === "ArrowDown"
      ? (activeCustomerMatch.value + 1) % count
      : activeCustomerMatch.value <= 0 ? count - 1 : activeCustomerMatch.value - 1;
    return;
  }
  if (event.key === "Enter") {
    event.preventDefault();
    if (activeCustomerMatch.value >= 0 && customerMatches.value[activeCustomerMatch.value]) {
      chooseCustomer(customerMatches.value[activeCustomerMatch.value]);
      return;
    }
    clearTimeout(customerSearchTimer);
    if (customerMatches.value.length) {
      chooseCustomer(customerMatches.value[activeCustomerMatch.value >= 0 ? activeCustomerMatch.value : 0]);
      return;
    }
    void findCustomers(customerSearchQuery.value, customerSearchGeneration);
  }
}
function clearSelectedCustomer() {
  details.custNo = "";
  details.company = "";
  details.phone = "";
  details.address = "";
  customerMatches.value = [];
  activeCustomerMatch.value = -1;
}
function chooseCustomer(c) {
  Object.assign(details, {
    custNo: c.custNo,
    company: c.company || c.contact || "",
    phone: c.mobile || c.phone || "",
    address: c.addr1 || "",
  });
  customerMatches.value = [];
  activeCustomerMatch.value = -1;
  customerSearchQuery.value = "";
  customerSearchMessage.value = "";
}
let initialCustomerGeneration = 0;
let initialCustomerController = null;
async function applyInitialCustomer(customer) {
  const custNo = customer?.custNo ?? customer?.customerId;
  if (!custNo) return;
  if (String(details.custNo) === String(custNo) && !savedOrder.value) return;

  const hasExistingWork = Boolean(savedOrder.value || hasMeaningfulDraft());
  if (hasExistingWork && !window.confirm(
    "У формі вже є замовлення або незбережена чернетка. Очистити її та перейти до створення замовлення для вибраного клієнта?"
  )) {
    orderMessage.value = "Поточну чернетку залишено без змін. Щоб оформити замовлення для клієнта з CRM, натисніть «Очистити» або повторіть дію після завершення поточної роботи.";
    return;
  }
  if (hasExistingWork) {
    savedDirty.value = false;
    reset();
  }

  initialCustomerController?.abort();
  initialCustomerController = null;
  const generation = ++initialCustomerGeneration;
  customerSearchGeneration++;
  customerSearchController?.abort();
  customerSearchController = null;
  clearTimeout(customerSearchTimer);
  customerMatches.value = [];
  customerSearchQuery.value = "";
  customerSearchMessage.value = "";
  searchingCustomers.value = false;
  restoring = true;
  Object.assign(details, {
    custNo: String(custNo),
    company: customer.company || customer.contact || "",
    phone: customer.phone || customer.mobile || "",
    address: customer.address || customer.addr1 || "",
    notice: "",
    dueDate: "",
  });
  restoring = false;
  deadlineApprovalAgreed.value = false;
  requestKey = newRequestKey();
  orderMessage.value = `Клієнта ${details.company || `№${custNo}`} підставлено з CRM. Перевірте дані та додайте вироби.`;
  changedDraft();

  if (details.address) return;
  const lookupController = new AbortController();
  initialCustomerController = lookupController;
  const queries = [...new Set([details.phone, details.company].filter(Boolean))];
  try {
    for (const query of queries) {
      try {
        const found = await searchCustomers(props.session.token, query, lookupController.signal);
        if (lookupController.signal.aborted || generation !== initialCustomerGeneration || String(details.custNo) !== String(custNo)) return;
        const match = found.find(item => String(item.custNo) === String(custNo));
        if (match?.addr1) {
          details.address = match.addr1;
          orderMessage.value = `Клієнта ${details.company || `№${custNo}`} та його адресу підставлено з CRM.`;
          return;
        }
      } catch (e) {
        if (lookupController.signal.aborted || e.name === "AbortError") return;
        // Continue with the company lookup if the phone search is unavailable.
      }
    }
  } finally {
    if (initialCustomerController === lookupController) initialCustomerController = null;
  }
}
function acceptSaved(order, restore = false) {
  const forms = restore ? restoreOrderDraft(order) : null;
  restoring = true;
  if (restore) {
    artworks.value = forms;
    Object.assign(details, {
      custNo: order.custNo,
      company: order.company || "",
      phone: order.phone || "",
      address: order.address || "",
      notice: order.notice || "",
      dueDate: order.dueDate || "",
    });
    nextId =
      Math.max(0, ...forms.map((a) => Number(a.id.replace("art-", "")) || 0)) +
      1;
  } else {
    Object.assign(details, {
      custNo: order.custNo,
      company: order.company || "",
      phone: order.phone || "",
      address: order.address || "",
    });
  }
  clearLocalDraft();
  savedOrder.value = order;
  deadlineApprovalAgreed.value = order.deadlineApprovalStatus === "APPROVED";
  savedDirty.value = false;
  openNumber.value = String(order.orderNo);
  restoring = false;
}
async function openPreliminaryInvoice() {
  if (!savedOrder.value || savedOrder.value.commerceMode !== "RESELLER" || preliminaryInvoiceBusy.value) return;
  preliminaryInvoiceBusy.value = true;
  error.value = "";
  try { await openPreliminaryOrderInvoice(props.session.token, savedOrder.value.orderNo); }
  catch (e) { error.value = e.message; }
  finally { preliminaryInvoiceBusy.value = false; }
}
async function saveOrder() {
  deadlineStart.value = kyivToday();
  if (orderBusy.value) return;
  error.value = "";
  let payload;
  try {
    payload = buildOrderDraft(
      artworks.value,
      details,
      savedOrder.value?.branchName || props.session.branch.name,
      requestKey,
      savedOrder.value?.revision || 0,
    );
    payload.deadlineApprovedWithWorkshop = deadlineApprovalAgreed.value;
  } catch (e) {
    error.value = e.message;
    return;
  }
  if (!savedOrder.value) saveLocalDraft();
  orderBusy.value = true;
  invalidate();
  try {
    const order = await calculatedOrder(
      props.session.token,
      savedOrder.value ? `/${savedOrder.value.orderNo}` : "",
      savedOrder.value ? "PUT" : "POST",
      payload,
    );
    acceptSaved(order);
    result.value = null;
    orderMessage.value = `Замовлення №${order.orderNo} збережено. Сума перерахована сервером; резерв створено на доступні матеріали.`;
  } catch (e) {
    error.value = e.message;
  } finally {
    orderBusy.value = false;
  }
}
async function openOrder() {
  if (orderBusy.value || !/^\d+$/.test(String(openNumber.value))) return;
  if (
    savedDirty.value &&
    !window.confirm("Відкрити замовлення й замінити незбережені зміни?")
  )
    return;
  orderBusy.value = true;
  error.value = "";
  try {
    acceptSaved(
      await calculatedOrder(props.session.token, `/${openNumber.value}`),
      true,
    );
    requestKey = newRequestKey();
    orderMessage.value = "Замовлення відкрито.";
  } catch (e) {
    error.value = e.message;
  } finally {
    orderBusy.value = false;
  }
}
async function reserveAgain() {
  deadlineStart.value = kyivToday();
  if (orderBusy.value || !savedOrder.value) return;
  orderBusy.value = true;
  error.value = "";
  try {
    const refreshed = await calculatedOrder(
      props.session.token,
      `/${savedOrder.value.orderNo}/reserve`,
      "POST",
    );
    if (refreshed.revision !== savedOrder.value.revision)
      throw new Error(
        "Замовлення змінено іншим користувачем. Відкрийте його повторно.",
      );
    savedOrder.value = refreshed;
    orderMessage.value = "Резерв перевірено за поточними залишками.";
  } catch (e) {
    error.value = e.message;
  } finally {
    orderBusy.value = false;
  }
}
async function cancelOrder() {
  if (orderBusy.value || !savedOrder.value) return;
  if (
    !window.confirm(
      "Скасувати замовлення та звільнити резерв? Повернення оплати й речей клієнта оформлюються окремо.",
    )
  )
    return;
  orderBusy.value = true;
  error.value = "";
  try {
    acceptSaved(
      await calculatedOrder(
        props.session.token,
        `/${savedOrder.value.orderNo}/cancel`,
        "POST",
        { expectedRevision: savedOrder.value.revision },
      ),
    );
    orderMessage.value =
      "Замовлення скасовано. Резерв звільнено. Оплати й речі клієнта потребують окремого врегулювання.";
  } catch (e) {
    error.value = e.message;
  } finally {
    orderBusy.value = false;
  }
}
let controller;
let revision = 0;
let autoCalculateTimer = null;
const resultStale = ref(false);
const calculationStatus = computed(() => {
  if (validation.value) return resultStale.value
    ? `Попередня сума неактуальна. ${validation.value}`
    : validation.value;
  if (busy.value) return "Перераховуємо кошторис…";
  if (error.value && resultStale.value) return "Не вдалося оновити кошторис. Попередня сума неактуальна.";
  if (resultStale.value) return "Параметри змінено. Очікуємо актуальний розрахунок.";
  return result.value ? "Кошторис актуальний" : "Кошторис ще не розраховано";
});
const calculation = (item) => item.product || item.mounting;
const marginFields = [
  ["leftMm", "Ліве"],
  ["rightMm", "Праве"],
  ["topMm", "Верхнє"],
  ["bottomMm", "Нижнє"],
];
const roles = {
  FRAME: "Рама",
  CUSTOMER_FRAME_MANUFACTURE: "Виготовлення рами з матеріалу замовника",
  GLASS: "Скло",
  MIRROR: "Дзеркало",
  MAT: "Паспарту",
  BACKING: "Задник",
  HANGER: "Підвіс",
  CORD: "Шнур",
  POZZI: "Лапки",
  MIRROR_GLUE: "Термосклейка",
  UNDERFRAME: "Підрамник",
  CROSSBAR: "Перемичка",
  CANVAS: "Полотно",
  STRETCH_MATERIAL: "Матеріал натяжки",
  STRETCH_WORK: "Робота з натяжки",
  PASPARTU_STANDARD_CUT: "Стандартний виріз паспарту",
  PASPARTU_OVAL_CUT: "Овальний виріз паспарту",
};
const units = { METER: "м", SQUARE_METER: "м²", PIECE: "шт." };
const money = (value) =>
  new Intl.NumberFormat("uk-UA", { style: "currency", currency: "UAH" }).format(
    value,
  );
const amount = (value) =>
  new Intl.NumberFormat("uk-UA", { maximumFractionDigits: 6 }).format(value);
const validation = computed(() => {
  try {
    buildEstimate(artworks.value);
    return "";
  } catch (e) {
    return e.message;
  }
});
function invalidate() {
  clearTimeout(autoCalculateTimer);
  autoCalculateTimer = null;
  revision++;
  controller?.abort();
  controller = null;
  busy.value = false;
  if (result.value) resultStale.value = true;
  error.value = "";
}
function scheduleAutoCalculate() {
  clearTimeout(autoCalculateTimer);
  if (restoring || validation.value) return;
  autoCalculateTimer = setTimeout(() => {
    autoCalculateTimer = null;
    if (!validation.value && !orderBusy.value) void calculate();
  }, 500);
}
watch(artworks, () => {
  invalidate();
  scheduleAutoCalculate();
}, { deep: true, flush: "sync" });
watch(
  () => props.session.token,
  () => {
    invalidate();
    loadCatalog();
    loadPaspartuCatalog();
  },
);
async function loadCatalog(forceRefresh = false) {
  const token = props.session.token;
  catalogBusy.value = true;
  catalogError.value = "";
  try {
    const catalog = await loadOrderCatalog(token, true, { forceRefresh });
    if (token === props.session.token)
      profiles.value = catalog.profileParts || [];
  } catch (e) {
    if (token === props.session.token) catalogError.value = e.message;
  } finally {
    if (token === props.session.token) catalogBusy.value = false;
  }
}
async function loadPaspartuCatalog(forceRefresh = false) {
  const token = props.session.token;
  paspartuCatalogBusy.value = true;
  paspartuCatalogError.value = "";
  try {
    const [ordinary, metallic] = await Promise.all([
      paspartuArticles(token, 5160, { forceRefresh }),
      paspartuArticles(token, 28010, { forceRefresh }),
    ]);
    if (token === props.session.token) {
      paspartuCatalog.value = { 5160: ordinary, 28010: metallic };
    }
  } catch (e) {
    if (token === props.session.token) paspartuCatalogError.value = e.message;
  } finally {
    if (token === props.session.token) paspartuCatalogBusy.value = false;
  }
}
async function refreshCatalogs() {
  await Promise.all([loadCatalog(true), loadPaspartuCatalog(true)]);
}
function articleOptions(partNo) {
  return paspartuCatalog.value[Number(partNo)] || [];
}
function changeMatPart(sheet) {
  const selected = articleOptions(sheet.partNo).some(
    (article) => Number(article.id) === Number(sheet.paspartuArticleId),
  );
  if (!selected) sheet.paspartuArticleId = null;
}
function syncEqualMargins(artwork) {
  const value = artwork.margins.leftMm;
  artwork.margins.rightMm = value;
  artwork.margins.topMm = value;
  artwork.margins.bottomMm = value;
}
function toggleEqualMargins(artwork) {
  if (artwork.sameMargins) syncEqualMargins(artwork);
}
function addSheet(artwork, group) {
  const choice = group.parts.find(
    ([id]) => !artwork[group.key].some((s) => Number(s.partNo) === id),
  );
  if (choice)
    artwork[group.key].push({
      partNo: choice[0],
      quantityPerProduct: 1,
      ...(group.key === "mats" ? { paspartuArticleId: null, materialSource: "STOCK" } : {}),
    });
}
function outerSize(a) {
  const m = a.mats.length ? a.margins : {};
  return `${amount(Number(a.widthMm) + Number(m.leftMm || 0) + Number(m.rightMm || 0))} × ${amount(Number(a.heightMm) + Number(m.topMm || 0) + Number(m.bottomMm || 0))} мм`;
}
async function calculate() {
  clearTimeout(autoCalculateTimer);
  autoCalculateTimer = null;
  error.value = "";
  let payload;
  try {
    payload = buildEstimate(artworks.value);
  } catch (e) {
    error.value = e.message;
    return;
  }
  controller?.abort();
  controller = new AbortController();
  const current = ++revision;
  busy.value = true;
  if (result.value) resultStale.value = true;
  try {
    const response = await previewEstimate(
      props.session.token,
      payload,
      controller.signal,
      savedOrder.value?.branchName || props.session.branch.name,
      savedOrder.value?.orderNo,
    );
    if (current === revision) {
      verifyCordChoices(response, payload);
      result.value = response;
      resultStale.value = false;
    }
  } catch (e) {
    if (current === revision && e.name !== "AbortError") {
      const index = artworks.value.findIndex(
        (a) => a.id === e.clientItemId?.split("--")[0],
      );
      error.value = `${index >= 0 ? `Виріб ${index + 1}: ` : ""}${e.message}${e.code ? ` (${e.code})` : ""}`;
    }
  } finally {
    if (current === revision) busy.value = false;
  }
}
function reset() {
  if (savedDirty.value && !window.confirm("Очистити незбережені зміни?"))
    return;
  clearTimeout(autoCalculateTimer);
  autoCalculateTimer = null;
  initialCustomerGeneration++;
  initialCustomerController?.abort();
  initialCustomerController = null;
  deadlineStart.value = kyivToday();
  clearLocalDraft();
  savedOrder.value = null;
  savedDirty.value = false;
  Object.assign(details, {
    custNo: "",
    company: "",
    phone: "",
    address: "",
    notice: "",
    dueDate: "",
  });
  customerSearchGeneration++;
  customerSearchController?.abort();
  customerSearchController = null;
  clearTimeout(customerSearchTimer);
  searchingCustomers.value = false;
  customerMatches.value = [];
  activeCustomerMatch.value = -1;
  customerSearchQuery.value = "";
  customerSearchMessage.value = "";
  deadlineApprovalAgreed.value = false;
  requestKey = newRequestKey();
  openNumber.value = "";
  orderMessage.value = "";
  artworks.value = [newArtwork(`art-${nextId++}`)];
  result.value = null;
  resultStale.value = false;
}
function duplicateArtworkAfter(index) {
  if (artworks.value.length >= 50) return;
  const source = artworks.value[index];
  if (!source) return;
  const copy = duplicateArtwork(source, `art-${nextId++}`);
  artworks.value.splice(index + 1, 0, copy);
}
onMounted(() => {
  restoreLocalDraft();
  window.addEventListener("beforeunload", preventOrderLeave);
  loadCatalog();
  if (props.initialCustomer) void applyInitialCustomer(props.initialCustomer);
});
watch(() => props.initialCustomer, customer => {
  if (customer) void applyInitialCustomer(customer);
});
onMounted(loadPaspartuCatalog);
onMounted(loadLeadSettings);
onBeforeUnmount(() => {
  revision++;
  controller?.abort();
  clearTimeout(autoCalculateTimer);
  clearTimeout(customerSearchTimer);
  customerSearchController?.abort();
  initialCustomerController?.abort();
  clearTimeout(draftSaveTimer);
  window.removeEventListener("beforeunload", preventOrderLeave);
});
</script>

<template>
  <section class="order-page estimate-page">
    <header class="page-head">
      <div>
        <h1>Розрахунок оформлення</h1>
        <p>
          Розміри → матеріали → кошторис. Усі розміри вказуйте в міліметрах.
        </p>
      </div>
    </header>
    <p class="estimate-note">
      Попередній розрахунок. Замовлення та резерв створюються після збереження.
    </p>
    <div class="catalog-toolbar">
      <p v-if="catalogBusy || paspartuCatalogBusy" role="status">
        Оновлюємо каталоги…
      </p>
      <button
        type="button"
        :disabled="catalogBusy || paspartuCatalogBusy"
        @click="refreshCatalogs"
      >
        Оновити каталоги
      </button>
    </div>
    <p v-if="paspartuCatalogError" role="alert" class="form-message">
      {{ paspartuCatalogError }}
      <button type="button" @click="loadPaspartuCatalog(true)">Повторити завантаження артикулів</button>
    </p>
    <p v-if="catalogError" role="alert" class="form-message">
      {{ catalogError }}
      <button type="button" @click="loadCatalog(true)">Повторити</button>
    </p>
    <div class="estimate-actions open-order">
      <label
        >Відкрити замовлення №<input
          v-model="openNumber"
          inputmode="numeric"
          :disabled="orderBusy"
          @keydown.enter.prevent="openOrder"
      /></label>
      <button type="button" :disabled="orderBusy" @click="openOrder">
        Відкрити
      </button>
    </div>
    <form @submit.prevent="calculate">
      <fieldset
        class="order-edit-fields"
        :disabled="orderBusy || (savedOrder && savedOrder.statusOrder !== 1)"
      >
        <section class="form-card">
          <h2>
            {{
              savedOrder
                ? `Замовлення №${savedOrder.orderNo}`
                : "Дані замовлення"
            }}
          </h2>
          <p>
            Філія: {{ savedOrder?.branchName || props.session.branch.name }}
          </p>
          <div v-if="!savedOrder" class="customer-lookup">
            <label class="customer-search-label"
              >Пошук клієнта за телефоном, ім’ям або назвою компанії<input
                v-model="customerSearchQuery"
                type="search"
                autocomplete="off"
                placeholder="Введіть телефон, ім’я чи назву компанії"
                maxlength="100"
                @keydown="handleCustomerSearchKeydown"
            /></label>
            <p class="customer-search-hint">Пошук запускається автоматично: від 3 символів для імені/назви або від 4 цифр для телефону.</p>
            <p v-if="searchingCustomers" class="estimate-muted" role="status">Шукаємо клієнтів…</p>
            <div v-if="customerMatches.length" class="customer-lookup-results">
              <button v-for="(c, index) in customerMatches" :key="c.custNo" type="button" :class="{ active: activeCustomerMatch === index }" :aria-selected="activeCustomerMatch === index" @mouseenter="activeCustomerMatch = index" @click="chooseCustomer(c)">
                <strong>{{ c.company || c.contact || ("Клієнт №" + c.custNo) }}</strong>
                <span>{{ [c.contact && c.contact !== c.company ? c.contact : "", c.mobile || c.phone, c.addr1].filter(Boolean).join(" · ") }}</span>
              </button>
            </div>
            <p v-if="customerSearchMessage" class="estimate-muted" role="status">{{ customerSearchMessage }}</p>
          </div>
          <div class="estimate-grid customer-grid">
            <label
              >Телефон<input
                v-model="details.phone"
                maxlength="32"
                type="tel"
                :readonly="Boolean(savedOrder || details.custNo)"
            /></label>
            <label
              >Ім’я / компанія<input
                v-model="details.company"
                maxlength="30"
                :readonly="Boolean(savedOrder || details.custNo)"
            /></label>
            <label
              >Адреса<input
                v-model="details.address"
                maxlength="30"
                :readonly="Boolean(savedOrder || details.custNo)"
            /></label>
            <label
              >Строк готовності<input v-model="details.dueDate" type="date"
            /></label>
          </div>
          <p v-if="leadError" role="alert">{{ leadError }}. Рекомендовані строки недоступні.</p><button type="button" :disabled="leadBusy" @click="loadLeadSettings">{{ leadBusy ? 'Завантаження строків…' : 'Оновити строки виконання' }}</button>
          <aside v-if="deadlineApprovalRequired" class="deadline-info deadline-warning" aria-live="polite">
            <strong>Треба погодити строки з майстернею</strong>
            <p>Обрана дата — {{ shortDate(details.dueDate) }} — раніше, ніж через 5 робочих днів (орієнтир: {{ shortDate(approvalCutoffDate) }}).</p>
            <template v-if="deadlineApprovalAgreed">
              <p v-if="savedOrder?.deadlineApprovalStatus === 'APPROVED' && !savedDirty">
                Погоджено: {{ savedOrder.deadlineApprovedBy || "користувач" }} · {{ formatApprovalTime(savedOrder.deadlineApprovedAt) }}.
              </p>
              <p v-else>Погоджено з майстернею. Хто й коли погодив, буде записано після збереження замовлення.</p>
            </template>
            <template v-else>
              <p v-if="savedOrder?.deadlineApprovalStatus === 'PENDING'">Статус погодження: очікує підтвердження.</p>
              <button type="button" :disabled="orderBusy" @click="deadlineApprovalAgreed = true">Погоджено</button>
            </template>
          </aside>
          <aside v-if="leadConfig" class="deadline-info" :class="{ 'deadline-warning': timing.warning || shortages.length }" aria-live="polite">
            <strong>Строк виконання: {{ leadConfig.minDays }}–{{ leadConfig.normalDays }} робочих днів</strong>
            <p>Від сьогодні: {{ shortDate(timing.earliest) }}–{{ shortDate(timing.normal) }}. Робочі дні: понеділок–п’ятниця, день оформлення не враховується.</p>
            <p v-if="!savedOrder">Наявність матеріалів буде перевірено під час збереження та резервування.</p>
            <template v-if="shortages.length">
              <p><strong>У резерві є дефіцит. Орієнтир готовності — {{ leadConfig.shortageDays }} робочих днів: {{ shortDate(timing.extended) }}.</strong> Строк залежить від постачання. Узгодьте його з клієнтом або замініть матеріал.</p>
              <ul><li v-for="m in shortages" :key="`${m.productId}-${m.partNo}`">{{ m.productName }} · {{ m.description }}: не вистачає {{ amount(m.shortage) }} {{ units[m.unit] || m.unit }}</li></ul>
              <div v-if="savedOrder.commerceMode === 'RESELLER'" class="estimate-actions">
        <button type="button" :disabled="preliminaryInvoiceBusy || orderBusy" @click="openPreliminaryInvoice">{{ preliminaryInvoiceBusy ? 'Формуємо PDF…' : 'Попередній рахунок (PDF)' }}</button>
        <span class="estimate-muted">Інформаційний документ за поточним збереженим станом замовлення.</span>
      </div>
      <p v-if="savedDirty">Склад або дані змінено. Дефіцит показано за останнім збереженим резервом; збережіть зміни для повторної перевірки.</p>
            </template>
            <p v-if="timing.warning && !deadlineApprovalRequired" role="alert">Обрана дата раніша за {{ shortages.length ? leadConfig.shortageDays : leadConfig.minDays }} робочих днів. Можлива затримка виконання.</p>
            <button v-if="timing.warning || (!details.dueDate && shortages.length)" type="button" @click="applySuggestedDate">Встановити {{ shortDate(timing.target) }}</button>
            <p v-if="savedOrder && savedDirty">Щоб зафіксувати нову дату, збережіть зміни замовлення.</p>
          </aside>
          <div v-if="!savedOrder && details.custNo" class="estimate-actions">
            <button type="button" @click="clearSelectedCustomer">Очистити вибір клієнта</button>
          </div>
          <p v-if="!details.custNo" class="estimate-muted">
            Якщо не обрати знайденого клієнта, під час збереження буде створено
            нового.
          </p>
          <label
            >Примітка до замовлення<textarea
              v-model="details.notice"
              maxlength="100"
              rows="1"
            ></textarea>
          </label>
        </section>
        <section
          v-for="(a, index) in artworks"
          :key="a.id"
          class="form-card estimate-item"
        >
          <div class="estimate-heading">
            <h2>Виріб {{ index + 1 }}</h2>
            <div class="estimate-item-actions">
              <button
                type="button"
                :disabled="artworks.length >= 50"
                @click="duplicateArtworkAfter(index)"
              >
                Дублювати виріб
              </button>
              <button
                v-if="artworks.length > 1"
                type="button"
                @click="artworks.splice(index, 1)"
              >
                Видалити виріб
              </button>
            </div>
          </div>
          <label class="estimate-check"
            ><input v-model="a.withFrame" type="checkbox" /> Оформлення в
            раму</label
          >
          <div class="estimate-grid geometry-grid">
            <label
              >Ширина роботи, мм<input
                v-model="a.widthMm"
                required
                type="number"
                min="0.001"
                max="100000"
                step="0.001"
            /></label>
            <label
              >Висота роботи, мм<input
                v-model="a.heightMm"
                required
                type="number"
                min="0.001"
                max="100000"
                step="0.001"
            /></label>
            <label
              >Кількість виробів<input
                v-model="a.productQuantity"
                required
                type="number"
                min="1"
                max="10000"
                step="1"
            /></label>
            <FrameAutocomplete
              v-if="a.withFrame"
              v-model="a.framePartNo"
              class="estimate-frame"
              :profiles="profiles"
              :disabled="catalogBusy"
              :input-id="`${a.id}-frame`"
            />
            <label v-if="a.withFrame" class="estimate-check estimate-frame-source"
              ><input v-model="a.frameSource" type="checkbox" true-value="CUSTOMER" false-value="STOCK" /> Матеріал замовника
            </label>
          </div>
          <p v-if="a.withFrame && a.frameSource === 'CUSTOMER'" class="estimate-muted">
            Багет надає клієнт. Замість вартості багету буде нарахована комплексна робота з виготовлення рами.
          </p>
          <label class="product-note"
            >Примітка до виробу<textarea
              v-model="a.note"
              maxlength="500"
              rows="1"
              placeholder="Опис оформлення, прийняті речі клієнта…"
            ></textarea>
          </label>
          <p v-if="!a.withFrame" class="estimate-muted">Без рами: для підрамника доступні підвіси 099/силові та шнурок; для задника — крокодили. Антирама: скло/дзеркало та ДВП, без рами й підрамника.</p>
          <div class="estimate-groups">
            <fieldset v-for="group in groups" :key="group.key">
              <legend>{{ group.label }}</legend>
              <p v-if="!a[group.key].length" class="estimate-muted">
                Не вибрано
              </p>
              <div
                v-for="(sheet, si) in a[group.key]"
                :key="si"
                class="estimate-sheet"
                :class="{
                  'estimate-sheet--paspartu': group.key === 'mats',
                  'estimate-sheet--article': group.key === 'mats' && [5160, 28010].includes(Number(sheet.partNo)),
                }"
              >
                <label
                  >Матеріал<select v-model="sheet.partNo" @change="changeMatPart(sheet)">
                    <option
                      v-for="[id, name] in group.parts"
                      :key="id"
                      :value="id"
                      :disabled="
                        a[group.key].some(
                          (s, i) => i !== si && Number(s.partNo) === id,
                        )
                      "
                    >
                      {{ name }}
                    </option>
                    <option v-if="group.key === 'mats' && Number(sheet.partNo) === 29500" :value="29500">
                      Овальне паспарту (застарілий вибір)
                    </option>
                  </select></label
                >
                <label
                  v-if="group.key === 'mats' && [5160, 28010].includes(Number(sheet.partNo))"
                  >Артикул / колір
                  <select
                    v-model.number="sheet.paspartuArticleId"
                    :disabled="paspartuCatalogBusy"
                  >
                    <option :value="null">Майстер обирає</option>
                    <option
                      v-for="article in articleOptions(sheet.partNo).filter(item => item.active || Number(item.id) === Number(sheet.paspartuArticleId))"
                      :key="article.id"
                      :value="article.id"
                      :disabled="!article.active"
                    >
                      {{ article.articleCode }} — {{ article.name }}{{ article.active ? "" : " (неактивний)" }}
                    </option>
                  </select>
                </label>
                <label v-if="group.key === 'mats'" class="estimate-check"
                  ><input v-model="sheet.materialSource" type="checkbox" true-value="CUSTOMER" false-value="STOCK" /> Матеріал замовника
                </label>
                <label
                  >Шарів<input
                    v-model="sheet.quantityPerProduct"
                    class="compact-quantity"
                    required
                    type="number"
                    min="1"
                    max="10000"
                    step="1"
                /></label>
                <button
                  type="button"
                  class="estimate-sheet-remove"
                  :aria-label="`Видалити матеріал із групи ${group.label}`"
                  @click="a[group.key].splice(si, 1)"
                >
                  ×
                </button>
              </div>
              <button
                type="button"
                :disabled="a[group.key].length === group.parts.length"
                @click="addSheet(a, group)"
              >
                ＋ Додати матеріал
              </button>
            </fieldset>
          </div>
          <p v-if="a.mats.some(sheet => sheet.materialSource === 'CUSTOMER')" class="estimate-muted">
            Паспарту надає клієнт. Вартість матеріалу не додається; вирізання вікон розраховується окремою роботою.
          </p>
          <fieldset v-if="a.mats.length">
            <legend>Поля паспарту, мм</legend>
            <details class="field-help"><summary>Як враховуються поля</summary><p class="estimate-muted">
              Для шару з найменшим отвором. Поля додаються до розміру роботи
              один раз.
            </p></details>
            <label class="estimate-check equal-margins-toggle">
              <input
                v-model="a.sameMargins"
                type="checkbox"
                @change="toggleEqualMargins(a)"
              />
              Усі поля паспарту однакові
            </label>
            <div class="estimate-grid">
              <label v-if="a.sameMargins"
                >Усі сторони
                <input
                  v-model="a.margins.leftMm"
                  class="compact-measure"
                  required
                  type="number"
                  min="0"
                  max="100000"
                  step="0.001"
                  @input="syncEqualMargins(a)"
                />
              </label>
              <label v-else v-for="[key, label] in marginFields" :key="key"
                >{{ label
                }}<input
                  v-model="a.margins[key]"
                  class="compact-measure"
                  required
                  type="number"
                  min="0"
                  max="100000"
                  step="0.001"
              /></label>
            </div>
          </fieldset>
          <fieldset v-if="a.mats.length">
            <legend>Вікна паспарту</legend>
            <p class="estimate-muted">
              Кількість задається на весь виріб, незалежно від кількості шарів.
              Овальні вікна є частиною загальної кількості.
            </p>
            <div class="estimate-grid">
              <label>Усього вікон на виріб
                <input v-model="a.matWindowCount" class="compact-count" required type="number" min="0" max="10000" step="1" />
              </label>
              <label>З них овальних
                <input v-model="a.ovalMatWindowCount" class="compact-count" required type="number" min="0" :max="Number(a.matWindowCount) || 0" step="1" />
              </label>
            </div>
            <p v-if="Number(a.ovalMatWindowCount) > Number(a.matWindowCount)" role="alert">
              Кількість овальних вікон не може перевищувати загальну кількість.
            </p>
          </fieldset>
          <p v-if="a.widthMm && a.heightMm">
            Зовнішній розмір матеріалів: <strong>{{ outerSize(a) }}</strong>
          </p>
          <fieldset>
            <legend>Виріб і кріплення</legend>
            <div class="estimate-grid">
              <label
                >Виріб<select v-model="a.artworkType">
                  <option value="NONE">Не вибрано</option>
                  <option
                    v-for="[type, label] in artworkTypes"
                    :key="type"
                    :value="type"
                  >
                    {{ label }}
                  </option>
                </select></label
              >
              <label
                >Підрамник<select v-model="a.underframePartNo">
                  <option value="">Без підрамника</option>
                  <option
                    v-for="[id, label] in underframes"
                    :key="id"
                    :value="id"
                  >
                    {{ label }}
                  </option>
                </select></label
              >
              <label v-if="a.underframePartNo && a.mountingType === 'UNDERFRAME'" class="estimate-check"
                ><input v-model="a.underframeSource" type="checkbox" true-value="CUSTOMER" false-value="STOCK" /> Матеріал замовника
              </label>
              <p v-if="a.underframePartNo && a.mountingType === 'UNDERFRAME' && a.underframeSource === 'CUSTOMER'" class="estimate-muted">
                Підрамник надає клієнт. Нараховується лише робота з натяжки, без вартості підрамника та перемичок.
              </p>
              <label
                >Спосіб кріплення<select v-model="a.mountingType">
                  <option value="NONE">{{ a.artworkType === 'MIRROR' ? "Без кріплення" : "Без натяжки" }}</option>
                  <template v-if="a.artworkType === 'MIRROR'">
                    <option value="MIRROR_GLUE">Термосклейка</option>
                  </template>
                  <template v-else>
                    <option value="PLANE">На площину</option>
                    <option value="UNDERFRAME">На підрамник</option>
                  </template>
                </select></label
              >
              <label v-if="a.artworkType !== 'NONE' && a.artworkType !== 'EMBROIDERY' && a.artworkType !== 'MIRROR'" class="estimate-check"
                ><input v-model="a.canvasSource" type="checkbox" true-value="CUSTOMER" false-value="STOCK" /> Матеріал замовника
              </label>
              <p v-if="a.artworkType === 'MIRROR'" class="estimate-muted">
                Дзеркало може бути матеріалом клієнта. Скло або дзеркало зі списку не додається автоматично;
                термосклейка нараховується лише після її вибору.
              </p>
            </div>
            <details v-if="a.artworkType !== 'MIRROR'" class="field-help"><summary>Як розраховується натяжка</summary><p class="estimate-muted">
              Підрамник і натяжка розраховуються за розміром роботи, без полів
              паспарту. При натяжці на підрамник його вартість враховується один
              раз разом із перемичками.
            </p></details>
            <p v-if="a.artworkType === 'EMBROIDERY'" class="estimate-muted">Вишивка клієнта — без вартості полотна. На площину: матеріали для натяжки та робота; основу виберіть у задниках. На підрамник: підрамник і робота з натяжки. Без натяжки ці матеріали та роботи не додаються.</p>
            <p v-if="a.artworkType === 'PRINT'" class="estimate-muted">
              «Принт» визначає спосіб розрахунку натяжки. Вартість друку в цей
              кошторис не входить.
            </p>
            <p
              v-if="a.artworkType !== 'NONE' && a.artworkType !== 'EMBROIDERY' && a.canvasSource === 'STOCK'"
              class="estimate-muted"
            >
              Додається полотно майстерні з налаштованого серверного каталогу.
              При натяжці сервер враховує припуск.
            </p>
          </fieldset>
          <div class="estimate-grid">
            <label class="estimate-check" v-if="!a.withFrame && !a.underframePartNo && a.glass.length && a.backings.some(s => Number(s.partNo) === 4460)"><input v-model="a.antiFrame" type="checkbox" /> Антирама — кліпси (1 на 200 мм периметру, мінімум 4)</label>
            <label class="estimate-check" v-if="!a.withFrame"><input v-model="a.includeBackingHanger" type="checkbox" /> {{ a.underframePartNo ? 'Додати підвіси / шнурок на підрамник' : 'Додати підвіси / кріплення' }}</label>
            <label class="estimate-check" v-if="a.withFrame && a.underframePartNo"><input v-model="a.includeUnderframeFasteners" type="checkbox" /> Кріплення підрамника до багета (1 на 400 мм, мінімум 4)</label>
          </div>
          <fieldset v-if="a.withFrame || a.includeBackingHanger">
            <legend>Підвіси та кріплення</legend>
            <div class="estimate-grid">
              <label
                >Підвіси<select v-model="a.hangerMode">
                  <option value="AUTO">Автоматично за складом</option>
                  <option value="MANUAL">Вибрати вручну</option>
                  <option value="NONE">Без підвісів</option>
                </select></label
              >
              <label v-if="a.hangerMode === 'MANUAL'"
                >Тип підвісу<select v-model="a.hangerPartNo" required>
                  <option value="" disabled>Оберіть</option>
                  <option v-for="[id, name] in hangers" :key="id" :value="id">
                    {{ name }}
                  </option>
                </select></label
              >
              <label v-if="a.hangerMode !== 'NONE'"
                >Підвісів на виріб<input
                  v-model="a.hangersPerProduct"
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  placeholder="Автоматично"
              /></label>
              <label v-if="a.withFrame || a.underframePartNo"
                >Шнурок<select v-model="a.cordMode">
                  <option value="AUTO">Автоматично за підвісами</option>
                  <option value="YES">Додати шнурок</option>
                  <option value="NO">Без шнурка</option>
                </select></label
              >
              <label v-if="a.withFrame" class="estimate-check"
                ><input v-model="a.includePozzi" type="checkbox" /> Додати
                лапки</label
              >
              <label v-if="a.withFrame && a.includePozzi"
                >Лапок на виріб<input
                  v-model="a.pozziPerProduct"
                  type="number"
                  min="1"
                  max="10000"
                  step="1"
                  placeholder="Автоматично"
              /></label>
            </div>
            <details class="field-help"><summary>Правила кріплень</summary><p class="estimate-muted">
              Шнурок сумісний із підвісами 099 та силовими; для дзеркала шириною
              понад 400 мм не додається. Довжина — зовнішня ширина + 100 мм на
              виріб. ПВХ та ДВП мають однакові правила кріплень.
            </p></details>
          </fieldset>
        </section>
        <div class="estimate-actions submit-actions">
          <button
            type="button"
            :disabled="artworks.length >= 50"
            @click="artworks.push(newArtwork(`art-${nextId++}`))"
          >
            ＋ Додати виріб
          </button>
          <button type="button" @click="reset">Очистити</button>
        </div>
      </fieldset>
      <p v-if="validation" class="estimate-muted">{{ validation }}</p>
      <p v-if="error" role="alert" class="form-message">{{ error }}</p>
    </form>
    <div class="estimate-fixed-actions" aria-label="Підсумок і дії із замовленням">
      <div class="estimate-fixed-summary" aria-live="polite">
        <span class="estimate-fixed-label">{{ resultStale ? "Попередній підсумок" : "Підсумок" }}</span>
        <strong>{{ result ? money(result.total) : "—" }}</strong>
        <span :class="{ 'estimate-status-warning': validation || resultStale, 'estimate-status-busy': busy }">
          {{ calculationStatus }}
        </span>
      </div>
      <div class="estimate-fixed-buttons">
        <button
          type="button"
          :disabled="busy || catalogBusy || Boolean(validation)"
          @click="calculate"
        >
          {{ busy ? "Розраховуємо…" : "Розрахувати кошторис" }}
        </button>
        <button
          type="button"
          class="primary"
          :disabled="Boolean(validation) || orderBusy || catalogBusy"
          @click="saveOrder"
        >
          {{
            orderBusy
              ? "Зберігаємо…"
              : savedOrder
                ? "Зберегти зміни замовлення"
                : "Зберегти замовлення й резерв"
          }}
        </button>
      </div>
    </div>
    <p v-if="orderMessage" role="status">{{ orderMessage }}</p>
    <section v-if="savedOrder" class="form-card">
      <h2>
        Замовлення №{{ savedOrder.orderNo }} · {{ money(savedOrder.total) }}
      </h2>
      <p v-if="savedDirty">
        Є незбережені зміни. Нижче — стан останнього збереження.
      </p>
      <p v-if="[5, 10].includes(savedOrder.statusOrder)">Виконання припинено. Резерв звільнено.</p>
      <p v-else-if="savedOrder.statusOrder !== 1">Замовлення передане до майстерні. Редагування менеджером закрите.</p>
      <template
        v-for="(product, index) in savedOrder.products"
        :key="product.id"
      >
        <h3>Виріб {{ index + 1 }} · {{ money(product.total) }}</h3>
        <article v-for="component in product.calculation?.items || []" :key="component.clientItemId">
          <div v-for="(line, lineIndex) in calculation(component).lines" :key="lineIndex" class="estimate-result-line">
            <div><strong>{{ roles[line.role] || line.role }}</strong><p>{{ line.calculation.description }}</p>
              <small>{{ amount(line.calculation.totalConsumption) }} {{ units[line.calculation.unit] || line.calculation.unit }} × {{ money(line.calculation.unitPrice) }}</small>
            </div><strong>{{ money(line.calculation.amount) }}</strong>
          </div>
          <p v-if="Number(calculation(component).roundingAdjustment) !== 0">Округлення: {{ money(calculation(component).roundingAdjustment) }}</p>
        </article>
        <details><summary>Резерв і наявність матеріалів</summary>
        <p v-if="savedOrder.statusOrder !== 5 && !product.materials.length">
          Матеріали для резерву відсутні.
        </p>
        <div
          v-for="material in product.materials"
          :key="material.partNo"
          class="estimate-result-line"
        >
          <div>
            <strong
              >{{ material.description }} ({{
                units[material.unit] || material.unit
              }})</strong
            >
            <p>
              Потреба: {{ amount(material.demand) }} · Резерв:
              {{ amount(material.reserved) }} · Дефіцит:
              {{ amount(material.shortage) }}
            </p>
            <small v-if="!material.stockKnown"
              >Залишок невідомий — потрібна перевірка складу.</small
            >
          </div>
        </div>
        </details>
      </template>
      <p>
        Дефіцит не скасовує замовлення. Узгодьте строк готовності з урахуванням
        постачання.
      </p>
      <div class="estimate-actions">
        <button
          type="button"
          :disabled="orderBusy || ![1, 2, 3].includes(savedOrder.statusOrder)"
          @click="reserveAgain"
        >
          Оновити резерв
        </button>
        <button
          type="button"
          :disabled="orderBusy || savedDirty || savedOrder.statusOrder !== 1"
          @click="cancelOrder"
        >
          Скасувати замовлення
        </button>
        <button type="button" :disabled="orderBusy" @click="reset">
          Нове замовлення
        </button>
      </div>
    </section>
    <section v-if="result" class="form-card estimate-result" aria-live="polite">
      <h2>Кошторис</h2>
      <article v-for="item in result.items" :key="item.clientItemId">
        <h3>
          {{ sectionTitle(item.clientItemId, artworks) }} ·
          {{ calculation(item).productQuantity }} шт.
        </h3>
        <div
          v-for="(line, li) in calculation(item).lines"
          :key="li"
          class="estimate-result-line"
        >
          <div>
            <strong>{{ roles[line.role] || line.role }}</strong>
            <p>{{ line.calculation.description }}</p>
            <small
              >{{ amount(line.calculation.totalConsumption) }}
              {{ units[line.calculation.unit] || line.calculation.unit }} ×
              {{ money(line.calculation.unitPrice) }} /
              {{ units[line.calculation.unit] || line.calculation.unit }}</small
            >
          </div>
          <strong>{{ money(line.calculation.amount) }}</strong>
        </div>
        <p v-if="Number(calculation(item).roundingAdjustment) !== 0">
          Коригування округлення:
          {{ money(calculation(item).roundingAdjustment) }}
        </p>
        <p class="estimate-item-total">
          Разом за складову ({{ calculation(item).productQuantity }} шт.):
          {{ money(item.total) }}
        </p>
      </article>
      <div class="total">
        <span>Загальна вартість</span><strong>{{ money(result.total) }}</strong>
      </div>
    </section>
    <template v-if="savedOrder"><PriceApprovalPanel v-for="p in savedOrder.products" :key="`${p.id}-${savedOrder.revision}`" :session="session" :product-id="Number(p.id)" :revision="Number(savedOrder.revision)" /></template>
    <CustomerFinancePanel v-if="savedOrder && canAcceptCustomerPayment(session)" :key="savedOrder.orderNo" :session="session" :order-no="Number(savedOrder.orderNo)" />

  </section>
</template>

<style scoped>
.deadline-info { margin: 12px 0; padding: 10px 12px; background: #f1f6f3; border: 1px solid #dce7df; border-radius: 8px; font-size: 13px; }
.deadline-info p { margin: 5px 0; }
.deadline-info ul { margin: 8px 0; padding-left: 20px; }
.deadline-warning { background: #fff7e8; border-color: #e7c489; color: #714b14; }

.estimate-page { max-width: 1280px; margin: 0 auto; padding: 16px 24px 180px; container-type: inline-size; color: #253c30; }
.estimate-fixed-actions { position: fixed; z-index: 30; right: max(24px, calc((100vw - 1280px) / 2 + 24px)); bottom: 18px; width: min(360px, calc(100vw - 48px)); padding: 14px; display: grid; gap: 10px; background: #fff; border: 1px solid #cddbd1; border-radius: 14px; box-shadow: 0 8px 30px rgba(25, 59, 43, .18); }
.estimate-fixed-summary { display: grid; gap: 3px; }
.estimate-fixed-summary strong { font-size: 22px; color: #254d3a; }
.estimate-fixed-label { font-size: 12px; color: #607168; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; }
.estimate-fixed-summary > span:last-child { font-size: 12px; line-height: 1.4; color: #607168; }
.estimate-fixed-summary .estimate-status-warning { color: #9a5b12; }
.estimate-fixed-summary .estimate-status-busy { color: #285d86; }
.estimate-fixed-buttons { display: grid; gap: 7px; }
.estimate-item-actions { display: flex; flex-wrap: wrap; gap: 7px; }
.estimate-page .page-head { padding: 0; margin-bottom: 12px; }
.estimate-page .page-head h1 { font-size: 24px; letter-spacing: -.4px; }
.estimate-page .page-head p { color: #607168; font-size: 13px; line-height: 1.5; }
.estimate-note { padding: 9px 12px; background: #edf4f0; border-radius: 8px; color: #335446; margin: 0 0 12px; font-size: 13px; }
.order-edit-fields { border: 0 !important; padding: 0 !important; margin: 0 !important; }
.estimate-page .form-card { padding: 16px; margin-bottom: 14px; border-color: #dde5df; border-radius: 12px; }
.estimate-page h2 { font-size: 17px; margin: 0 0 8px; }
.estimate-page h3 { font-size: 15px; }
.estimate-page p { line-height: 1.5; }
.estimate-page .form-card > p { margin: 8px 0; font-size: 13px; }
.estimate-heading, .estimate-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; }
.estimate-heading { justify-content: space-between; padding-bottom: 8px; border-bottom: 1px solid #edf0ed; }
.estimate-heading h2 { margin: 0; }
.open-order { align-items: end; }
.open-order label { max-width: 230px; flex: 1; }
.estimate-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px 12px; align-items: end; }
.geometry-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); margin-top: 10px; }
.estimate-frame { grid-column: 1 / -1; }
.estimate-page label { display: flex; flex-direction: column; gap: 5px; font-size: 13px; line-height: 1.4; min-width: 0; font-weight: 500; }
.estimate-page input, .estimate-page select, .estimate-page textarea { width: 100%; min-width: 0; min-height: 40px; padding: 8px 10px; border: 1px solid #cdd9d1; border-radius: 7px; background: white; color: #253c30; font: inherit; box-sizing: border-box; }
.estimate-page textarea { display: block; height: 40px; min-height: 40px; max-height: 220px; resize: vertical; line-height: 1.5; }
.estimate-page input:focus-visible, .estimate-page select:focus-visible, .estimate-page textarea:focus-visible, .estimate-page button:focus-visible, summary:focus-visible { outline: 2px solid #387557; outline-offset: 2px; }
.estimate-page input[readonly] { background: #f4f7f5; }
.product-note { margin-top: 10px; }
.estimate-page button { min-height: 40px; padding: 8px 12px; border: 1px solid #cdd9d1; border-radius: 8px; cursor: pointer; background: #f7faf8; color: #294c39; font: inherit; font-size: 13px; }
.estimate-page button:hover:not(:disabled) { background: #eaf2ed; }
.estimate-page button:disabled { opacity: .5; cursor: default; }
.estimate-page button.primary { background: #254d3a; color: white; border-color: #254d3a; }
.estimate-page button.primary:hover:not(:disabled) { background: #193b2b; }
.estimate-groups { display: grid; grid-template-columns: 1fr; gap: 10px; margin-top: 12px; }
.estimate-page fieldset { min-width: 0; border: 1px solid #dfe7e1; border-radius: 8px; padding: 10px 12px; margin: 12px 0; }
.estimate-groups fieldset { margin: 0; background: #fbfcfb; }
.estimate-page legend { padding: 0 5px; font-size: 13px; font-weight: 700; }
.estimate-sheet { display: grid; grid-template-columns: minmax(0, 1fr) 76px 32px; align-items: end; gap: 8px; margin-bottom: 8px; }
.estimate-sheet--paspartu { grid-template-columns: minmax(150px, 1fr) 128px 76px 32px; }
.estimate-sheet--article { grid-template-columns: minmax(140px, 1fr) minmax(170px, 1.25fr) 128px 76px 32px; }
.estimate-frame-source { grid-column: 1 / -1; max-width: 260px; }
.estimate-sheet > label { min-width: 0; }
.estimate-sheet input.compact-quantity { width: 76px; max-width: 76px; text-align: center; padding-left: 5px; padding-right: 5px; }
.estimate-sheet-remove { display: inline-flex; align-items: center; justify-content: center; width: 32px; min-width: 32px; height: 32px; min-height: 32px !important; padding: 0 !important; border-radius: 7px; font-size: 17px !important; line-height: 1; }
.estimate-page input[type="number"] { max-width: 150px; }
.estimate-page input.compact-measure { max-width: 104px; }
.estimate-page input.compact-count { max-width: 92px; }
.estimate-grid:has(.compact-measure) { grid-template-columns: repeat(4, minmax(0, 104px)); }
.estimate-grid:has(.compact-count) { grid-template-columns: repeat(2, minmax(0, 120px)); }
.estimate-muted { font-size: 12px; color: #607168; margin: 8px 0; }
.estimate-page .estimate-check { flex-direction: row; align-items: center; gap: 8px; min-height: 40px; }
.equal-margins-toggle { margin: 8px 0 10px; }
.estimate-page input[type=checkbox] { width: 18px; height: 18px; min-height: 18px; flex: 0 0 18px; accent-color: #254d3a; }
.field-help { margin-top: 8px; font-size: 12px; color: #607168; }
.field-help summary { cursor: pointer; padding: 5px 0; width: fit-content; }
.field-help p { margin-bottom: 0; }
.submit-actions { padding: 12px; background: #edf4f0; border: 1px solid #dce8df; border-radius: 10px; margin-top: 12px; }
.estimate-result { margin-top: 16px; }
.estimate-result h3 { margin-top: 18px; }
.estimate-result-line { display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px solid #edf0ed; padding: 9px 0; font-size: 13px; }
.estimate-result-line > div { min-width: 0; }
.estimate-result-line p { margin: 3px 0; overflow-wrap: anywhere; }
.estimate-result-line > strong { white-space: nowrap; }
.estimate-item-total { text-align: right; font-weight: 600; }
.estimate-frame :deep(input) { min-height: 40px; padding: 8px 10px; }
.estimate-frame :deep(label) { margin-bottom: 5px; line-height: 1.4; }
@container (min-width: 920px) {
 .estimate-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
 .geometry-grid { grid-template-columns: minmax(100px, 1fr) minmax(100px, 1fr) minmax(100px, 1fr) minmax(200px, 2fr) minmax(160px, 1fr); }
 .estimate-frame { grid-column: auto; }
 .estimate-frame-source { grid-column: auto; max-width: none; }
 .estimate-groups { grid-template-columns: repeat(2, minmax(0, 1fr)); }
 .estimate-groups fieldset:has(.estimate-sheet--paspartu) { grid-column: 1 / -1; }
}
@media (max-width: 600px) {
 .estimate-page { padding: 12px 10px 190px; }
 .estimate-fixed-actions { right: 0; bottom: 0; width: 100%; border-radius: 14px 14px 0 0; padding: 10px 12px max(10px, env(safe-area-inset-bottom)); grid-template-columns: minmax(0, 1fr) minmax(0, 1.2fr); align-items: center; gap: 10px; }
 .estimate-fixed-summary strong { font-size: 18px; }
 .estimate-fixed-buttons { grid-template-columns: 1fr; }
 .estimate-fixed-buttons button { min-height: 40px; padding: 6px 8px; font-size: 12px; }
 .estimate-fixed-summary > span:last-child { font-size: 11px; }
 .estimate-item-actions { justify-content: flex-end; }
 .estimate-page .form-card { padding: 12px; }
 .estimate-page .page-head h1 { font-size: 21px; }
 .estimate-page input, .estimate-page select, .estimate-page textarea, .estimate-frame :deep(input) { font-size: 16px; min-height: 44px; }
 .estimate-page textarea { height: 44px; }
 .estimate-page button { min-height: 44px; }
 .estimate-page input[type=checkbox] { min-height: 18px; }
 .estimate-page .estimate-check { min-height: 44px; }
 .estimate-grid { gap: 10px 8px; }
 .customer-grid, .estimate-grid:not(.geometry-grid):has(select) { grid-template-columns: 1fr; }
 .geometry-grid label { font-size: 12px; }
.estimate-sheet { grid-template-columns: minmax(0, 1fr) 68px 32px; gap: 6px; }
 .estimate-sheet--paspartu, .estimate-sheet--article { grid-template-columns: repeat(2, minmax(0, 1fr)); }
 .estimate-frame-source { grid-column: 1 / -1; max-width: none; }
 .estimate-sheet-remove { width: 32px; min-width: 32px; height: 32px; min-height: 32px !important; }
 .estimate-grid:has(.compact-measure) { grid-template-columns: repeat(2, minmax(0, 104px)); }
 .estimate-page fieldset { padding: 10px; }
 .submit-actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); }
 .submit-actions .primary { grid-column: 1 / -1; }
 .estimate-result-line { flex-wrap: wrap; }
}

.customer-lookup{margin:14px 0 18px;padding:13px;background:#f8fbf9;border:1px solid #dfe9e2;border-radius:9px}
.customer-search-label{display:flex;flex-direction:column;gap:5px;font-size:13px;line-height:1.4;font-weight:600}
.customer-search-hint{margin:6px 0 0;color:#708078;font-size:12px;line-height:1.45}
.customer-lookup-results{display:grid;gap:0;margin-top:10px;max-height:250px;overflow-y:auto;border:1px solid #dce5de;border-radius:8px;background:#fff}
.customer-lookup-results button{display:grid;gap:4px;text-align:left;border:0;border-bottom:1px solid #edf1ee;border-radius:0;background:#fff;padding:10px 12px;min-height:0}
.customer-lookup-results button:last-child{border-bottom:0}
.customer-lookup-results button:hover,.customer-lookup-results button.active{background:#edf5ef}
.customer-lookup-results strong{font-size:13px;overflow-wrap:anywhere}
.customer-lookup-results span{font-size:12px;color:#64766c;line-height:1.4;overflow-wrap:anywhere}
.customer-lookup .estimate-muted{margin-bottom:0}
.deadline-approval-warning{border-color:#e7c489;background:#fff7e8;color:#714b14}
.deadline-approval-warning button{background:#254d3a;color:#fff;border-color:#254d3a}

</style>
