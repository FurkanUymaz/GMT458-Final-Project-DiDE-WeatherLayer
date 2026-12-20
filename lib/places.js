'use strict';
/**
 * Hava durumu icin sabit "yer" listesi: 81 il merkezi + Ankara ilceleri/Beytepe.
 * Hepsi tek istekle (93 koordinat) sorgulanir ve onbellege alinir; koordinatlar yaklasiktir.
 */
const PROVINCES = 'Adana,37.00,35.32;Adıyaman,37.76,38.28;Afyonkarahisar,38.76,30.54;Ağrı,39.72,43.05;Aksaray,38.37,34.03;Amasya,40.65,35.83;Ankara,39.93,32.86;Antalya,36.90,30.69;Ardahan,41.11,42.70;Artvin,41.18,41.82;Aydın,37.85,27.85;Balıkesir,39.65,27.89;Bartın,41.64,32.34;Batman,37.88,41.13;Bayburt,40.26,40.23;Bilecik,40.14,29.98;Bingöl,38.88,40.50;Bitlis,38.40,42.11;Bolu,40.73,31.61;Burdur,37.72,30.29;Bursa,40.19,29.06;Çanakkale,40.15,26.41;Çankırı,40.60,33.62;Çorum,40.55,34.95;Denizli,37.78,29.09;Diyarbakır,37.91,40.24;Düzce,40.84,31.16;Edirne,41.68,26.56;Elazığ,38.67,39.22;Erzincan,39.75,39.49;Erzurum,39.90,41.27;Eskişehir,39.78,30.52;Gaziantep,37.07,37.38;Giresun,40.91,38.39;Gümüşhane,40.46,39.48;Hakkâri,37.58,43.74;Hatay,36.40,36.35;Iğdır,39.92,44.05;Isparta,37.76,30.55;İstanbul,41.01,28.98;İzmir,38.42,27.14;Kahramanmaraş,37.58,36.94;Karabük,41.20,32.63;Karaman,37.18,33.22;Kars,40.60,43.10;Kastamonu,41.39,33.78;Kayseri,38.73,35.48;Kırıkkale,39.85,33.51;Kırklareli,41.74,27.23;Kırşehir,39.15,34.16;Kilis,36.72,37.12;Kocaeli,40.77,29.94;Konya,37.87,32.48;Kütahya,39.42,29.98;Malatya,38.35,38.31;Manisa,38.61,27.43;Mardin,37.31,40.74;Mersin,36.80,34.64;Muğla,37.22,28.36;Muş,38.74,41.49;Nevşehir,38.62,34.71;Niğde,37.97,34.68;Ordu,40.98,37.88;Osmaniye,37.07,36.25;Rize,41.02,40.52;Sakarya,40.76,30.40;Samsun,41.29,36.33;Siirt,37.93,41.94;Sinop,42.03,35.15;Sivas,39.75,37.02;Şanlıurfa,37.16,38.79;Şırnak,37.52,42.46;Tekirdağ,40.98,27.51;Tokat,40.31,36.55;Trabzon,41.00,39.72;Tunceli,39.11,39.55;Uşak,38.68,29.41;Van,38.50,43.38;Yalova,40.65,29.27;Yozgat,39.82,34.80;Zonguldak,41.46,31.80';
const DISTRICTS = 'Beytepe,39.866,32.735;Çankaya,39.90,32.86;Etimesgut,39.95,32.68;Yenimahalle,39.97,32.81;Keçiören,39.99,32.86;Mamak,39.93,32.92;Sincan,39.97,32.58;Altındağ,39.95,32.88;Gölbaşı,39.79,32.80;Pursaklar,40.04,32.90;Polatlı,39.58,32.15;Kahramankazan,40.21,32.68';

const parse = (s, kind) => s.split(';').map((t) => {
  const a = t.split(',');
  return { name: a[0], kind, lat: Number(a[1]), lng: Number(a[2]) };
});

const PLACES = [...parse(PROVINCES, 'province'), ...parse(DISTRICTS, 'district')];
module.exports = { PLACES };