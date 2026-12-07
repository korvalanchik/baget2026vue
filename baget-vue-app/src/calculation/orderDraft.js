import { buildEstimate } from "./estimate.js";
export function buildOrderDraft(
  artworks,
  details,
  branchName,
  requestKey,
  expectedRevision = 0,
) {
  const estimate = buildEstimate(artworks);
  if (!details.custNo && (!details.company?.trim() || !details.phone?.trim()))
    throw new Error("Оберіть клієнта або введіть ім’я та телефон.");
  return {
    requestKey,
    expectedRevision,
    branchName,
    custNo: details.custNo ? Number(details.custNo) : null,
    company: details.company?.trim() || "",
    phone: details.phone?.trim() || "",
    address: details.address?.trim() || "",
    notice: details.notice?.trim() || "",
    dueDate: details.dueDate || null,
    products: artworks.map((a) => ({
      clientProductId: a.id,
      form: JSON.parse(JSON.stringify(a)),
      note: a.note || "",
      components: estimate.items.filter(
        (item) => item.clientItemId.split("--")[0] === a.id,
      ),
    })),
  };
}
export function restoreOrderDraft(order) {
  return order.products.map((p) => {
    if (p.configuration?.schemaVersion !== 1 || !p.configuration?.draft?.form)
      throw new Error("Непідтримувана версія конфігурації виробу.");
    const a = JSON.parse(JSON.stringify(p.configuration.draft.form));
    // Older saved orders predate product-level passepartout window counts.
    a.matWindowCount ??= "0";
    a.ovalMatWindowCount ??= "0";
    if (a.sameMargins == null) {
      const margins = a.margins || {};
      const values = ["leftMm", "rightMm", "topMm", "bottomMm"].map(
        (key) => Number(margins[key] ?? 0),
      );
      a.sameMargins = values.every((value) => value === values[0]);
    }
    a.frameSource ??= "STOCK";
    a.underframeSource ??= "STOCK";
    a.mats = (a.mats || []).map(layer => ({
      ...layer,
      materialSource: layer.materialSource || "STOCK",
    }));
    a.id = p.clientProductId;
    a.note = p.configuration.draft.note || "";
    return a;
  });
}
