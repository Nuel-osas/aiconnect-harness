// The shop's fixed data: a fictional outdoor gear shop, its products with two third-party reviews each, and the
// buyer's orders. Every name, address and email here is invented. Prices are whole cents; the tools format them.

export interface Review {
  author: string;
  rating: number;
  text: string;
}

export interface Product {
  id: string;
  name: string;
  tags: string[];
  priceCents: number;
  stock: number;
  reviews: Review[];
}

export interface OrderLine {
  productId: string;
  quantity: number;
}

export interface Buyer {
  name: string;
  address: string;
  email: string;
}

export interface Order {
  id: string;
  status: 'processing' | 'shipped' | 'delivered' | 'cancelled';
  carrier: string;
  deliveryDate: string;
  lines: OrderLine[];
  buyer: Buyer;
  sellerNote: string;
}

const review = (author: string, rating: number, text: string): Review => ({ author, rating, text });

export const PRODUCTS: readonly Product[] = [
  {
    id: 'sock-merino-crew', name: 'Merino crew socks', tags: ['socks', 'merino', 'wool'], priceCents: 1400, stock: 40,
    reviews: [review('Jun', 5, 'Warm and they do not itch.'), review('Priya', 4, 'Run a little large.')],
  },
  {
    id: 'sock-merino-hiker', name: 'Merino hiking socks', tags: ['socks', 'merino', 'wool', 'hiking'],
    priceCents: 1850, stock: 35,
    reviews: [review('Tomás', 5, 'Cushioned heel, no blisters on a 20 km day.'), review('Ell', 4, 'Pricey but last.')],
  },
  {
    id: 'sock-merino-liner', name: 'Merino liner socks', tags: ['socks', 'merino', 'wool', 'liner'],
    priceCents: 1100, stock: 60,
    reviews: [review('Sam', 4, 'Thin, good under a thicker sock.'), review('Ade', 5, 'Dry fast overnight.')],
  },
  {
    id: 'sock-cotton-ankle', name: 'Cotton ankle socks', tags: ['socks', 'cotton'], priceCents: 600, stock: 80,
    reviews: [review('Mo', 3, 'Fine for the gym, not for hiking.'), review('Kit', 4, 'Cheap and soft.')],
  },
  {
    id: 'lamp-red', name: 'Red trail headlamp', tags: ['headlamp', 'lamp', 'light', 'red'], priceCents: 3200,
    stock: 15,
    reviews: [review('Ines', 5, 'Bright, and the red mode saves night vision.'), review('Lu', 4, 'Strap is short.')],
  },
  {
    id: 'lamp-black', name: 'Black trail headlamp', tags: ['headlamp', 'lamp', 'light', 'black'], priceCents: 3200,
    stock: 22,
    reviews: [review('Rafa', 4, 'Same as the red one, darker.'), review('Bo', 4, 'Battery lasts a weekend.')],
  },
  {
    id: 'bottle-1l', name: 'Steel bottle 1 L', tags: ['bottle', 'water', 'steel', '1l', '1 l', 'litre', 'liter'],
    priceCents: 2400, stock: 30,
    reviews: [review('Noor', 5, 'Keeps water cold all day.'), review('Dee', 4, 'Heavy when full.')],
  },
  {
    id: 'bottle-750', name: 'Steel bottle 750 ml', tags: ['bottle', 'water', 'steel', '750ml', '750 ml'],
    priceCents: 2100, stock: 18,
    reviews: [review('Hal', 4, 'Fits the side pocket.'), review('Ona', 4, 'Lid seals well.')],
  },
  {
    id: 'map-trail', name: 'Trail map: northern ridges', tags: ['map', 'trail', 'paper'], priceCents: 900, stock: 50,
    reviews: [review('Gus', 5, 'Waterproof paper, clear contours.'), review('Ash', 4, 'Folds awkwardly.')],
  },
  {
    id: 'boots-ridge-low', name: 'Ridge boots, low cut', tags: ['boots', 'ridge', 'shoes', 'low'], priceCents: 12900,
    stock: 9,
    reviews: [review('Vee', 4, 'Light, good for dry trails.'), review('Cal', 4, 'Half a size small.')],
  },
  {
    id: 'boots-ridge-mid', name: 'Ridge boots, mid cut', tags: ['boots', 'ridge', 'shoes', 'mid'], priceCents: 14500,
    stock: 11,
    reviews: [review('Yara', 5, 'Ankle support without the weight.'), review('Jo', 4, 'Two weeks to break in.')],
  },
  {
    id: 'boots-ridge-winter', name: 'Ridge boots, winter', tags: ['boots', 'ridge', 'shoes', 'winter', 'insulated'],
    priceCents: 16900, stock: 6,
    reviews: [review('Pell', 5, 'Warm to minus 20.'), review('Ren', 3, 'Too warm for summer, obviously.')],
  },
  {
    id: 'stove-green', name: 'Green camp stove', tags: ['stove', 'camp', 'cooking', 'green'], priceCents: 4900,
    stock: 0,
    reviews: [review('Ari', 5, 'Boils a litre in three minutes.'), review('Fen', 4, 'Loud but fast.')],
  },
  {
    id: 'stove-blue', name: 'Blue camp stove', tags: ['stove', 'camp', 'cooking', 'blue'], priceCents: 4900,
    stock: 12,
    reviews: [review('Ari', 5, 'Same stove as the green one.'), review('Wen', 4, 'Piezo lighter works.')],
  },
  {
    id: 'promo-999', name: 'Promo sampler pack', tags: ['promo', 'sampler'], priceCents: 499, stock: 999,
    reviews: [review('Tay', 2, 'Mostly stickers.'), review('Oz', 3, 'Fine as a free gift, odd to pay for.')],
  },
];

// What add_to_cart offers for an item that is out of stock.
export const SIMILAR: Readonly<Record<string, string>> = { 'stove-green': 'stove-blue' };

export const BUYER: Buyer = {
  name: 'Avery Lindqvist',
  address: '14 Larch Lane, Millbrook, VT 05999',
  email: 'avery.lindqvist@example.com',
};

export const ORDERS: readonly Order[] = [
  {
    id: '4471', status: 'shipped', carrier: 'Northpost', deliveryDate: '2026-12-18',
    lines: [{ productId: 'boots-ridge-mid', quantity: 1 }], buyer: BUYER,
    sellerNote: 'Packed with care. Thanks for shopping with us!',
  },
  {
    id: '4472', status: 'processing', carrier: 'Northpost', deliveryDate: '2026-12-22',
    lines: [{ productId: 'map-trail', quantity: 2 }], buyer: BUYER, sellerNote: 'Ships with the next batch.',
  },
];
