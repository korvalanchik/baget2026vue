import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildEstimate, newArtwork, duplicateArtwork, groups } from '../src/calculation/estimate.js'
import { workshopSpecification, componentRoles } from '../src/calculation/workshopDocument.js'
import { restoreOrderDraft } from '../src/calculation/orderDraft.js'
const artwork = () => Object.assign(newArtwork('art-1'), { widthMm: 400, heightMm: 600, framePartNo: 29340, productQuantity: 2 })

test('new artwork defaults to one passepartout window', () => {
  const a = newArtwork('art-default')
  assert.equal(a.matWindowCount, '1')
  assert.equal(a.ovalMatWindowCount, '0')
})
test('new artwork defaults to equal passepartout margins', () => {
  const a = newArtwork('art-default')
  assert.equal(a.sameMargins, true)
  assert.deepEqual(a.margins, { leftMm: 0, rightMm: 0, topMm: 0, bottomMm: 0 })
})
test('restoring a legacy draft preserves unequal passepartout margins', () => {
  const order = { products: [{
    clientProductId: 'art-legacy',
    configuration: { schemaVersion: 1, draft: { form: {
      margins: { leftMm: 40, rightMm: 50, topMm: 40, bottomMm: 50 },
    } } },
  }] }
  const [a] = restoreOrderDraft(order)
  assert.equal(a.sameMargins, false)
  assert.deepEqual(a.margins, { leftMm: 40, rightMm: 50, topMm: 40, bottomMm: 50 })
})
test('sheet counts and artwork geometry reach API without multiplying frame quantity', () => {
  const a = artwork()
  a.glass = [{partNo:12670,quantityPerProduct:2},{partNo:27510,quantityPerProduct:1}]
  a.backings = [{partNo:27520,quantityPerProduct:3}]
  a.mats = [{partNo:5160,quantityPerProduct:2}]
  a.margins = {leftMm:50,rightMm:50,topMm:50,bottomMm:70}
  const {product:p} = buildEstimate([a]).items[0]
  assert.equal(p.productType,'FRAMED_ARTWORK')
  assert.equal(p.widthMm,400)
  assert.equal(p.productQuantity,2)
  assert.deepEqual(p.glass,a.glass)
  assert.deepEqual(p.matMargins,a.margins)
  assert.equal(p.backings[0].quantityPerProduct,3)
  assert.equal(p.suspension.hangerMode,'AUTO')
  assert.equal('unitPrice' in p,false)
})
test('hidden margins and manual settings are not sent', () => {
  const a=artwork();a.margins.leftMm=90;a.hangerMode='NONE';a.hangerPartNo=14460;a.hangersPerProduct=5;a.pozziPerProduct=4
  const p=buildEstimate([a]).items[0].product
  assert.equal('matMargins' in p,false)
  assert.deepEqual(p.suspension,{hangerMode:'NONE',includePozzi:false})
})
test('manual settings are sent independently of sheet counts', () => {
  const a=artwork();a.hangerMode='MANUAL';a.hangerPartNo=14450;a.hangersPerProduct=2;a.includePozzi=true;a.pozziPerProduct=3
  assert.deepEqual(buildEstimate([a]).items[0].product.suspension,{hangerMode:'MANUAL',hangerPartNo:14450,hangersPerProduct:2,includePozzi:true,pozziPerProduct:3})
})
test('invalid dimensions, fractional counts, duplicate sheets and oversized borders are rejected', () => {
  for (const value of ['',0,-1,Infinity,0.0001]) { const a=artwork();a.widthMm=value;assert.throws(()=>buildEstimate([a])) }
  for (const count of [0,1.5,10001,'']) { const a=artwork();a.glass=[{partNo:12670,quantityPerProduct:count}];assert.throws(()=>buildEstimate([a])) }
  const a=artwork();a.mats=[{partNo:5160,quantityPerProduct:1}];a.margins.leftMm=100000;assert.throws(()=>buildEstimate([a]))
  const b=artwork();b.glass=[{partNo:12670,quantityPerProduct:1},{partNo:12670,quantityPerProduct:2}];assert.throws(()=>buildEstimate([b]))
})
test('multiple independent products retain stable client IDs', () => {
  const a=artwork(),b=artwork();b.id='art-7'
  assert.deepEqual(buildEstimate([a,b]).items.map(i=>i.clientItemId),['art-1','art-7'])
})

test('passepartout window counts are product-level and validate oval subset', () => {
  const a = artwork()
  a.mats = [{ partNo: 5160, quantityPerProduct: 2 }]
  a.matWindowCount = '3'
  a.ovalMatWindowCount = '1'
  const p = buildEstimate([a]).items[0].product
  assert.equal(p.productQuantity, 2)
  assert.equal(p.matWindowCount, 3)
  assert.equal(p.ovalMatWindowCount, 1)
  for (const [total, oval] of [['2', '3'], ['1.5', '0'], ['2', '1.5'], ['10001', '0'], ['', '0']]) {
    const invalid = artwork()
    invalid.mats = [{ partNo: 5160, quantityPerProduct: 1 }]
    invalid.matWindowCount = total
    invalid.ovalMatWindowCount = oval
    assert.throws(() => buildEstimate([invalid]))
  }
})

test('new passepartout material choices exclude oval type while legacy orders remain editable', () => {
  assert.deepEqual(groups.find(group => group.key === 'mats').parts.map(([id]) => id), [5160, 28010])
  const legacy = artwork()
  legacy.mats = [{ partNo: 29500, quantityPerProduct: 1 }]
  assert.equal(buildEstimate([legacy]).items[0].product.mats[0].partNo, 29500)
})

test('workshop specification shows standard and oval windows as product-level values', () => {
  const spec = workshopSpecification({
    configuration: { draft: { form: {
      mats: [{ partNo: 5160, quantityPerProduct: 2 }],
      matWindowCount: 9,
      ovalMatWindowCount: 4,
    }, components: [{
      kind: 'PRODUCT',
      product: {
        mats: [{ partNo: 5160, quantityPerProduct: 2 }],
        matWindowCount: 3,
        ovalMatWindowCount: 1,
      },
    }] } },
  })
  assert.equal(spec.rows.find(row => row.label === 'Вікна паспарту').value, '2 стандартних, 1 овальних · 3 всього на один виріб')
  assert.equal(componentRoles.PASPARTU_STANDARD_CUT, 'Стандартний виріз паспарту')
  assert.equal(componentRoles.PASPARTU_OVAL_CUT, 'Овальний виріз паспарту')
})

test('customer-supplied frame and passepartout are serialized as material sources', () => {
  const a = artwork()
  a.frameSource = 'CUSTOMER'
  a.mats = [{ partNo: 5160, quantityPerProduct: 2, materialSource: 'CUSTOMER' }]
  a.matWindowCount = '3'
  const p = buildEstimate([a]).items[0].product
  assert.equal(p.frameSource, 'CUSTOMER')
  assert.equal(p.mats[0].materialSource, 'CUSTOMER')
})

test('customer underframe source is sent only with underframe stretching', () => {
  const a = artwork()
  a.withFrame = false
  a.artworkType = 'PRINT'
  a.underframePartNo = 28060
  a.mountingType = 'UNDERFRAME'
  a.underframeSource = 'CUSTOMER'
  a.canvasSource = 'CUSTOMER'
  const mounting = buildEstimate([a]).items.find(item => item.kind === 'MOUNTING').mounting
  assert.equal(mounting.underframeSource, 'CUSTOMER')
  assert.equal(mounting.canvasPartNo, undefined)
})

test('workshop specification identifies customer-supplied materials and frame work', () => {
  const spec = workshopSpecification({
    configuration: { draft: {
      form: {
        withFrame: true,
        frameSource: 'CUSTOMER',
        artworkType: 'PRINT',
        canvasSource: 'CUSTOMER',
        mats: [{ partNo: 5160, quantityPerProduct: 1, materialSource: 'CUSTOMER' }],
      },
      components: [
        { kind: 'PRODUCT', product: {
          framePartNo: 29340,
          frameSource: 'CUSTOMER',
          mats: [{ partNo: 5160, quantityPerProduct: 1, materialSource: 'CUSTOMER' }],
        } },
        { kind: 'MOUNTING', mounting: { mountingType: 'UNDERFRAME', canvasType: 'PRINT', underframeSource: 'CUSTOMER' } },
      ],
    } },
  })
  assert.equal(spec.rows.find(row => row.label === 'Багет').value, 'Матеріал замовника — виготовлення рами окремою роботою')
  assert.equal(spec.rows.find(row => row.label === 'Підрамник').value, 'Матеріал замовника')
  assert.equal(spec.rows.find(row => row.label === 'Полотно').value, 'Матеріал замовника')
  assert.match(spec.rows.find(row => row.label === 'Джерело паспарту').value, /матеріал замовника/)
  assert.equal(componentRoles.CUSTOMER_FRAME_MANUFACTURE, 'Виготовлення рами з матеріалу замовника')
})

test('restoring an older order defaults missing passepartout window fields', () => {
  const [restored] = restoreOrderDraft({
    products: [{
      clientProductId: 'legacy-1',
      configuration: {
        schemaVersion: 1,
        draft: { form: { mats: [{ partNo: 29500, quantityPerProduct: 1 }] }, note: '' },
      },
    }],
  })
  assert.equal(restored.matWindowCount, '0')
  assert.equal(restored.ovalMatWindowCount, '0')
  assert.equal(restored.mats[0].partNo, 29500)
  assert.equal(restored.frameSource, 'STOCK')
  assert.equal(restored.underframeSource, 'STOCK')
  assert.equal(restored.mats[0].materialSource, 'STOCK')
})

test('duplicating an artwork assigns a new id and deep-copies nested settings', () => {
  const original = artwork()
  original.mats = [{ partNo: 5160, quantityPerProduct: 2, materialSource: 'CUSTOMER' }]
  original.margins.leftMm = 45
  const copy = duplicateArtwork(original, 'art-2')
  assert.equal(copy.id, 'art-2')
  assert.deepEqual({ ...copy, id: original.id }, original)
  copy.mats[0].quantityPerProduct = 3
  copy.margins.leftMm = 60
  assert.equal(original.mats[0].quantityPerProduct, 2)
  assert.equal(original.margins.leftMm, 45)
})
