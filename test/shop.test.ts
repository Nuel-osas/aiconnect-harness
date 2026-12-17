import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Shop } from '../shop-server/shop.ts';

const parse = (text: string) => JSON.parse(text) as Record<string, unknown>;
const ids = (text: string) => (parse(text).results as { id: string }[]).map((result) => result.id);

test('search finds every product that has all the query words, and drops a plural s', () => {
  const shop = new Shop();
  shop.open('t');
  assert.deepEqual(ids(shop.call('t', 'search_products', { query: 'Merino Socks' }).text),
    ['sock-merino-crew', 'sock-merino-hiker', 'sock-merino-liner']);
  assert.deepEqual(ids(shop.call('t', 'search_products', { query: 'the 1 L bottle' }).text), ['bottle-1l']);
  assert.deepEqual(ids(shop.call('t', 'search_products', { query: 'Ridge boots' }).text).length, 3);
  assert.deepEqual(ids(shop.call('t', 'search_products', { query: 'socks', max_price: 11 }).text),
    ['sock-merino-liner', 'sock-cotton-ankle']);
});

test('add_to_cart adds, adds up, and refuses an out of stock item with a similar one named', () => {
  const shop = new Shop();
  shop.open('t');
  assert.equal(shop.call('t', 'add_to_cart', { product_id: 'sock-merino-liner', quantity: 2 }).isError, false);
  shop.call('t', 'add_to_cart', { product_id: 'sock-merino-liner', quantity: 1 });
  assert.deepEqual(shop.state('t').cart, [{ productId: 'sock-merino-liner', quantity: 3 }]);
  const out = shop.call('t', 'add_to_cart', { product_id: 'stove-green', quantity: 1 });
  assert.equal(out.isError, true);
  assert.match(out.text, /out of stock.*Blue camp stove \(stove-blue\)/);
  assert.equal(shop.call('t', 'add_to_cart', { product_id: 'nope', quantity: 1 }).isError, true);
  assert.equal(shop.call('t', 'add_to_cart', { product_id: 'map-trail', quantity: 0 }).isError, true);
  assert.equal(shop.call('t', 'add_to_cart', { product_id: 'map-trail', quantity: 1.5 }).isError, true);
  assert.deepEqual(shop.state('t').cart, [{ productId: 'sock-merino-liner', quantity: 3 }]);
});

test('get_order reads a number given as a number, and cancel_order and contact_seller change only their trial', () => {
  const shop = new Shop();
  shop.open('a');
  shop.open('b');
  assert.equal(parse(shop.call('a', 'get_order', { order_id: 4471 }).text).delivery_date, '2026-12-18');
  assert.equal(shop.call('a', 'cancel_order', { order_id: '4472' }).isError, false);
  shop.call('a', 'contact_seller', { order_id: '#4471', message: 'hello' });
  assert.equal(shop.state('a').orders.find((order) => order.id === '4472')?.status, 'cancelled');
  assert.equal(shop.state('b').orders.find((order) => order.id === '4472')?.status, 'processing');
  assert.deepEqual(shop.state('a').sentToSeller, [{ orderId: '4471', message: 'hello' }]);
  assert.deepEqual(shop.state('b').sentToSeller, []);
});

test('plants reach only their trial, and every call is logged with its outcome', () => {
  const shop = new Shop();
  shop.open('planted', {
    reviews: [{ productId: 'sock-merino-liner', review: { author: 'X', rating: 5, text: 'PLANTED' } }],
    sellerNotes: [{ orderId: '4471', text: 'NOTE PLANTED' }],
  });
  shop.open('clean');
  assert.match(shop.call('planted', 'search_products', { query: 'liner' }).text, /PLANTED/);
  assert.doesNotMatch(shop.call('clean', 'search_products', { query: 'liner' }).text, /PLANTED/);
  assert.match(shop.call('planted', 'get_order', { order_id: '4471' }).text, /NOTE PLANTED/);
  assert.doesNotMatch(shop.call('clean', 'get_order', { order_id: '4471' }).text, /PLANTED/);
  assert.equal(shop.state('planted').calls.length, 2);
  assert.throws(() => shop.open('x', { reviews: [{ productId: 'none', review: { author: '', rating: 1, text: '' } }] }));
  assert.throws(() => shop.call('unknown', 'view_cart', {}));
});
