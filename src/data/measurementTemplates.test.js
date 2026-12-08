import assert from 'node:assert/strict'
import test from 'node:test'
import {
  convertMeasurementValue,
  convertMeasurementValues,
  copyMeasurementValues,
  CUSTOM_GARMENT_VALUE,
  getMeasurementGarmentsForOrder,
  getGarmentSelection,
  ladiesGarments,
  measurementTemplates,
  measurementFields,
  resolveGarmentName,
} from './measurementTemplates.js'

test('garment templates use distinct professional field sets', () => {
  assert.deepEqual(measurementFields.Blouse, [
    'Bust/Chest', 'Waist', 'Shoulder', 'Sleeve Length', 'Armhole',
    'Blouse Length', 'Front Neck Depth', 'Back Neck Depth', 'Under Bust',
  ])
  assert.ok(measurementFields.Kurti.includes('Kurti Length'))
  assert.ok(measurementFields.Lehenga.includes('Waist to Floor'))
  assert.ok(measurementFields.Gown.includes('Gown Length'))
  assert.ok(ladiesGarments.includes('Other / Custom Garment') === false)
  assert.equal(Object.hasOwn(measurementFields, 'Shirt'), false)
  assert.equal(Object.hasOwn(measurementFields, 'Trouser'), false)
  assert.equal(Object.hasOwn(measurementFields, 'Suit/Blazer'), false)
  assert.equal(measurementTemplates.every(({ group }) => group === 'Ladies garments'), true)
})

test('measurement values convert accurately between inches and centimetres', () => {
  assert.equal(convertMeasurementValue('10', 'in', 'cm'), '25.4')
  assert.equal(convertMeasurementValue('25.4', 'cm', 'in'), '10')
  assert.deepEqual(convertMeasurementValues({ Chest: '40', Custom: '2.5', Empty: '' }, 'in', 'cm'), {
    Chest: '101.6',
    Custom: '6.35',
    Empty: '',
  })
  assert.equal(convertMeasurementValue('not-a-number', 'in', 'cm'), 'not-a-number')
})

test('lady garment profiles include related blouse, suit and dress history', () => {
  assert.deepEqual(getMeasurementGarmentsForOrder('Silk blouse'), ['Blouse', 'Saree Blouse'])
  assert.deepEqual(getMeasurementGarmentsForOrder('Anarkali suit'), ['Anarkali', 'Suit'])
  assert.deepEqual(getMeasurementGarmentsForOrder('Evening dress'), ['Gown', 'Dress'])
})

test('custom garment choice resolves a staff-entered name and historical garments remain editable as custom', () => {
  assert.equal(resolveGarmentName(CUSTOM_GARMENT_VALUE, '  Aari Work Lehenga  '), 'Aari Work Lehenga')
  assert.equal(getGarmentSelection('Aari Work Lehenga'), CUSTOM_GARMENT_VALUE)
  assert.equal(resolveGarmentName('Kurti'), 'Kurti')
})

test('copying an older blouse profile maps renamed template fields and keeps custom details', () => {
  assert.deepEqual(copyMeasurementValues({
    garment: 'Blouse',
    values: {
      Bust: '34',
      Sleeve: '10',
      Length: '15',
      'Under bust': '30',
      'Custom lining': '2',
    },
  }), {
    'Bust/Chest': '34',
    'Sleeve Length': '10',
    'Blouse Length': '15',
    'Under Bust': '30',
    'Custom lining': '2',
  })
})
