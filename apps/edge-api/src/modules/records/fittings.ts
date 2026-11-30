// Copied from Laravel's DemoCustomerController::MEASUREMENTS and config/fittings.php (key order matters: it is the API order).
export const MEASUREMENTS = {
  height: 'Height', weight: 'Weight', neck: 'Neck', shoulder: 'Shoulder width',
  chest: 'Chest / bust', waist: 'Waist', hips: 'Hips', sleeve: 'Sleeve length',
  arm: 'Upper arm', wrist: 'Wrist', top_length: 'Top length',
  inseam: 'Inseam', outseam: 'Outseam', thigh: 'Thigh',
  trouser_waist: 'Waist at trouser waistband', rise: 'Total crotch length',
  knee: 'Knee circumference', hem: 'Finished leg opening circumference',
  agbada_length: 'Finished outer robe length', agbada_span: 'Finished outer robe span',
  jacket_length: 'Finished jacket length', short_sleeve: 'Finished short sleeve length',
  sleeve_opening: 'Finished sleeve opening circumference',
} as const;
export type MeasurementKey = keyof typeof MEASUREMENTS;
const top = ['neck', 'shoulder', 'chest', 'waist', 'hips', 'sleeve', 'arm', 'wrist', 'top_length'];
const trousers = ['trouser_waist', 'rise', 'thigh', 'knee', 'hem', 'inseam', 'outseam'];
const body = ['neck', 'shoulder', 'chest', 'waist', 'hips', 'top_length'];
export const TEMPLATES: Record<string, { name: string; description: string; groups: { title: string; fields: string[] }[] }> = {
  kaftan: { name: 'Kaftan', description: 'The kaftan top and its matching trousers.', groups: [{ title: 'Kaftan top', fields: top }, { title: 'Matching trousers', fields: trousers }] },
  agbada: { name: 'Agbada', description: 'The outer robe, inner top and matching trousers.', groups: [{ title: 'Outer robe', fields: ['agbada_length', 'agbada_span'] }, { title: 'Inner top', fields: top }, { title: 'Matching trousers', fields: trousers }] },
  suit: { name: 'Suit', description: 'Jacket proportions and tailored trousers.', groups: [{ title: 'Jacket', fields: ['neck', 'shoulder', 'chest', 'waist', 'hips', 'sleeve', 'arm', 'wrist', 'jacket_length'] }, { title: 'Suit trousers', fields: trousers }] },
  'shirt-long': { name: 'Shirt · Long sleeve', description: 'A shirt with a full-length sleeve and cuff.', groups: [{ title: 'Shirt body', fields: body }, { title: 'Long sleeves', fields: ['sleeve', 'arm', 'wrist'] }] },
  'shirt-short': { name: 'Shirt · Short sleeve', description: 'A shirt with a short sleeve and sleeve opening.', groups: [{ title: 'Shirt body', fields: body }, { title: 'Short sleeves', fields: ['short_sleeve', 'arm', 'sleeve_opening'] }] },
  'trousers-fitted': { name: 'Trousers · Fitted', description: 'A fitted trouser silhouette, from waistband to hem.', groups: [{ title: 'Waist & seat', fields: ['trouser_waist', 'hips', 'rise'] }, { title: 'Leg & length', fields: ['thigh', 'knee', 'hem', 'inseam', 'outseam'] }] },
};
export const PIECES: Record<string, { title: string | null; fields: string[] }> = {
  'shirt-long': { title: 'Shirt', fields: top },
  'shirt-short': { title: 'Short-sleeve shirt', fields: ['neck', 'shoulder', 'chest', 'waist', 'hips', 'short_sleeve', 'arm', 'sleeve_opening', 'top_length'] },
  waistcoat: { title: 'Waistcoat', fields: ['shoulder', 'chest', 'waist', 'hips', 'top_length'] },
  jacket: { title: 'Jacket', fields: ['neck', 'shoulder', 'chest', 'waist', 'hips', 'sleeve', 'arm', 'wrist', 'jacket_length'] },
  trousers: { title: 'Trousers', fields: ['trouser_waist', 'hips', 'rise', 'thigh', 'knee', 'hem', 'inseam', 'outseam'] },
  'kaftan-top': { title: 'Kaftan top', fields: top },
  'outer-robe': { title: 'Outer robe', fields: ['agbada_length', 'agbada_span'] },
  custom: { title: null, fields: [] },
};
