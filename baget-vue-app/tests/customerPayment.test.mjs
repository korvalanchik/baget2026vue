import test from 'node:test'
import assert from 'node:assert/strict'
import { paymentAmounts, paymentRemainder } from '../src/calculation/customerPayment.js'

test('payment remainder subtracts available advance in cents', () => {
  assert.equal(paymentRemainder('1250.00', '300.00'), 950)
  assert.equal(paymentRemainder('12.50', '2.25'), 10.25)
})

test('payment remainder can be fully covered by advance', () => {
  assert.equal(paymentRemainder('12.50', '12.50'), 0)
})

test('payment remainder rejects advance greater than invoice debt', () => {
  assert.throws(() => paymentRemainder('12.50', '12.51'), /перевищує борг/)
})

test('payment amounts allow cash plus advance up to invoice debt', () => {
  assert.deepEqual(paymentAmounts('950.00', '300.00', '1250.00', '500.00'), {
    amount: 950,
    allocationAmount: 300,
  })
})

test('payment amounts reject an overpayment against invoice debt', () => {
  assert.throws(() => paymentAmounts('950.01', '300.00', '1250.00', '500.00'), /перевищує борг/)
})
