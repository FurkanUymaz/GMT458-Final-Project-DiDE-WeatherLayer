'use strict';

// Ankara merkezi, Beytepe ve seçili 11 ilçe.
const PROVINCES = 'Ankara,39.93,32.86';

const DISTRICTS = 'Beytepe,39.866,32.735;Çankaya,39.90,32.86;Etimesgut,39.95,32.68;Yenimahalle,39.97,32.81;Keçiören,39.99,32.86;Mamak,39.93,32.92;Sincan,39.97,32.58;Altındağ,39.95,32.88;Gölbaşı,39.79,32.80;Pursaklar,40.04,32.90;Polatlı,39.58,32.15;Kahramankazan,40.21,32.68';

const parse = (s, kind) => s.split(';').map((t) => {
  const a = t.split(',');

  return {
    name: a[0],
    kind,
    lat: Number(a[1]),
    lng: Number(a[2])
  };
});

const PLACES = [
  ...parse(PROVINCES, 'province'),
  ...parse(DISTRICTS, 'district')
];

module.exports = { PLACES };