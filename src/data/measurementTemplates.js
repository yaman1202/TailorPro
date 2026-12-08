export const CUSTOM_GARMENT_VALUE = '__custom_garment__'

export const ladiesGarments = [
  'Blouse',
  'Suit',
  'Kurti',
  'Lehenga',
  'Gown',
  'Anarkali',
  'Salwar Kameez',
  'Dress',
  'Skirt',
  'Palazzo',
  'Sharara',
  'Saree Blouse',
]

export const measurementTemplates = [{
  group: 'Ladies garments',
  garments: [
    {
      name: 'Blouse',
      fields: ['Bust/Chest', 'Waist', 'Shoulder', 'Sleeve Length', 'Armhole', 'Blouse Length', 'Front Neck Depth', 'Back Neck Depth', 'Under Bust'],
    },
    {
      name: 'Suit',
      fields: ['Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Top Length', 'Armhole', 'Neck', 'Front Neck Depth', 'Back Neck Depth', 'Trouser Waist', 'Trouser Hip', 'Inseam', 'Outseam'],
    },
    {
      name: 'Kurti',
      fields: ['Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Kurti Length', 'Armhole', 'Neck', 'Front Neck Depth', 'Back Neck Depth', 'Side Slit'],
    },
    {
      name: 'Lehenga',
      fields: ['Waist', 'Hip', 'Lehenga Length', 'Waist to Floor', 'Flare', 'Can-Can Length'],
    },
    {
      name: 'Gown',
      fields: ['Bust', 'Under Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Gown Length', 'Armhole', 'Neck', 'Front Neck Depth', 'Back Neck Depth'],
    },
    {
      name: 'Anarkali',
      fields: ['Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Anarkali Length', 'Armhole', 'Neck', 'Front Neck Depth', 'Back Neck Depth', 'Flare'],
    },
    {
      name: 'Salwar Kameez',
      fields: ['Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Kameez Length', 'Armhole', 'Neck', 'Trouser Waist', 'Trouser Hip', 'Trouser Length'],
    },
    {
      name: 'Dress',
      fields: ['Bust', 'Under Bust', 'Waist', 'Hip', 'Shoulder', 'Sleeve Length', 'Dress Length', 'Armhole', 'Neck', 'Front Neck Depth', 'Back Neck Depth', 'Apex to Waist', 'Across Back'],
    },
    {
      name: 'Skirt',
      fields: ['Waist', 'Hip', 'Skirt Length', 'Flare'],
    },
    {
      name: 'Palazzo',
      fields: ['Waist', 'Hip', 'Thigh', 'Inseam', 'Outseam', 'Bottom Opening'],
    },
    {
      name: 'Sharara',
      fields: ['Waist', 'Hip', 'Thigh', 'Inseam', 'Outseam', 'Sharara Length', 'Flare'],
    },
    {
      name: 'Saree Blouse',
      fields: ['Bust', 'Under Bust', 'Waist', 'Shoulder', 'Sleeve Length', 'Blouse Length', 'Armhole', 'Front Neck Depth', 'Back Neck Depth'],
    },
  ],
}]

export const measurementFields = Object.fromEntries(
  measurementTemplates.flatMap(({ garments }) => garments.map(({ name, fields }) => [name, fields])),
)

const orderGarmentAliases = {
  'Silk blouse': ['Blouse', 'Saree Blouse'],
  'Anarkali suit': ['Anarkali', 'Suit'],
  'Evening dress': ['Gown', 'Dress'],
  'Saree blouse': ['Saree Blouse', 'Blouse'],
}

export function getMeasurementGarmentsForOrder(garment) {
  return orderGarmentAliases[garment] || [garment]
}

export function resolveGarmentName(selection, customName = '') {
  return selection === CUSTOM_GARMENT_VALUE ? customName.trim() : String(selection || '').trim()
}

export function getGarmentSelection(garment) {
  return ladiesGarments.includes(garment) ? garment : CUSTOM_GARMENT_VALUE
}

export function convertMeasurementValue(value, fromUnit, toUnit) {
  if (value === '' || fromUnit === toUnit) return value

  const numericValue = Number(value)
  if (!Number.isFinite(numericValue)) return value

  const converted = fromUnit === 'in' && toUnit === 'cm'
    ? numericValue * 2.54
    : fromUnit === 'cm' && toUnit === 'in'
      ? numericValue / 2.54
      : numericValue

  return Number(converted.toFixed(2)).toString()
}

export function convertMeasurementValues(values, fromUnit, toUnit) {
  return Object.fromEntries(
    Object.entries(values).map(([field, value]) => [
      field,
      convertMeasurementValue(value, fromUnit, toUnit),
    ]),
  )
}

export function copyMeasurementValues(profile) {
  const values = { ...profile.values }
  if (profile.garment === 'Blouse' || profile.garment === 'Saree Blouse') {
    const aliases = {
      Bust: ['Bust/Chest'],
      'Bust/Chest': ['Bust'],
      'Sleeve Length': ['Sleeve'],
      'Blouse Length': ['Blouse length', 'Length'],
      'Front Neck Depth': ['Front neck depth'],
      'Back Neck Depth': ['Back neck depth'],
      'Under Bust': ['Under bust'],
    }
    for (const [field, previousNames] of Object.entries(aliases)) {
      if (values[field] === undefined) {
        const previousName = previousNames.find((name) => values[name] !== undefined)
        if (previousName) values[field] = values[previousName]
      }
      previousNames.forEach((previousName) => delete values[previousName])
    }
  }
  return values
}
