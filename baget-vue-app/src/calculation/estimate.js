export const groups = [
  {
    key: "glass",
    label: "Скло та дзеркало",
    parts: [
      [27540, "Скло 2 мм"],
      [27510, "Антивідблискове скло"],
      [27470, "Акрил 2 мм"],
      [27760, "Дзеркало"],
      [12670, "Скло 3 мм"],
    ],
  },
  {
    key: "backings",
    label: "Задники",
    parts: [
      [4460, "ДВП 3 мм"],
      [27520, "ПВХ 3 мм"],
    ],
  },
  {
    key: "mats",
    label: "Паспарту",
    parts: [
      [5160, "Звичайне"],
      [28010, "Металізоване"],
    ],
  },
];
export const underframes = [
  [28060, "Тонкий"],
  [28020, "Середній"],
  [28210, "Широкий"],
  [29720, "Під принт"],
];
export const artworkTypes = [
  ["EMBROIDERY", "Вишивка"],
  ["BLANK", "Чисте полотно"],
  ["WITH_IMAGE", "Полотно із зображенням"],
  ["PRINT", "Принт"],
  ["MIRROR", "Дзеркало"],
];
export const hangers = [
  [27580, "Крокодил 01"],
  [14450, "Крокодил 04"],
  [14460, "Підвіс 099"],
  [29650, "Силовий"],
];
export function newArtwork(id) {
  return {
    id,
    withFrame: true,
    frameSource: "STOCK",
    underframeSource: "STOCK",
    antiFrame: false,
    includeUnderframeFasteners: false,
    includeBackingHanger: false,
    artworkType: "NONE",
    canvasSource: "CUSTOMER",
    underframePartNo: "",
    mountingType: "NONE",
    cordMode: "AUTO",
    widthMm: "",
    heightMm: "",
    productQuantity: 1,
    framePartNo: "",
    glass: [],
    backings: [],
    mats: [],
    sameMargins: true,
    matWindowCount: "1",
    ovalMatWindowCount: "0",
    margins: { leftMm: 0, rightMm: 0, topMm: 0, bottomMm: 0 },
    hangerMode: "AUTO",
    hangerPartNo: "",
    hangersPerProduct: "",
    includePozzi: false,
    pozziPerProduct: "",
  };
}
export function duplicateArtwork(artwork, id) {
  return { ...JSON.parse(JSON.stringify(artwork)), id };
}
function number(value, label, min, max, integer = false) {
  const n = Number(value);
  if (
    value === "" ||
    value == null ||
    !Number.isFinite(n) ||
    n < min ||
    n > max ||
    (integer
      ? !Number.isInteger(n)
      : Math.abs(n * 1000 - Math.round(n * 1000)) > 0.00001)
  ) {
    throw new Error(
      `${label}: ${integer ? "ціле число" : "число, до 3 знаків після коми"} від ${min} до ${max}.`,
    );
  }
  return n;
}
export function buildEstimate(artworks) {
  if (!artworks.length) throw new Error("Додайте хоча б один виріб.");
  const items = artworks.flatMap((a, index) => {
    try {
      const product = {
        productType: a.withFrame ? "FRAMED_ARTWORK" : "UNFRAMED_ARTWORK",
        widthMm: number(a.widthMm, "Ширина", 0.001, 100000),
        heightMm: number(a.heightMm, "Висота", 0.001, 100000),
        productQuantity: number(
          a.productQuantity,
          "Кількість виробів",
          1,
          10000,
          true,
        ),
        includeMirrorGlue: a.mountingType === "MIRROR_GLUE",
        mirrorProduct: a.artworkType === "MIRROR",
        framePartNo: a.withFrame
          ? number(
              a.framePartNo,
              "Оберіть багет",
              1,
              Number.MAX_SAFE_INTEGER,
              true,
            )
          : null,
        ...(a.withFrame ? { frameSource: a.frameSource || "STOCK" } : {}),
      };
      {
        for (const group of groups) {
          product[group.key] = a[group.key].map((s) => {
            const legacyOvalMat = group.key === "mats" && Number(s.partNo) === 29500;
            if (!group.parts.some(([id]) => id === Number(s.partNo)) && !legacyOvalMat)
              throw new Error("Оберіть матеріал зі списку.");
            return {
              partNo: Number(s.partNo),
              quantityPerProduct: number(
                s.quantityPerProduct,
                "Кількість шарів",
                1,
                10000,
                true,
              ),
              ...(group.key === "mats" ? { materialSource: s.materialSource || "STOCK" } : {}),
            };
          });
          if (
            new Set(product[group.key].map((s) => s.partNo)).size !==
            product[group.key].length
          )
            throw new Error("Матеріал повторюється. Об’єднайте його шари.");
        }
        if (a.mats.length) {
          product.matMargins = Object.fromEntries(
            Object.entries(a.margins).map(([k, v]) => [
              k,
              number(v, "Поле паспарту", 0, 100000),
            ]),
          );
          if (
            product.widthMm +
              product.matMargins.leftMm +
              product.matMargins.rightMm >
              100000 ||
            product.heightMm +
              product.matMargins.topMm +
              product.matMargins.bottomMm >
              100000
          )
            throw new Error("Розмір із паспарту перевищує 100000 мм.");
          product.matWindowCount = number(
            a.matWindowCount ?? 0,
            "Кількість вікон паспарту",
            0,
            10000,
            true,
          );
          product.ovalMatWindowCount = number(
            a.ovalMatWindowCount ?? 0,
            "Кількість овальних вікон",
            0,
            product.matWindowCount,
            true,
          );
          if (a.mats.some(s => s.materialSource === "CUSTOMER") && product.matWindowCount === 0)
            throw new Error("Для паспарту замовника задайте кількість вікон, щоб розрахувати роботу з вирізання.");
        }
      }
      if (a.withFrame || a.includeBackingHanger) {
        if (a.withFrame && Number(a.framePartNo) === 33190) throw new Error("Для виробу без рами вимкніть «Оформлення в раму».");
        const suspension = {
          hangerMode: a.hangerMode,
          includePozzi: a.withFrame && a.includePozzi,
        };
        if (!["AUTO", "MANUAL", "NONE"].includes(a.hangerMode))
          throw new Error("Оберіть режим підвісу.");
        if (a.hangerMode === "MANUAL") {
          suspension.hangerPartNo = number(
            a.hangerPartNo,
            "Оберіть підвіс",
            1,
            Number.MAX_SAFE_INTEGER,
            true,
          );
          if (!hangers.some(([id]) => id === suspension.hangerPartNo))
            throw new Error("Невідомий підвіс.");
        }
        if (a.hangerMode !== "NONE" && a.hangersPerProduct !== "")
          suspension.hangersPerProduct = number(
            a.hangersPerProduct,
            "Кількість підвісів",
            1,
            10000,
            true,
          );
        if (a.withFrame && a.includePozzi && a.pozziPerProduct !== "")
          suspension.pozziPerProduct = number(
            a.pozziPerProduct,
            "Кількість лапок",
            1,
            10000,
            true,
          );
        if (!["AUTO", "YES", "NO"].includes(a.cordMode))
          throw new Error("Оберіть режим шнурка.");
        if (a.cordMode !== "AUTO")
          suspension.includeCord = a.cordMode === "YES";
        if (!a.withFrame && !a.underframePartNo) {
          suspension.includePozzi = false; delete suspension.pozziPerProduct; suspension.includeCord = false;
        }
        product.suspension = suspension;
      }
      if (a.antiFrame) {
        if (a.withFrame || a.underframePartNo || !a.glass.length || !a.backings.some(s => Number(s.partNo) === 4460)) throw new Error('Для антирами потрібні скло/дзеркало та ДВП, без рами й підрамника.');
        product.antiFrame = true;
      }
      const rows = (a.withFrame || groups.some(g => product[g.key].length) || a.mountingType === "MIRROR_GLUE")
        ? [{ clientItemId: a.id, kind: "PRODUCT", product }]
        : [];
      const size = {
        widthMm: product.widthMm,
        heightMm: product.heightMm,
        productQuantity: product.productQuantity,
      };
      if (!["NONE", "PLANE", "UNDERFRAME", "MIRROR_GLUE"].includes(a.mountingType))
        throw new Error("Оберіть спосіб кріплення.");
      if (a.mountingType === "MIRROR_GLUE" && a.artworkType !== "MIRROR")
        throw new Error("Термосклейка доступна лише для виробу «Дзеркало».");
      if (a.artworkType === "MIRROR" && ["PLANE", "UNDERFRAME"].includes(a.mountingType))
        throw new Error("Для дзеркала оберіть «Без кріплення» або «Термосклейка».");
      if (
        a.artworkType !== "NONE" &&
        !artworkTypes.some(([type]) => type === a.artworkType)
      )
        throw new Error("Оберіть тип виробу.");
      if (!["CUSTOMER", "STOCK"].includes(a.canvasSource))
        throw new Error("Оберіть джерело полотна.");
      const underframe =
        a.underframePartNo === ""
          ? null
          : number(
              a.underframePartNo,
              "Підрамник",
              1,
              Number.MAX_SAFE_INTEGER,
              true,
            );
      if (underframe && !underframes.some(([id]) => id === underframe))
        throw new Error("Оберіть підрамник зі списку.");
      if (a.mountingType !== "NONE" && a.artworkType === "NONE")
        throw new Error("Для кріплення оберіть тип виробу.");
      if (a.mountingType === "PLANE" && underframe)
        throw new Error("Для натяжки на площину виберіть «Без підрамника».");
      const canvas =
        a.artworkType !== "EMBROIDERY" && a.artworkType !== "NONE" && a.artworkType !== "MIRROR" && a.canvasSource === "STOCK" ? 27980 : null;
      if(a.artworkType === 'EMBROIDERY' && a.mountingType === 'PLANE' && !a.backings.length)
        throw new Error('Для натяжки вишивки на задник виберіть ДВП або ПВХ у групі «Задник».');
      if(a.withFrame && underframe && a.includeUnderframeFasteners) {
        product.includeUnderframeFasteners = true;
        product.underframePartNo = underframe;
      }
      const underframeSuspension = !a.withFrame && underframe ? product.suspension : undefined;
      if (underframeSuspension) {
        delete product.suspension;
      }
      if (a.mountingType === "UNDERFRAME") {
        if (!underframe)
          throw new Error("Для натяжки на підрамник оберіть підрамник.");
        rows.push({
          clientItemId: `${a.id}--mounting`,
          kind: "MOUNTING",
          mounting: {
            ...size,
            mountingType: "UNDERFRAME",
            canvasType: a.artworkType,
            underframePartNo: underframe,
            underframeSource: a.underframeSource || "STOCK",
            ...(underframeSuspension ? { suspension: underframeSuspension } : {}),
            ...(canvas ? { canvasPartNo: canvas } : {}),
          },
        });
      } else {
        if (underframe)
          rows.push({
            clientItemId: `${a.id}--underframe`,
            kind: "PRODUCT",
            product: {
              ...size,
              productType: "UNDERFRAME",
              underframePartNo: underframe,
            ...(underframeSuspension ? { suspension: underframeSuspension } : {}),
            },
          });
        if (a.mountingType === "PLANE")
          rows.push({
            clientItemId: `${a.id}--mounting`,
            kind: "MOUNTING",
            mounting: { ...size, mountingType: "PLANE", ...(a.artworkType === "EMBROIDERY" ? {canvasType:"EMBROIDERY"} : {}) },
          });
        if (canvas)
          rows.push({
            clientItemId: `${a.id}--canvas`,
            kind: "MOUNTING",
            mounting: {
              ...size,
              mountingType: "NONE",
              canvasType: a.artworkType,
              canvasPartNo: canvas,
            },
          });
      }
      if (!rows.length)
        throw new Error(
          "Оберіть листовий матеріал, раму, підрамник, полотно майстерні або натяжку.",
        );
      return rows;
    } catch (error) {
      throw new Error(`Виріб ${index + 1}: ${error.message}`, { cause: error });
    }
  });
  if (items.length > 50)
    throw new Error(
      "Кошторис перевищує 50 складових. Розділіть його на кілька розрахунків.",
    );
  return { items };
}

export function sectionTitle(clientItemId, artworks) {
  const [id, suffix] = clientItemId.split("--");
  const index = artworks.findIndex((a) => a.id === id);
  return `Виріб ${index + 1} · ${{ mounting: "Натяжка", underframe: "Підрамник", canvas: "Полотно" }[suffix] || (artworks[index]?.withFrame ? "Оформлення в раму" : "Матеріали без рами")}`;
}

// Verify explicit choices so an older backend cannot silently ignore includeCord.
export function verifyCordChoices(result, request) {
  for (const item of request.items) {
    const choice = (item.product || item.mounting)?.suspension?.includeCord;
    if (choice == null) continue;
    const priced = result.items.find(
      (r) => r.clientItemId === item.clientItemId,
    );
    const hasCord = (priced?.product || priced?.mounting)?.lines?.some(
      (line) => line.role === "CORD",
    );
    if (hasCord !== choice)
      throw new Error(
        "Сервер не підтвердив вибір шнурка. Перевірте сумісність версій фронтенду та сервера.",
      );
  }
}
